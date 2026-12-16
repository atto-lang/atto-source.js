import test from 'node:test';
import assert from 'node:assert/strict';
import {createWorkerControlLoop} from '../src/worker-control-loop.mjs';
test('bounded ordinary traffic, urgent priority, staged completion FIFO',()=>{
 let cases=0,dispatches=0;
 for(const k of [1,2,4])for(const ready of [1,2,4])for(let n=1;n<=8;n++)for(let round=0;round<4;round++){
  const turns=[],seen=[],errors=[];
  const loop=createWorkerControlLoop({maxOwners:2,maxReady:ready,maxSuspended:8,maxControl:1,maxOrdinaryControl:1,maxOrdinaryBurst:k,postTurn:f=>turns.push(f),onTurnError:e=>errors.push(e)});
  assert(loop.attachOwner('data',1));assert(loop.attachOwner('control',1));
  const tickets=Array.from({length:n},(_,i)=>loop.beginSuspension('data',1,()=>seen.push(i)));
  for(const t of tickets)assert(loop.complete(t,0));
  let ordinary=0,urgent=0;
  const replenish=()=>{assert(loop.admitOrdinaryControl('control',1,()=>ordinary++));};
  replenish();assert(!loop.admitOrdinaryControl('control',1,()=>assert.fail('capacity')));
  assert(loop.admitControl('control',1,()=>urgent++));assert(!loop.admitControl('control',1,()=>assert.fail('urgent cap')));
  turns.shift()();assert.equal(urgent,1);assert.equal(ordinary,0);assert.deepEqual(seen,[]);
  assert.equal(loop.stats.ordinaryBurst,0);
  let last=0;
  while(seen.length<n){
   const before=ordinary;assert(turns.length);turns.shift()();dispatches++;
   last++;assert(last<=k+1);
   if(ordinary!==before)replenish();
   else last=0;
   assert.equal(loop.stats.ready<=ready,true);assert.equal(loop.stats.ordinaryBurst<=k,true);
  }
  assert.deepEqual(seen,Array.from({length:n},(_,i)=>i));
  assert.equal(loop.stats.suspended,0);assert.equal(loop.stats.settled,0);
  assert(loop.retireOwner('control',1));assert(loop.retireOwner('data',1));
  while(turns.length)turns.shift()();
  assert.deepEqual(errors,[]);assert.equal(loop.stats.ordinaryControl,0);loop.close();cases++;
 }
 assert.equal(cases,288);console.log('ORDINARY_CONTROL_BURST_PASS cases='+cases+' dispatches='+dispatches);
});
test('retirement and close refund ordinary lane; invalid limit rejected',()=>{
 const turns=[],loop=createWorkerControlLoop({maxOrdinaryControl:1,postTurn:f=>turns.push(f)});
 assert.throws(()=>createWorkerControlLoop({maxOrdinaryBurst:0}),TypeError);
 assert(loop.attachOwner('a',1));assert(loop.admitOrdinaryControl('a',1,()=>assert.fail('stale')));
 assert(loop.retireOwner('a',1));assert(loop.attachOwner('a',2));
 assert(!loop.admitOrdinaryControl('a',1,()=>{}));assert(loop.admitOrdinaryControl('a',2,()=>assert.fail('closed')));
 loop.close();while(turns.length)turns.shift()();assert.equal(loop.stats.ordinaryControl,0);
});
