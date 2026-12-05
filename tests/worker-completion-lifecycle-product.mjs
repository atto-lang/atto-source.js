// Bounded differential test of the actual trusted-host control loop.
// Refines only the admitted-suspension / queued / delivered / cancelled projection.
// Unlike the shared abstract model, completion admission is cancellable until dispatch;
// staged completion is not a ready turn. No transport, failure or guest ABI claim.
import assert from 'node:assert/strict';
import {createWorkerControlLoop} from '../src/worker-control-loop.mjs';

const depth=5, alphabet=7;
let histories=0,operations=0,stagedObservations=0,cancelQueued=0,cancelStaged=0,
    delivered=0,denied=0,emptyTicks=0;
function run(word,capacity){
  const turns=[], seen=[], expectedSeen=[];
  const loop=createWorkerControlLoop({maxOwners:3,maxSuspended:3,maxReady:capacity,
    postTurn:fn=>turns.push(fn)});
  const tickets=Array.from({length:3},(_,i)=>{
    assert.equal(loop.attachOwner('slot'+i,1),true);
    return loop.beginSuspension('slot'+i,1,v=>{seen.push([i,v]);});
  });
  assert.ok(tickets.every(Boolean));
  // Independent oracle stores ordered lists and derives each slot's status.
  const waiting=new Set([0,1,2]),ready=[],staged=[];
  let scheduled=false,expectedDropped=0;
  const promote=()=>{while(staged.length&&ready.length<capacity)ready.push(staged.shift());};
  function check(){
    assert.deepEqual(seen,expectedSeen);
    const s=loop.stats;
    assert.equal(s.suspended,waiting.size);
    assert.equal(s.ready,ready.length);
    assert.equal(s.settled,staged.length);
    assert.equal(s.completed,expectedSeen.length);
    assert.equal(s.dropped,expectedDropped);
    assert.equal(s.errors,0);
    assert.equal(s.owners,3);
    assert.equal(turns.length,Number(scheduled));
    assert.ok(ready.length<=capacity);
    if(staged.length)stagedObservations++;
  }
  check();
  for(let n=0;n<depth;n++){
    const op=word%alphabet; word=Math.floor(word/alphabet);
    if(op===6){
      if(scheduled){
        scheduled=false;
        if(ready.length){
          const i=ready.shift();
          waiting.delete(i);
          expectedSeen.push([i,BigInt(i+10)]);delivered++;
          promote();
        }else emptyTicks++;
        scheduled=ready.length>0;
        assert.ok(turns.length);
        turns.shift()();
      }else{assert.equal(turns.length,0);emptyTicks++;}
    }else{
      const i=op%3;
      const ri=ready.indexOf(i),si=staged.indexOf(i);
      if(op<3){
        const accept=waiting.has(i)&&ri<0&&si<0;
        if(accept){
          if(ready.length<capacity&&!staged.length){ready.push(i);scheduled=true;}
          else staged.push(i);
        }else denied++;
        assert.equal(loop.complete(tickets[i],BigInt(i+10)),accept);
      }else{
        const accept=waiting.delete(i);
        if(accept){
          if(ri>=0){ready.splice(ri,1);expectedDropped++;cancelQueued++;}
          if(si>=0){staged.splice(si,1);cancelStaged++;}
          promote();
          if(ready.length)scheduled=true;
        }else denied++;
        assert.equal(loop.cancel(tickets[i]),accept);
      }
    }
    operations++;check();
  }
  loop.close();histories++;
}
for(const capacity of [1,3])for(let word=0;word<alphabet**depth;word++)run(word,capacity);
assert.equal(histories,2*alphabet**depth);
assert.equal(operations,histories*depth);
assert.ok(stagedObservations&&cancelQueued&&cancelStaged&&delivered&&denied&&emptyTicks);
console.log('WORKER_COMPLETION_PRODUCT_PASS '+JSON.stringify({histories,operations,stagedObservations,cancelQueued,cancelStaged,delivered,denied,emptyTicks}));
