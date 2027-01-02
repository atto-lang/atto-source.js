import test from 'node:test';
import assert from 'node:assert/strict';
import {compileScheduledUnwindV1} from '../src/scheduled-unwind-compiler.mjs';
import * as runtime from '../src/scheduled-unwind-runtime.mjs';
import {createWorkerControlLoop} from '../src/worker-control-loop.mjs';
import {SelectableI64Future} from '../src/selectable-i64-future.mjs';
const source='pub suspends fnc run(rebind Future<int> d0, rebind Future<int> d1, rebind Future<int> fallback, rebind Future<int> body): int { defer await d0; defer await d1; recover |err, cursor| -> { return await fallback; }; return await body; }';
function* perm(a){if(!a.length){yield [];return;}for(let i=0;i<a.length;i++)for(const p of perm(a.filter((_,j)=>i!==j)))yield [a[i],...p];}
test('compiled cleanup retains completions under one-slot ready backpressure',async()=>{
 const guest=await import('data:text/javascript,'+encodeURIComponent(compileScheduledUnwindV1(source)));
 const orders=[...perm([0,1,2])],causes=['return','raise','cancel'];
 let histories=0,advances=0,staged=0,controls=0;
 for(let rot=0;rot<3;rot++)for(const a of orders)for(const b of orders)for(const c of orders){
  const turns=[],errors=[],loop=createWorkerControlLoop({maxOwners:3,maxReady:1,maxSuspended:3,maxControl:1,postTurn:f=>turns.push(f),onTurnError:e=>errors.push(e)});
  const f=Array.from({length:3},()=>Array.from({length:4},()=>new SelectableI64Future()));
  const outcomes=[[],[],[]],kind=[0,1,2].map(i=>causes[(i+rot)%3]);
  const key=i=>'owner'+i;
  function step(){assert.ok(turns.length);turns.shift()();assert.deepEqual(errors,[]);}
  function drain(){let n=0;while(turns.length){assert(++n<=16);step();}}
  function checkWait(i,index){assert.deepEqual(f[i].map(x=>x.pendingWaiters),f[i].map((_,j)=>Number(index===j)));}
  for(let i=0;i<3;i++){
   assert(loop.attachOwner(key(i),1));
   assert(guest.start(runtime,loop,key(i),{tenant_id:'t',actor_id:i+1,generation:1},f[i],v=>outcomes[i].push(v)));
   drain();checkWait(i,3);
  }
  assert.equal(loop.stats.retainedOwners,3);assert.equal(loop.stats.suspended,3);
  function batch(order,index,complete,next){
   for(const i of order){assert(complete(i));advances++;}
   assert.equal(loop.stats.ready,1);assert.equal(loop.stats.settled,2);staged+=2;
   assert.equal(loop.stats.retainedOwners,3);assert.deepEqual(outcomes,[[],[],[]]);
   let control=0;
   assert(loop.admitControl(key(order[0]),1,()=>control++));
   assert.equal(loop.admitControl(key(order[1]),1,()=>assert.fail('control capacity')),false);
   step();assert.equal(control,1);controls++;
   assert.equal(loop.stats.ready,1);assert.equal(loop.stats.settled,2);
   drain();assert.equal(loop.stats.ready,0);assert.equal(loop.stats.settled,0);
   if(next!==null)for(let i=0;i<3;i++)checkWait(i,next);
  }
  batch(a,3,i=>kind[i]==='return'?f[i][3].resolve(BigInt(40+i)):kind[i]==='raise'?f[i][3].fail(Error('body '+i)):f[i][3].cancel(),1);
  batch(b,1,i=>f[i][1].resolve(1n),0);
  batch(c,0,i=>f[i][0].resolve(2n),null);
  const recovery=kind.indexOf('raise');
  for(let i=0;i<3;i++)if(i!==recovery){
   assert.equal(outcomes[i].length,1);
   if(kind[i]==='return')assert.deepEqual(outcomes[i],[{kind:'returned',value:BigInt(40+i)}]);
   else assert.equal(outcomes[i][0].failure_kind,'cancel');
   checkWait(i,-1);assert(loop.retireOwner(key(i),1));
  }
  checkWait(recovery,2);assert.equal(loop.stats.retainedOwners,1);
  assert.equal(loop.retireOwner(key(recovery),1),false);
  assert(f[recovery][2].resolve(BigInt(70+recovery)));advances++;drain();
  assert.equal(outcomes[recovery].length,1);assert.equal(outcomes[recovery][0].kind,'recovered');assert.equal(outcomes[recovery][0].value,BigInt(70+recovery));
  checkWait(recovery,-1);assert(loop.retireOwner(key(recovery),1));
  assert.equal(loop.stats.retainedOwners,0);assert.equal(loop.stats.suspended,0);assert.equal(loop.stats.owners,0);
  assert.equal(turns.length,0);assert.deepEqual(errors,[]);loop.close();assert.equal(loop.stats.closed,true);histories++;
 }
 assert.equal(histories,648);assert.equal(advances,6480);assert.equal(staged,3888);assert.equal(controls,1944);
 console.log('JS_COMPILED_READY_BACKPRESSURE_PASS histories=648 advances=6480 staged=3888 controls=1944');
});
