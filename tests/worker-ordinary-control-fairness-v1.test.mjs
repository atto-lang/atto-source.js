import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createWorkerControlLoop} from '../src/worker-control-loop.mjs';

// Actual serialized host dispatch. Bound deliberately excludes urgent CONTROL,
// retire/cancel, and cooperation hints. Count dispatches, not wall time.
test('continuously queued DATA survives sustained ordinary CONTROL arrivals',()=>{
 let cases=0,ticks=0;
 for(let burst=1;burst<=8;burst++)for(let primed=0;primed<=burst;primed++)for(let ahead=0;ahead<16;ahead++){
  const posted=[],seen=[];
  let refill=true;
  const loop=createWorkerControlLoop({maxOwners:2,maxReady:18,maxOrdinaryControl:1,maxOrdinaryBurst:burst,postTurn:fn=>posted.push(fn)});
  assert(loop.attachOwner('data',1));assert(loop.attachOwner('control',1));
  const ordinary=()=>{seen.push('ordinary');if(refill)assert(loop.admitOrdinaryControl('control',1,ordinary));};
  const turn=()=>{assert.equal(posted.length,1);posted.shift()();};
  assert(loop.admitOrdinaryControl('control',1,ordinary));
  for(let i=0;i<primed;i++)turn();
  assert.equal(loop.stats.ordinaryBurst,primed);
  seen.length=0;
  for(let i=0;i<ahead;i++)assert(loop.admitData('data',1,()=>seen.push('older:'+i)));
  assert(loop.admitData('data',1,()=>{seen.push('target');refill=false;}));
  assert(loop.admitData('data',1,()=>seen.push('younger')));
  const bound=(burst+1)*(ahead+1)-primed;
  for(let i=0;i<bound;i++)turn();
  assert.equal(seen.at(-1),'target');
  assert.equal(seen.length,bound);
  assert.deepEqual(seen.filter(x=>x!=='ordinary'),[...Array.from({length:ahead},(_,i)=>'older:'+i),'target']);
  while(posted.length)turn();
  assert.equal(seen.at(-1),'younger');
  assert.equal(loop.stats.ready,0);assert.equal(loop.stats.ordinaryControl,0);
  assert.equal(loop.stats.errors,0);loop.close();
  cases++;ticks+=bound;
 }
 assert.equal(cases,704);
 console.log('WORKER_ORDINARY_FAIRNESS_PASS|cases='+cases+'|boundedDispatches='+ticks+'|guest=no');
});

test('urgent CONTROL is intentionally outside the ordinary burst bound',()=>{
 const posted=[],seen=[];
 let remaining=64;
 const loop=createWorkerControlLoop({maxOrdinaryBurst:1,maxControl:1,postTurn:fn=>posted.push(fn)});
 assert(loop.attachOwner('data',1));assert(loop.attachOwner('control',1));
 const urgent=()=>{seen.push('urgent');if(--remaining)assert(loop.admitControl('control',1,urgent));};
 assert(loop.admitData('data',1,()=>seen.push('data')));
 assert(loop.admitControl('control',1,urgent));
 for(let i=0;i<64;i++){assert.equal(posted.length,1);posted.shift()();}
 assert.equal(seen.length,64);assert(seen.every(x=>x==='urgent'));
 assert.equal(posted.length,1);posted.shift()();
 assert.equal(seen.at(-1),'data');assert.equal(posted.length,0);loop.close();
});
