import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,writeFile,readFile,rm,stat} from 'node:fs/promises';
import {join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {spawnSync} from 'node:child_process';
import {compileLiveSelectV1} from '../src/live-select-compiler-v1.mjs';

const flag='--live-select-v1';
const base='pub susp fnc main(): int { const mut SelectPlan<int> p = SelectPlan.new<int>(); ';
const channel='val Channel<int> ch = Channel.new<int>(1); ';
const pending='const Future<Selection<int>> f = select live from p; ';
const done='const Selection<int> r = await f; return r.value; }';
const run=(...args)=>spawnSync(process.execPath,['bin/oreslang-jsc.mjs',...args],
  {encoding:'utf8',timeout:10000});
async function guest(source,check) {
  const dir=await mkdtemp(join(process.cwd(),'.live-select-'));
  try {
    const input=join(dir,'input.atto'), output=join(dir,'guest.mjs');
    await writeFile(input,source);
    const r=run(flag,input,'--out='+output);
    assert.equal(r.status,0,r.stderr);
    const {main}=await import(pathToFileURL(output));
    await check(main);
  } finally { await rm(dir,{recursive:true,force:true}); }
}

test('CLI emits distinguishable eager snapshot and live waits with versioned results',async()=>{
  const path='tests/fixtures/select-source-v2/live-replace.atto';
  assert.equal(run(flag,'--check',path).stdout,'OK\n');
  assert.notEqual(run('--check',path).status,0);
  assert.notEqual(run('--counted-ready-v1','--check',path).status,0);
  await guest(await readFile(path,'utf8'),async main=>{
    assert.deepEqual(await Promise.all([main(),main()]),[42n,42n]);
  });
});

test('initially empty wait, zero payload and direct await',async()=>{
  await guest(base+channel+pending+'p.put(2,ch); writech ch, 0; await f; '+
    'writech ch, 42; const Selection<int> r = await select live from p; return r.value + r.index; }',
    async main=>assert.equal(await main(),42n));
});

// Time the guest separately from the CLI subprocess (already bounded by run).
async function timedGuest(main) {
  let watchdog;
  try {
    return await Promise.race([main(),new Promise((_,reject)=>{
      watchdog=setTimeout(()=>reject(Error('guest timer exceeded 5000 ms')),5000);
    })]);
  } finally { clearTimeout(watchdog); }
}

test('timer wakes suspended root and a pinned deadline survives removal',async()=>{
  await guest(base+'p.put_after(42,20); const Future<Selection<int>> f = select from p; '+
    'p.remove(42); const Selection<int> r = await f; return r.key; }',
    async main=>assert.equal(await timedGuest(main),42n));
  await guest(base+pending+'p.put_after(1,0); '+done,
    async main=>assert.rejects(timedGuest(main),/E_SELECTION_NO_VALUE/));
});

test('no producer is diagnosed and exceptional exit cancels a pending timer',async()=>{
  await guest(base+pending+done,async main=>assert.rejects(main(),/NO_PRODUCER/));
  const source=base+pending+'p.put_after(1,60000); const int overflow = 9223372036854775807 + 1; '+done;
  await guest(source,async main=>{
    const timers=()=>process.getActiveResourcesInfo().filter(x=>x==='Timeout').length;
    const before=timers();
    await assert.rejects(main(),/OVERFLOW/);
    assert.equal(timers(),before);
  });
});

test('closed profile rejects stale syntax, spoofed tokens, bad types and Future escape',async()=>{
  for (const src of [
    base+pending+'return 1; }', base+pending+'await f; '+done,
    base+pending.replace('select live','nb select')+done,
    base+pending.replace('live','"live"')+done,
    base+pending.replace('live','live live')+done,
    base+pending+'p.put(1,f); '+done,
    base+pending+'p.remove(9007199254740992); '+done,
    base+pending+'p.put_after(1,-1); '+done,
    base+pending+done.replace('r.value','r.constructor'),
    base+pending+done.replace('await f','f'),
    base+pending+done+'return 5;'
  ]) assert.throws(()=>compileLiveSelectV1(src));
  const dir=await mkdtemp(join(process.cwd(),'.bad-live-'));
  try {
    const input=join(dir,'bad.atto'),output=join(dir,'bad.mjs');
    await writeFile(input,base+pending+'return 3; }');
    const r=run(flag,input,'--out='+output);
    assert.match(r.stderr,/unconsumed selection Future/);
    assert.notEqual(r.status,0);
    await assert.rejects(stat(output),{code:'ENOENT'});
  } finally {await rm(dir,{recursive:true,force:true});}
});

import {DynamicI64ReadPlan} from '../src/reusable-i64-read-plan.mjs';
import {SelectableI64Channel} from '../src/selectable-i64-channel.mjs';

test('live wait agrees with a single-key model through every five-action history',async()=>{
  // replace with A/B, remove, send A/B, cancel, failed admission.
  const blocked = new SelectableI64Channel(1,{maxWaiters:1});
  const held = blocked.subscribeReadable(()=>{});
  for (let history=0;history<7**5;history++) {
    const p = new DynamicI64ReadPlan(1);
    const ch = [0,1].map(()=>new SelectableI64Channel(1,{maxWaiters:1}));
    const w = p.selectLive(), queues=[null,null];
    let version=0, key=null, result=null, code=history;
    for (let step=0;step<5;step++) {
      const op=code%7;
      code=Math.floor(code/7);
      if (op<2) {
        p.put(42,ch[op]);
        key=op;
        version++;
      } else if (op===2) {
        assert.equal(p.remove(42),key!==null);
        if(key!==null) version++;
        key=null;
      } else if (op<5) {
        const k=op-3, value=BigInt(step-2);
        assert.equal(ch[k].tryWrite(value),queues[k]===null);
        if(queues[k]===null) queues[k]=value;
      } else if (op===5) {
        assert.equal(w.cancel(),result===null);
        result??={kind:'cancelled'};
      } else if (result===null) {
        assert.throws(()=>p.put(42,blocked),/capacity/);
      } else {
        assert.equal(w.cancel(),false);
      }
      if (!result && key!==null && queues[key]!==null) {
        result={kind:'value',index:0,key:42,version,value:queues[key]};
        queues[key]=null;
      }
      assert.equal(p.version,version);
      assert.equal(p.pending,Number(result===null));
      for (const k of [0,1]) {
        assert.equal(ch[k].size,Number(queues[k]!==null));
        assert.equal(ch[k].pendingReaders,Number(!result&&key===k));
      }
    }
    if (!result) { assert(w.cancel()); result={kind:'cancelled'}; }
    assert.deepEqual(await w.future,result);
    assert.equal(ch[0].pendingReaders+ch[1].pendingReaders,0);
  }
  assert(held.close());
});

const inputs = ['a','b','c'].map(c=>'val Channel<int> '+c+' = Channel.new<int>(1); ').join('');
test('CLI contextual case, when, upon and atomic ALL use only the winning projection',async()=>{
  const selection='const Future<int> f = select<int> { '+
    'when<all>(a >> val x,b >> val y) -> x + y; '+
    'case c >> val stop -> stop; upon b >> val z -> z + 1; }; ';
  for (const writes of ['writech a,2; writech b,40;', 'writech c,42;', 'writech b,41;']) {
    await guest(base+inputs+selection+writes+' const int n = await f; return n; }',
      async main=>assert.equal(await main(),42n));
  }
});
test('CLI live quorum reports source ordinals, losing channel remains available',async()=>{
  await guest(base+inputs+pending+
    'writech a,20; writech b,30; writech c,21; p.add_quorum(7,2,a,c,b); '+
    'const Selection<int> r = await f; p.remove(7); p.add_any(8,a,b,c); '+
    'const Selection<int> s = await select from p; '+
    'return r.value_at(0) + r.value_at(1) + s.ordinal_at(0); }',async main=>assert.equal(await main(),42n));
});
test('CLI rejects aliases, impossible quotas and reads from maybe-unselected bindings',()=>{
  for(const statement of [
    'p.add_all(1,a,a);','p.add_quorum(1,3,a,b);',
    'await select<int> { when<any>(a >> val x,b >> val y) -> x; };',
    'await select<int> { upon<quorum=2>(a >> val x,b >> val y,c >> val z) -> z; };',
    'await select<int> { case<all>(a >> val x,a >> val y) -> x; };'
  ]) assert.throws(()=>compileLiveSelectV1(base+inputs+statement+pending+done),/duplicate endpoint|invalid combination|expected available/);
});

test('compiler tracks the physical plan size through edits and rejects empty snapshots',()=>{
  const prefix=base+inputs;
  const end='const Selection<int> r = await select from p; return r.key; }';
  const full=Array.from({length:85},(_,i)=>'p.add_all('+i+',a,b,c);').join(' ');
  assert.throws(()=>compileLiveSelectV1(prefix+'p.put(1,a); p.remove(1); '+end),/empty snapshot/);
  assert.throws(()=>compileLiveSelectV1(prefix+full+'p.add_any(85,a,b); '+end),/256 physical/);
  assert.doesNotThrow(()=>compileLiveSelectV1(prefix+full+'p.put(0,a); p.add_any(85,a,b); '+end));
  assert.doesNotThrow(()=>compileLiveSelectV1(prefix+full+'p.remove(0); p.add_all(85,a,b,c); '+end));
});

import {compileLiveSelectUnit} from '../src/live-select-compiler-v1.mjs';
const mixedPrefix=base+'val Channel<int> amount = Channel.new<int>(1); '+
  'val Channel<bool> approved = Channel.new<bool>(1); ';
const mixedArm='when<all>(approved >> val ok, amount >> val n) -> { if ok then return n + 1; fi return n - 1; };';
const mixed=mixedPrefix+'const Future<int> f = select<int> { '+mixedArm+' }; '+
  'writech amount, 43; writech approved, false; const int answer = await f; return answer; }';

test('typed receive lowering retains lexical slot order and checked payload decoders',async()=>{
  const {sites}=compileLiveSelectUnit(mixed);
  assert.deepEqual(sites,[[{
    hir:{introducer:'when',mode:'all',required:2,shape:'product',inputs:[
      {slot:2,ordinal:0,payload:'bool',transfer:'copy'},
      {slot:1,ordinal:1,payload:'int',transfer:'copy'}
    ]},
    mir:{op:'select_receive',sources:[2,1],take:2,mode:'all',decode:['bool01','i64']}
  }]]);
  await guest(mixed,async main=>assert.equal(await main(),42n));
  await guest(mixed.replace('43','41').replace('false','true').replace('when<all>','case<quorum=2>'),
    async main=>assert.equal(await main(),42n));
});

test('partial selection exposes no unproven payload and retains the losing value',async()=>{
  const source=mixedPrefix+'writech amount,41; writech approved,false; '+
    'const int count = await select<int> { when<any>(approved >> val ok,amount >> val n) -> 1; }; '+
    'const int rest = await select<int> { case amount >> val n -> n; }; return count + rest; }';
  const arm=compileLiveSelectUnit(source).sites[0][0];
  assert.equal(arm.hir.shape,'alternatives');
  assert.equal(arm.mir.take,1);
  await guest(source,async main=>assert.equal(await main(),42n));
  for(const src of [
    mixed.replace('when<all>','when<any>'),mixed.replace('when<all>','when<quorum=1>'),
    mixed.replace('if ok','if n'),mixed.replace('n + 1','ok + 1'),
    mixed.replace('false','0'),mixed.replace('43','true'),
    mixed.replace('new<bool>','new<int>'),mixed.replace('return answer','return n'),
    mixed.replace('const Future','p.put(1,approved); const Future')
  ]) assert.throws(()=>compileLiveSelectV1(src),/E_LIVE_SELECT_PROFILE/);
});

const mixedPlan=base+channel+'val Channel<bool> flag = Channel.new<bool>(1); ';
const projected='p.add_all(7,ch >> val n,flag >> val ok -> { if ok then return n + 1; fi return n - 1; }); ';
test('typed projections follow the committed generation through edits before resume',async()=>{
  await guest(mixedPlan+pending+projected+
    'p.disable(7); writech flag,false; writech ch,43; p.enable(7); p.clear(); '+
    'p.add_all(7,flag >> val x,ch >> val y -> 0); '+done,async main=>assert.equal(await main(),42n));
  await guest(mixedPlan+projected+'const Future<Selection<int>> f = select from p; '+
    'p.clear(); writech flag,true; writech ch,41; '+done,async main=>assert.equal(await main(),42n));
});
test('partial typed quorum hides missing inputs and preserves a losing channel',async()=>{
  await guest(mixedPlan+'val Channel<int> tail = Channel.new<int>(1); '+
    'writech flag,false; writech ch,1; writech tail,40; '+pending+
    'p.add_quorum(4,2,flag >> val ok,ch >> val x,tail >> val y -> 2); '+
    'const Selection<int> a = await f; p.clear(); p.put(5,tail); '+
    'const Selection<int> b = await select from p; return a.value + b.value; }',
    async main=>assert.equal(await main(),42n));
  for (const bad of ['p.add_any(1,flag >> val ok,ch >> val x -> x);',
    'p.add_all(1,flag >> val ok,ch >> val x -> ok);',
    'p.add_all(1,flag,ch >> val x -> x);',
    'p.add_all(1,flag >> val ok,ch >> val ok -> 1);',
    'p.add_all(1,flag,ch);'])
    assert.throws(()=>compileLiveSelectV1(mixedPlan+bad+pending+done),/expected available|bind every|duplicate|requires Channel/);
});
test('disabled deadlines do not keep an otherwise idle root waiting',async()=>{
  await guest(base+'p.put_after(2,60000); '+pending+'p.disable(2); '+done,
    async main=>assert.rejects(main(),/NO_PRODUCER/));
});

test('guest batch publishes only final typed group and one generation',async()=>{
  const setup=mixedPlan+'val Channel<int> late = Channel.new<int>(1); '+pending;
  const batch='p.edit { p.put(1,ch); p.clear(); '+
    'p.add_quorum(7,2,late >> val absent,flag >> val ok,ch >> val n -> { '+
    'if selected(ok) then if selected(n) then if ok then return n + 1; fi '+
    'return n - 1; fi return 0; fi return 0; }); }; ';
  await guest(setup+'writech flag,false; writech ch,42; '+batch+
    'const Selection<int> r = await f; return r.value + r.version; }',
    async main=>assert.equal(await main(),42n));
});
test('only the selected binding is refined and only in the true branch',async()=>{
  const group='p.add_any(1,flag >> val ok,ch >> val x -> { if selected(x) then return x; fi return 42; }); ';
  await guest(mixedPlan+pending+group+'writech flag,false; '+done,async main=>assert.equal(await main(),42n));
  for (const bad of [group.replace('return 42','return x'),group.replace('selected(x)','selected(ok)'),
    group.replace('selected(x)','selected(ch)'), 'p.edit { p.edit { p.clear(); }; };',
    'val SelectPlan<int> q = SelectPlan.new<int>(); p.edit { q.clear(); };'])
    assert.throws(()=>compileLiveSelectV1(mixedPlan+bad+pending+done),/expected available|unresolved|nested|own plan/);
});

test('direct and captured plan waits cannot initialize bool',()=>{
  for (const expr of ['const bool b = await select from p;',pending+'const bool b = await f;'])
    assert.throws(()=>compileLiveSelectV1(base+'p.put_after(1,0); '+expr+' return 42; }'),/result type mismatch/);
});
test('send waits for capacity and a late cancel preserves the committed receipt',async()=>{
  await guest(base+channel+'writech ch, 2; p.put_write(7,ch,40); '+pending+
    'p.put(7,ch); const Selection<int> first = await f; '+
    'p.put_write(8,ch,40); const Future<Selection<int>> sent = select from p; sent.cancel(); await sent; '+
    'p.put(8,ch); const Selection<int> last = await select from p; return first.value + last.value; }',
    async main=>assert.equal(await main(),42n));
});
test('cancel detaches pending sends and never runs a cancelled projection',async()=>{
  for (const source of [base+channel+'writech ch,1; p.put_write(1,ch,42); '+pending,
      base+channel+'const Future<int> f = select<int> { case ch >> val n -> 1; }; '])
    await guest(source+'f.cancel(); f.cancel(); await f; return 0; }',async main=>assert.rejects(main(),/E_SELECT_CANCELLED/));
  assert.throws(()=>compileLiveSelectV1(base+pending+'f.cancel(); return 0; }'),/unconsumed/);
  assert.throws(()=>compileLiveSelectV1(base+pending+'await f; f.cancel(); return 0; }'),/available Future/);
});

test('native consumer receives structured operations without JS expressions',async()=>{
  const {lowerLiveSelectV1}=await import('../src/live-select-compiler-v1.mjs');
  const {body,version}=lowerLiveSelectV1(mixedPlan+pending+
    'p.edit { p.add_any(9,flag >> val ok,ch >> val n -> { if selected(n) then return n; fi return -9223372036854775808; }); }; '+done);
  assert.equal(version,1);
  const edit=body.find(x=>x[0]==='edit');
  const [op,slot,key,mir,expr]=edit[2][0];
  assert.deepEqual([op,slot,key],['group',0,'9']);
  assert.deepEqual(mir.decode,['bool01','i64']);
  assert.deepEqual(expr,['if',['selected',1],['member',1,'i64'],'-9223372036854775808']);
  assert.deepEqual(body.at(-1),['return',['field',4,'value']]);
});

import {wideCases} from './fixtures/select-source-v2/wide-cases.mjs';
for (const {name,source,reject,value} of wideCases) {
  test('guest arm identities and wide receives: '+name,async()=>{
    if (reject) assert.throws(()=>compileLiveSelectV1(source),new RegExp(reject));
    else await guest(source,async main=>assert.equal(await main(),BigInt(value)));
  });
}

import {rendezvousCases} from './fixtures/select-source-v2/rendezvous-cases.mjs';
for (const [index,c] of rendezvousCases.entries()) {
  test('shared unbuffered guest '+index,async()=>{
    if (c.reject) {
      assert.throws(()=>compileLiveSelectV1(c.source),new RegExp(c.reject));
      return;
    }
    await guest(c.source,async main=>{
      if (c.error) await assert.rejects(main(),new RegExp(c.error));
      else assert.equal(await main(),BigInt(c.value));
    });
  });
}

test('CLI unbuffered two-of-three joins two pending sends in source order',async()=>{
  await guest(`pub susp fnc main(): int {
    val Channel<int> a = Channel.new<int>(0);
    val Channel<int> b = Channel.new<int>(0);
    val Channel<int> c = Channel.new<int>(0);
    val SelectPlan<int> p = SelectPlan.new<int>();
    val SelectPlan<int> q = SelectPlan.new<int>();
    p.add_quorum(7,2,a,b,c);
    const Future<Selection<int>> r = select live from p;
    q.put_write(1,c,2);
    const Future<Selection<int>> f = select from q;
    writech a,40;
    const Selection<int> hit = await r;
    await f;
    return hit.value_at(0) + hit.ordinal_at(1);
  }`,async main=>assert.equal(await main(),42n));
});

test('a receive is one >> token pair, never two spaced marks',async()=>{
  const arm=op=>base+inputs+'const Future<int> f = select<int> { case a '+op+' val n -> n; }; '+
    'writech a,42; const int n = await f; return n; }';
  await guest(arm('>>'),async main=>assert.equal(await main(),42n));
  for (const op of ['> >','>\n>','>/* */>']) assert.throws(()=>compileLiveSelectV1(arm(op)),/expected >>/);
  const edit=op=>mixedPlan+pending+'p.add_any(1,flag '+op+' val ok,ch >> val x -> 42); writech flag,true; '+done;
  await guest(edit('>>'),async main=>assert.equal(await main(),42n));
  assert.throws(()=>compileLiveSelectV1(edit('> >')),/expected >>/);
});
test('arm blocks accept a caret return and else, and arms accept comma separators',async()=>{
  const program=(arms,writes)=>base+inputs+'const Future<int> f = select<int> { '+arms+' }; '+writes+
    ' const int n = await f; return n; }';
  const partial='when<any>(a >> val x,b >> val y) -> { if selected(x) then ^ x + 1; else ^ 42; fi }';
  await guest(program(partial,'writech a,41;'),async main=>assert.equal(await main(),42n));
  await guest(program(partial+',','writech b,7;'),async main=>assert.equal(await main(),42n));
  await guest(program('case a >> val x -> { ^ x; }, upon b >> val y -> y','writech b,42;'),
    async main=>assert.equal(await main(),42n));
  // The else branch proves nothing about the unselected binding.
  assert.throws(()=>compileLiveSelectV1(program(partial.replace('^ 42','^ x'),'writech a,1;')),/expected available/);
  assert.throws(()=>compileLiveSelectV1(program('case a >> val x -> x upon b >> val y -> y','writech a,1;')),/between arms/);
});
