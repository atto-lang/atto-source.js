import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createWorkerControlLoop} from '../src/worker-control-loop.mjs';

// Actual host scheduling. A continuously replenished ready queue previously
// starved accepted staged completions: promotion ran after each callback.
test('accepted staged completions take freed DATA capacity before callback refill',()=>{
  let cases=0,dispatches=0,denied=0;
  for(let capacity=1;capacity<=4;capacity++)for(let count=1;count<=4;count++)for(let burst=1;burst<=4;burst++){
    const posted=[],seen=[],attempts=[];
    let refill=true;
    const loop=createWorkerControlLoop({maxOwners:3,maxSuspended:count,maxReady:capacity,
      maxOrdinaryControl:1,maxOrdinaryBurst:burst,postTurn:fn=>posted.push(fn)});
    for(const name of ['flood','io','control'])assert(loop.attachOwner(name,1));
    const flood=()=>{
      seen.push('data');
      if(refill)attempts.push(loop.admitData('flood',1,flood));
    };
    const ordinary=()=>{seen.push('control');if(refill)assert(loop.admitOrdinaryControl('control',1,ordinary));};
    for(let i=0;i<capacity;i++)assert(loop.admitData('flood',1,flood));
    const tickets=Array.from({length:count},(_,i)=>loop.beginSuspension('io',1,v=>{
      seen.push(v);if(i===count-1)refill=false;
    }));
    assert(tickets.every(Boolean));
    for(let i=0;i<count;i++)assert(loop.complete(tickets[i],i));
    assert.equal(loop.stats.settled,count);
    assert(loop.admitOrdinaryControl('control',1,ordinary));
    const bound=(burst+1)*(capacity+count);
    for(let step=0;step<bound;step++){
      assert.equal(posted.length,1);
      posted.shift()();
      assert(loop.stats.ready<=capacity);
      assert.equal(loop.stats.errors,0);
    }
    // All accepted completions must arrive in their publication order,
    // after older DATA, despite the attempt to refill from every DATA turn.
    assert.deepEqual(seen.filter(x=>x!=='control'),[
      ...Array(capacity).fill('data'),...Array.from({length:count},(_,i)=>i)]);
    assert.equal(seen.at(-1),count-1);
    assert.equal(attempts.length,capacity);
    // If count < capacity, later refill may be admitted behind every
    // previously staged completion, never in front of any of them.
    assert.equal(attempts.filter(x=>!x).length,Math.min(capacity,count));
    denied+=attempts.filter(x=>!x).length;
    assert.equal(loop.stats.suspended,0);
    assert.equal(loop.stats.settled,0);
    for(const t of tickets){assert.equal(loop.complete(t,999),false);assert.equal(loop.cancel(t),false);}
    while(posted.length){assert.equal(posted.length,1);posted.shift()();}
    assert.equal(loop.stats.errors,0);loop.close();
    cases++;dispatches+=bound;
  }
  assert.equal(cases,64);
  console.log('WORKER_STAGED_FAIRNESS_PASS|cases='+cases+'|boundedDispatches='+dispatches+'|deniedRefills='+denied+'|guest=no');
});

test('promotion before callback preserves cancellation and retirement',()=>{
 for(const action of ['cancel','retire']){
  const posted=[],seen=[];
  const loop=createWorkerControlLoop({maxReady:1,postTurn:fn=>posted.push(fn)});
  assert(loop.attachOwner('data',1));assert(loop.attachOwner('io',1));
  const ticket=loop.beginSuspension('io',1,v=>seen.push(v));
  assert(loop.admitData('data',1,()=>{
    if(action==='cancel')assert(loop.cancel(ticket));
    else assert(loop.retireOwner('io',1));
  }));
  assert(loop.complete(ticket,42));
  posted.shift()();
  while(posted.length)posted.shift()();
  assert.deepEqual(seen,[]);assert.equal(loop.stats.suspended,0);
  assert.equal(loop.stats.ready,0);assert.equal(loop.stats.settled,0);
  assert.equal(loop.stats.errors,0);loop.close();
 }
});
