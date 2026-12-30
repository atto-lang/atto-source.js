import assert from 'node:assert/strict';
import {test} from 'node:test';
import {createWorkerControlLoop} from '../src/worker-control-loop.mjs';
import {createAtomicWaitArbiter} from '../src/atomic-wait-arbiter-v1.mjs';
function fixture(options={},arbiterOptions={}){
  const turns=[],out=[];
  const loop=createWorkerControlLoop({maxOwners:4,maxSuspended:4,maxReady:1,postTurn:f=>turns.push(f),...options});
  assert(loop.attachOwner("actor",1));
  const a=createAtomicWaitArbiter(loop,arbiterOptions);
  const drain=()=>{let n=0;while(turns.length){assert(++n<100);turns.shift()();}};
  const wait=(expected=0n,ms=5000)=>a.wait_async("actor",1,expected,ms,v=>{out.push(v);});
  return {a,loop,out,drain,wait};
}
test('notification wins at admission, before any dispatch',()=>{
  const {a,loop,out,drain,wait}=fixture();
  try{
    const h=wait();assert(h);assert.equal(loop.stats.retainedOwners,1);
    assert.equal(loop.retireOwner("actor",1),false);
    assert.equal(a.notify_all(),1);
    assert.equal(h.cancel(),false);assert.deepEqual(out,[]);
    assert.equal(loop.stats.retainedOwners,0);
    drain();assert.deepEqual(out,["notified"]);
    assert.equal(loop.stats.suspended,0);assert.equal(a.notify_all(),0);
  }finally{a.close();drain();}
});
test('mismatch, timeout, cancellation, capacity and exact generation exhaustion',()=>{
  const {a,loop,out,drain,wait}=fixture({}, {maxWaiters:1,generationLimit:4});
  try{
    assert.throws(()=>wait(0,5));assert.throws(()=>wait(0n,Infinity));
    a.store(3n);assert.equal(a.fetch_add(1n),3n);assert.equal(a.fetch_sub(4n),4n);
    const first=wait(1n);assert.equal(first.generation,1);assert.equal(first.cancel(),false);drain();
    const second=wait(0n,0);assert.equal(second.generation,2);drain();
    const third=wait();assert.equal(wait(),null);assert.equal(a.stats.generation,3);
    assert(third.cancel());assert.equal(third.cancel(),false);drain();
    const last=wait();assert.equal(last.generation,4);assert.equal(third.cancel(),false);
    assert.equal(a.notify_all(),1);drain();assert.equal(wait(),null);
    assert.deepEqual(out,["mismatch","timeout","cancelled","notified"]);
    assert.equal(loop.stats.retainedOwners,0);assert.equal(loop.stats.suspended,0);
  }finally{a.close();drain();}
});
test('ready backpressure stages outcomes; no inline callbacks or lost completions',()=>{
  const {a,loop,out,drain,wait}=fixture();
  try{
    const all=Array.from({length:4},()=>wait());assert(all.every(Boolean));assert.equal(wait(),null);
    assert.equal(a.notify_all(),4);assert.equal(loop.stats.ready,1);assert.equal(loop.stats.settled,3);
    assert.deepEqual(out,[]);assert(all.every(x=>!x.cancel()));drain();
    assert.deepEqual(out,Array(4).fill("notified"));assert.equal(loop.stats.suspended,0);
  }finally{a.close();drain();}
});
test('retirement is fenced while pending; queued completion cannot revive an actor',()=>{
  const {a,loop,out,drain,wait}=fixture();
  try{
    const h=wait();assert.equal(loop.retireOwner("actor",1),false);
    assert(h.cancel());assert(loop.retireOwner("actor",1));assert(loop.attachOwner("actor",2));
    assert.equal(h.cancel(),false);drain();assert.deepEqual(out,[]);
    assert.equal(wait(),null);
    const next=a.wait_async("actor",2,0n,5000,v=>out.push(v));assert(next);
    assert.equal(a.notify_all(),1);drain();assert.deepEqual(out,["notified"]);
  }finally{a.close();drain();}
});
test('actual timer, monotonic deadline, unrelated event-loop progress',async()=>{
  const {a,loop,out,drain,wait}=fixture();
  try{
    const start=performance.now();const h=wait(0n,25);assert(h);
    await new Promise(r=>setImmediate(r));assert.deepEqual(out,[]);
    const limit=performance.now()+3000;
    while(a.stats.active){assert(performance.now()<limit);await new Promise(r=>setTimeout(r,2));}
    assert(performance.now()-start>=25);assert.equal(h.cancel(),false);
    drain();assert.deepEqual(out,["timeout"]);assert.equal(loop.stats.retainedOwners,0);
  }finally{a.close();drain();}
});
test('close settles pending waiters exactly once; rejection refunds owner credits',()=>{
  const {a,loop,out,drain,wait}=fixture();
  assert.throws(()=>a.wait_async("actor",1,0n,5000,async()=>{}));
  assert.equal(loop.stats.retainedOwners,0);
  assert.equal(a.wait_async("missing",1,0n,1,()=>{}),null);
  const h=wait();assert(a.close());assert.equal(a.close(),false);assert.equal(h.cancel(),false);
  assert.equal(a.notify_all(),0);assert.equal(wait(),null);assert.throws(()=>a.store(1n));drain();
  assert.deepEqual(out,["cancelled"]);assert.equal(loop.stats.retainedOwners,0);assert.equal(loop.stats.suspended,0);
});
test('repeated real scheduler arbitration across bounded queues',()=>{
  const {a,loop,out,drain,wait}=fixture();
  try{
    for(let round=0;round<128;round++){
      const all=Array.from({length:4},()=>wait());assert(all.every(Boolean));
      assert(all[0].cancel());assert.equal(a.notify_all(),3);assert(all.every(h=>!h.cancel()));
      drain();assert.equal(loop.stats.suspended,0);assert.equal(loop.stats.retainedOwners,0);
      assert.equal(a.stats.active,0);
    }
    assert.equal(out.length,512);assert.equal(out.filter(x=>x==="cancelled").length,128);
    assert.equal(out.filter(x=>x==="notified").length,384);
    console.log("PASS 512 scheduler-arbitrated waits; 128 cancel, 384 notify, zero retained");
  }finally{a.close();drain();}
});
