import test from 'node:test';
import assert from 'node:assert/strict';
import {fork,execFileSync} from 'node:child_process';
import {createRequire} from 'node:module';
import {once} from 'node:events';
import {createConnection} from 'node:net';
import {DatabaseSync} from 'node:sqlite';
import {mkdtempSync,writeFileSync,rmSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {pathToFileURL} from 'node:url';
import {compile_durable_counter_actor_v1 as compile} from '../src/transpile-worker.mjs';

// Restricted Atto counter guests own sequence issuance and credit arithmetic.
// Node owns transport, debit, durability, fencing and crash injection.
function emit(dir,field) {
  const source = `define durable actor Counter as
    state ${field}: int = 0;
    receive(ActorMail<int> mail) -> void {
      self.${field} = self.${field} + mail.value;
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
for (const cut of ['after-write','before-commit','after-commit','handoff']) {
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
    const reply = await receiver.send(op,70);
    let epoch = 1;
    if (cut==='handoff') {
      assert.equal(reply,'fenced');
      inspect(dir,0,0);
      epoch = 2;
      receiver = await start(t,dir,'normal');
      assert.equal(await receiver.send(op,70,1),'fenced');
    } else {
      assert.equal(reply,'');
      assert.deepEqual(await receiver.exit,[null,'SIGKILL']);
      const committed = cut==='after-commit';
      inspect(dir,committed?70:0,committed?1:0);
      receiver = await start(t,dir,'normal');
    }
    const {send} = receiver;
    assert.equal(await send(op,70,epoch),'ok 70');
    assert.equal(await send(op,71,epoch),'conflict');
    for (const size of [15,17]) assert.equal(await send(3,11,epoch,size),'invalid');
    assert.equal(await send(3,931,epoch),'insufficient');
    const peer = await start(t,dir,'normal');
    const retry = target=>target(Number(second),30,epoch);
    assert.deepEqual(await Promise.all([retry(send),retry(peer.send)]),['ok 100','ok 100']);
    assert.equal(await send(op,70,epoch),'ok 70');
    inspect(dir,100,2);
    assert.equal(await peer.send(3,900,epoch),'ok 1000');
    assert.equal(await send(4,1,epoch),'insufficient');
    inspect(dir,1000,3);
  });
}
