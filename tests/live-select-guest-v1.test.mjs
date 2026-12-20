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

test('timer wakes suspended root and a pinned deadline survives removal',{timeout:5000},async()=>{
  await guest(base+'p.put_after(42,20); const Future<Selection<int>> f = select from p; '+
    'p.remove(42); const Selection<int> r = await f; return r.key; }',
    async main=>assert.equal(await main(),42n));
  await guest(base+pending+'p.put_after(1,0); '+done,
    async main=>assert.rejects(main(),/E_SELECTION_NO_VALUE/));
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
