// Actual worker control loop -> shared completion history reference.
// Scope: deterministic host scheduler, two owner generations, synchronous
// callbacks, bounded ready queue. Admission is NOT terminal settlement.
import assert from 'node:assert/strict';
import {pathToFileURL} from 'node:url';
import {resolve} from 'node:path';
import {createWorkerControlLoop} from '../src/worker-control-loop.mjs';
if(process.argv.length!==3)throw Error('expected exact shared checker path');
const {checkCompletionTrace}=await import(pathToFileURL(resolve(process.argv[2])).href);
const counts={histories:0,actions:0,traceOperations:0,accepted:0,denied:0,delivered:0,failed:0,cancelled:0,staged:0,mutants:0};
const depth=5,alphabet=7;
function run(word,capacity){
 const turns=[],observed=['absent','absent'],operations=[],payloads=[],faults=[];
 const failure=new Error('expected slot 1 failure');
 let clock=0,activeFailure=false;
 function record(slot,action,call){
   const invoke=clock++;
   const changed=call();
   assert.equal(typeof changed,'boolean');
   operations.push({id:'op'+operations.length,slot,action,invoke,respond:clock++,changed});
   return changed;
 }
 function transition(slot,action,state){
   record(slot,action,()=>{observed[slot]=state;return true;});
 }
 const loop=createWorkerControlLoop({maxOwners:2,maxSuspended:2,maxReady:capacity,
   postTurn:fn=>turns.push(fn),onTurnError(error){
     assert.equal(error,failure);
     assert.equal(activeFailure,true);
     faults.push(error);activeFailure=false;transition(1,'fail','failure');
   }});
 const tickets=[];
 for(let i=0;i<2;i++){
   assert.equal(loop.attachOwner('owner'+i,1),true);
   assert.equal(record(i,'enqueue',()=>{
     tickets[i]=loop.beginSuspension('owner'+i,1,value=>{
       assert.equal(observed[i],'queued');
       transition(i,'start','running');payloads.push([i,value]);
       if(i===1){activeFailure=true;throw failure;}
       transition(i,'succeed','success');
     });
     if(tickets[i])observed[i]='queued';
     return tickets[i]!==null;
   }),true);
 }
 // Independent FIFO oracle. State is derived from public operation semantics,
 // never from the shared lifecycle checker or runtime internals.
 const waiting=new Set([0,1]),ready=[],staged=[],expectedPayloads=[];
 let scheduled=false,dropped=0,done=0,errors=0;
 const promote=()=>{while(staged.length&&ready.length<capacity)ready.push(staged.shift());};
 const admitted=i=>ready.includes(i)||staged.includes(i);
 function verify(){
   const s=loop.stats;
   assert.equal(s.suspended,waiting.size);assert.equal(s.ready,ready.length);
   assert.equal(s.settled,staged.length);assert.equal(s.completed,done);
   assert.equal(s.errors,errors);assert.equal(s.dropped,dropped);
   assert.equal(s.owners,2);assert.equal(s.closed,false);
   assert.equal(turns.length,Number(scheduled));assert.equal(activeFailure,false);
   assert.deepEqual(payloads,expectedPayloads);assert.equal(faults.length,errors);
   if(staged.length)counts.staged++;
 }
 verify();
 for(let k=0;k<depth;k++){
   const op=word%alphabet;word=Math.floor(word/alphabet);
   if(op<2){
     const i=op,expected=waiting.has(i)&&!admitted(i);
     assert.equal(loop.complete(tickets[i],BigInt(i+41)),expected);
     if(expected){counts.accepted++;if(ready.length<capacity&&!staged.length){ready.push(i);scheduled=true;}else staged.push(i);}
     else counts.denied++;
   }else if(op<4){
     const i=op-2,expected=waiting.delete(i);
     const changed=record(i,'cancel',()=>{const accepted=loop.cancel(tickets[i]);if(accepted)observed[i]='cancelled';return accepted;});
     assert.equal(changed,expected);
     if(expected){
       counts.cancelled++;const r=ready.indexOf(i),s=staged.indexOf(i);
       if(r>=0){ready.splice(r,1);dropped++;}if(s>=0)staged.splice(s,1);
       promote();if(ready.length)scheduled=true;
     }else counts.denied++;
   }else if(op===4){
     if(scheduled){
       scheduled=false;
       if(ready.length){
         const i=ready.shift();waiting.delete(i);
         expectedPayloads.push([i,BigInt(i+41)]);
         if(i===1){errors++;counts.failed++;}else {done++;counts.delivered++;}
         promote();
       }
       scheduled=ready.length>0;
       turns.shift()();
     }
   }else if(op===5){
     assert.equal(loop.complete({...tickets[0]},99n),false);counts.denied++;
   }else{
     assert.equal(loop.cancel({...tickets[1]}),false);counts.denied++;
   }
   counts.actions++;verify();
 }
 const trace={initial:['absent','absent'],final:observed.slice(),operations};
 const result=checkCompletionTrace(trace);
 assert.equal(result.status,'linearizable',JSON.stringify(trace));
 assert.equal(result.order.length,operations.length);
 // Flip one actual terminal result or live state; no same-order witness may
 // accept an impossible observation. All mapped operations are sequential.
 const corrupted={...trace,final:trace.final.slice()};
 corrupted.final[0]=observed[0]==='success'?'failure':'success';
 assert.equal(checkCompletionTrace(corrupted).status,'not_linearizable');
 counts.mutants++;counts.traceOperations+=operations.length;
 loop.close();counts.histories++;
}
for(const capacity of [1,2])for(let word=0;word<alphabet**depth;word++)run(word,capacity);
assert.equal(counts.histories,2*alphabet**depth);
assert.equal(counts.actions,counts.histories*depth);
for(const key of ['accepted','denied','delivered','failed','cancelled','staged','mutants'])assert.ok(counts[key]>0,key);
console.log('WORKER_COMPLETION_TRACE_PASS '+JSON.stringify(counts));
