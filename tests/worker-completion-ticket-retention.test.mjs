import assert from 'node:assert/strict';
import {test} from 'node:test';
import {createWorkerControlLoop} from '../src/worker-control-loop.mjs';

// Retain stale tickets throughout the test. They must not affect later work.
test('terminal tickets remain inert across lifecycle and owner generations',()=>{
  const turns=[], seen=[], stale=[];
  const loop=createWorkerControlLoop({maxOwners:1,maxSuspended:2,maxReady:1,
    postTurn:fn=>turns.push(fn)});
  for(let epoch=1;epoch<=1024;epoch++){
    assert.equal(loop.attachOwner('owner',epoch),true);
    const a=loop.beginSuspension('owner',epoch,v=>{seen.push(v);});
    const b=loop.beginSuspension('owner',epoch,v=>{seen.push(v);});
    assert.ok(a&&b);
    assert.equal(loop.complete(a,epoch),true);
    assert.equal(loop.complete(b,-epoch),true);
    assert.equal(loop.cancel(b),true);
    stale.push(a,b);
    while(turns.length)turns.shift()();
    assert.equal(seen.at(-1),epoch);
    assert.equal(loop.retireOwner('owner',epoch),true);
    for(const ticket of [a,b,stale[0]]){
      assert.equal(loop.complete(ticket,0),false);
      assert.equal(loop.cancel(ticket),false);
    }
    assert.equal(loop.stats.suspended,0);
    assert.equal(loop.stats.ready,0);
    assert.equal(loop.stats.settled,0);
  }
  assert.equal(seen.length,1024);
  loop.close();
  for(const ticket of stale){assert.equal(loop.cancel(ticket),false);assert.equal(loop.complete(ticket,0),false);}
});

test('failure and close release logical records even with retained tickets',()=>{
  for(const mode of ['close','retire','post-failure']){
    const turns=[];
    const loop=createWorkerControlLoop({postTurn:fn=>{
      if(mode==='post-failure')throw Error('host schedule failure');
      turns.push(fn);
    }});
    assert.equal(loop.attachOwner('owner',1),true);
    const ticket=loop.beginSuspension('owner',1,()=>assert.fail('retired callback'));
    assert.ok(ticket);
    if(mode==='post-failure')assert.equal(loop.complete(ticket,1),false);
    else if(mode==='retire')assert.equal(loop.retireOwner('owner',1),true);
    else loop.close();
    assert.equal(loop.stats.suspended,0);
    assert.equal(loop.cancel(ticket),false);
    assert.equal(loop.complete(ticket,1),false);
    while(turns.length)turns.shift()();
  }
});

test('ticket registry holds primitive identities rather than callback records',()=>{
  // Synchronous constructor-only instrumentation; restore the intrinsic
  // before issuing any tickets. This avoids nondeterministic GC timing.
  const Original=globalThis.WeakMap;
  const observed=[];
  class ObservedWeakMap extends Original {
    set(key,value){observed.push(typeof value);return super.set(key,value);}
  }
  let loop;
  try{
    globalThis.WeakMap=ObservedWeakMap;
    loop=createWorkerControlLoop({postTurn:()=>assert.fail('unexpected scheduling')});
  }finally{globalThis.WeakMap=Original;}
  assert.equal(loop.attachOwner('owner',1),true);
  const ticket=loop.beginSuspension('owner',1,()=>assert.fail('retired callback'));
  assert.ok(ticket);
  assert.equal(loop.cancel(ticket),true);
  assert.equal(loop.complete(ticket,1),false);
  assert.deepEqual(observed,['number']);
  loop.close();
});
