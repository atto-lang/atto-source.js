import test from 'node:test';
import assert from 'node:assert/strict';
import {fork,execFileSync} from 'node:child_process';
import {createRequire} from 'node:module';
import {once} from 'node:events';
import {createConnection} from 'node:net';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync,mkdtempSync,writeFileSync,rmSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {pathToFileURL} from 'node:url';
import {compile_durable_counter_actor_v1 as compile} from '../src/transpile-worker.mjs';
import {provisionBank} from './fixtures/durable-bank-store.mjs';

// Restricted Atto counter guests own sequence issuance and credit arithmetic.
// Node owns transport, debit, durability, fencing and crash injection.
function emit(dir,field) {
  const source = `define durable actor Counter as
    state { let int ${field} = 0; }
    receive(ActorMail<int> mail) -> void {
      self.handle_state(critical-write |s| -> { s.${field} = s.${field} + mail.value; });
    }
  end`;
  assert.throws(()=>compile(source.replace('+','-')),/E_DURABLE_COUNTER_ACTOR_ABI/);
  const artifact = compile(source);
  assert.equal(artifact.guest_abi,'atto.js.durable.counter.v1');
  writeFileSync(join(dir,field+'.atto'),source);
  writeFileSync(join(dir,field+'.invalid.atto'),source.replace('+','-'));
  const path = join(dir,field+'.mjs');
  writeFileSync(path,artifact.module_source);
  return pathToFileURL(path);
}

async function start(t,dir,cut) {
  const child = fork(new URL('./fixtures/durable-bank-worker.mjs',import.meta.url),
    [dir,cut],{execArgv:[],timeout:10000});
  const exit = once(child,'exit');
  t.workers.push({child,exit});
  const port = await Promise.race([once(child,'message').then(([p])=>p),
    exit.then(()=>{throw Error('receiver exited before listening');})]);
  async function send(op,amount,epoch=1,length=16) {
    const frame = Buffer.alloc(17);
    [1,epoch,op,amount].forEach((word,i)=>frame.writeUInt32BE(word,i*4));
    const socket = createConnection(port,'127.0.0.1');
    socket.setTimeout(3000,()=>socket.destroy(Error('timeout')));
    let reply = '';
    socket.on('data',chunk=>{reply+=chunk;});
    socket.write(frame.subarray(0,5));
    socket.end(frame.subarray(5,length));
    try { await once(socket,'end'); }
    catch (error) { if (error.code!=='ECONNRESET') throw error; }
    return reply;
  }
  return {send,exit};
}

function inspect(dir,expected,receipts) {
  const db = new DatabaseSync(join(dir,'bank.db'),{readOnly:true});
  try {
    const row = db.prepare('SELECT * FROM bank').get();
    assert.deepEqual([row.debit_balance,row.credit_balance],[1000-expected,expected]);
    assert.equal(db.prepare('SELECT count(*) AS n FROM receipts').get().n,receipts);
    assert.equal(db.prepare('PRAGMA integrity_check').get().integrity_check,'ok');
  } finally {db.close();}
}

const adapter = process.env.ATTO_BANK_ADAPTER;
if (adapter && process.env.ATTO_BANK_LLVM_BUILD) throw Error('select one backend');
const backend = adapter ? 'external' : process.env.ATTO_BANK_LLVM_BUILD ? 'LLVM' : 'JS';
// Pin the complete external profile so a missing case cannot silently pass.
const pinned = {
  "profile": "theatre.bank.recovery.v1",
  "domain": "single-store-fixed-account-pair",
  "initial": [1000, 0],
  "operation": {"id": 1, "amount": 70},
  "cases": [
    {"cut": "after-write", "observation": "unknown", "beforeRetry": [1000, 0, 0]},
    {"cut": "before-commit", "observation": "unknown", "beforeRetry": [1000, 0, 0]},
    {"cut": "after-commit", "observation": "unknown", "beforeRetry": [930, 70, 1]},
    {"cut": "handoff", "observation": "fenced", "beforeRetry": [1000, 0, 0]}
  ],
  "steps": [
    {"id": 1, "amount": 70, "reply": "ok 70"},
    {"id": 1, "amount": 71, "reply": "conflict"},
    {"id": 3, "amount": 931, "reply": "insufficient"},
    {"id": 2, "amount": 30, "concurrentAttempts": 2, "reply": "ok 100"},
    {"id": 1, "amount": 70, "reply": "ok 70"},
    {"id": 4, "amount": 900, "reply": "ok 1000"},
    {"id": 5, "amount": 1, "reply": "insufficient"}
  ],
  "final": [0, 1000, 3]
};
const profile = process.env.ATTO_BANK_VECTORS
  ? JSON.parse(readFileSync(process.env.ATTO_BANK_VECTORS,'utf8')) : pinned;
assert.deepEqual(profile,pinned);
for (const {cut,beforeRetry,observation} of profile.cases) {
  test(backend+' bank recovery at '+cut,{timeout:45000},async t=>{
    const dir = mkdtempSync(join(tmpdir(),'atto-bank-'));
    t.workers = [];
    t.after(async()=>{
      for (const {child,exit} of t.workers) {
        if (child.exitCode===null && child.signalCode===null) child.kill();
        await exit;
      }
      rmSync(dir,{recursive:true,force:true});
    });
    provisionBank(dir);
    const sender = emit(dir,'count');
    emit(dir,'balance');
    let issue;
    if (adapter) {
      const guest = await import(pathToFileURL(adapter));
      guest.build(dir);
      issue = guest.load(dir,'count');
    } else if (process.env.ATTO_BANK_LLVM_BUILD) {
      execFileSync('bash',[process.env.ATTO_BANK_LLVM_BUILD,dir],{timeout:10000});
      issue = createRequire(import.meta.url)(join(dir,'count.node'));
      assert.throws(()=>issue(1n<<64n,1n,1n),TypeError);
      assert.throws(()=>issue(0,1n,1n),TypeError);
    } else {
      issue = (await import(sender)).atto_durable_transition_v1;
    }
    const first = issue(0n,1n,1n);
    const second = issue(first,1n,1n);
    assert.deepEqual([first,second],[1n,2n]);
    const op = Number(first);
    let receiver = await start(t,dir,cut);
    inspect(dir,profile.initial[1],0);
    const reply = await receiver.send(op,profile.operation.amount);
    let epoch = 1;
    if (observation==='fenced') {
      assert.equal(reply,'fenced');
      inspect(dir,beforeRetry[1],beforeRetry[2]);
      epoch = 2;
      receiver = await start(t,dir,'normal');
      assert.equal(await receiver.send(op,70,1),'fenced');
    } else {
      assert.equal(reply,'');
      assert.deepEqual(await receiver.exit,[null,'SIGKILL']);
      inspect(dir,beforeRetry[1],beforeRetry[2]);
      receiver = await start(t,dir,'normal');
    }
    const {send} = receiver;
    for (const size of [15,17]) assert.equal(await send(3,11,epoch,size),'invalid');
    const peer = await start(t,dir,'normal');
    for (const step of profile.steps) {
      const id = step.id===1 ? op : step.id===2 ? Number(second) : step.id;
      const targets = step.concurrentAttempts===2 ? [send,peer.send] : [send];
      const replies = await Promise.all(targets.map(target=>target(id,step.amount,epoch)));
      assert.deepEqual(replies,targets.map(()=>step.reply));
      if (step.concurrentAttempts===2) inspect(dir,100,2);
    }
    inspect(dir,profile.final[1],profile.final[2]);
  });
}

// Baseline JS guest only: prove recovery never recreates a missing database
// and that suppressed/rewritten effect receipts roll back together with credit.
if(backend==='JS')test('bank provision and recovery fail closed on missing or rewritten evidence',{timeout:30000},async t=>{
  const dir=mkdtempSync(join(tmpdir(),'atto-bank-'));
  t.workers=[];
  t.after(async()=>{
    for(const {child,exit} of t.workers){
      if(child.exitCode===null&&child.signalCode===null)child.kill();
      await exit;
    }
    rmSync(dir,{recursive:true,force:true});
  });
  emit(dir,'balance');
  await assert.rejects(start(t,dir,'normal'),/exited before listening/);
  assert.throws(()=>readFileSync(join(dir,'bank.db')), /ENOENT/);
  provisionBank(dir);
  assert.throws(()=>provisionBank(dir),/EEXIST/);
  const receiver=await start(t,dir,'normal');
  const db=new DatabaseSync(join(dir,'bank.db'));
  try{
    db.exec("CREATE TRIGGER reject_receipt BEFORE INSERT ON receipts BEGIN SELECT RAISE(IGNORE); END");
    assert.equal(await receiver.send(1,70),'rejected');
    inspect(dir,0,0);
    db.exec("DROP TRIGGER reject_receipt; CREATE TRIGGER rewrite_receipt AFTER INSERT ON receipts BEGIN UPDATE receipts SET op=999 WHERE op=NEW.op; END");
    assert.equal(await receiver.send(1,70),'rejected');
    inspect(dir,0,0);
    db.exec("DROP TRIGGER rewrite_receipt");
    assert.equal(await receiver.send(1,70),'ok 70');
    assert.equal(await receiver.send(1,70),'ok 70');
    inspect(dir,70,1);
    // Deleting a receipt is not a reason to reapply its debit on restart.
    db.exec("DELETE FROM receipts WHERE op=1");
    assert.equal(await receiver.send(1,70),'rejected');
    inspect(dir,70,0);
    await assert.rejects(start(t,dir,'normal'),/exited before listening/);
    inspect(dir,70,0);
  }finally{db.close();}
});
