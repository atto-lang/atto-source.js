import test from 'node:test';
import assert from 'node:assert/strict';
import {compileScheduledUnwindV1} from '../src/scheduled-unwind-compiler.mjs';
import * as runtime from '../src/scheduled-unwind-runtime.mjs';
import {createWorkerControlLoop} from '../src/worker-control-loop.mjs';
import {SelectableI64Future} from '../src/selectable-i64-future.mjs';
const source='pub suspends fnc run(rebind Future<int> d0, rebind Future<int> d1, rebind Future<int> fallback, rebind Future<int> body): int { defer await d0; defer await d1; recover |err, cursor| -> { return await fallback; }; return await body; }';
function* interleave(left,prefix=[]){
  if(left.every(n=>n===0)){yield prefix;return;}
  for(let i=0;i<left.length;i++)if(left[i]){const next=left.slice();next[i]--;yield* interleave(next,[...prefix,i]);}
}
function actor(guest,i,cause,loop,turns,errors,epoch){
  const outcomes=[];
  const key='owner'+i;assert.equal(loop.attachOwner(key,epoch),true);
  const f=Array.from({length:4},()=>new SelectableI64Future());
  assert.equal(guest.start(runtime,loop,key,{tenant_id:'t',actor_id:i+1,generation:epoch},f,v=>outcomes.push(v)),true);
  function step(){assert.ok(turns.length);turns.shift()();assert.deepEqual(errors,[]);}
  function wait(index){assert.deepEqual(f.map(x=>x.pendingWaiters),f.map((_,j)=>Number(j===index)));assert.deepEqual(outcomes,[]);assert.equal(loop.retireOwner(key,epoch),false);}
  let stage=0;
  return {
    started(){wait(3);},
    advance(){
      if(stage===0){if(cause==='return')f[3].resolve(BigInt(40+i));else if(cause==='raise')f[3].fail(Error('body '+i));else f[3].cancel();step();wait(1);}
      else if(stage===1){f[1].resolve(1n);step();wait(0);}
      else if(stage===2){f[0].resolve(2n);step();if(cause==='raise')wait(2);else finish();}
      else if(stage===3){assert.equal(cause,'raise');f[2].resolve(BigInt(70+i));step();finish();}
      else assert.fail('extra step');
      stage++;
    },
    view(){return [stage,f.map(x=>x.pendingWaiters),outcomes.slice()];}
  };
  function finish(){
    assert.equal(outcomes.length,1);assert.deepEqual(f.map(x=>x.pendingWaiters),[0,0,0,0]);
    if(cause==='return')assert.deepEqual(outcomes,[{kind:'returned',value:BigInt(40+i)}]);
    else if(cause==='raise'){assert.equal(outcomes[0].kind,'recovered');assert.equal(outcomes[0].value,BigInt(70+i));}
    else assert.equal(outcomes[0].failure_kind,'cancel');
    assert.equal(loop.retireOwner(key,epoch),true);
  }
}
test('actual emitted cleanup across three invocations sharing one scheduler across two generations',async()=>{
  const code=compileScheduledUnwindV1(source);
  const guest=await import('data:text/javascript,'+encodeURIComponent(code));
  let histories=0,operations=0;
  const causes=['return','raise','cancel'];
  // Each profile has exactly one of each terminal path: 10!/(3!4!3!) schedules.
  for(let rotation=0;rotation<3;rotation++){
    const profile=[0,1,2].map(i=>causes[(i+rotation)%3]);
    for(const schedule of interleave(profile.map(c=>c==='raise'?4:3))){
      const turns=[],errors=[],loop=createWorkerControlLoop({maxOwners:3,maxReady:3,maxSuspended:3,postTurn:f=>turns.push(f),onTurnError:e=>errors.push(e)});
      for(const epoch of [1,2]){
        const a=profile.map((cause,i)=>actor(guest,i,cause,loop,turns,errors,epoch));
        while(turns.length)turns.shift()();
        assert.deepEqual(errors,[]);for(const item of a)item.started();
        assert.equal(loop.stats.retainedOwners,3);assert.equal(loop.stats.suspended,3);
        if(epoch===2)for(let i=0;i<3;i++){assert.equal(loop.admitData('owner'+i,1,()=>assert.fail('stale turn')),false);assert.equal(loop.retireOwner('owner'+i,1),false);}
        for(const i of schedule){const peer=a.map((v,j)=>j===i?null:v.view());a[i].advance();for(let j=0;j<3;j++)if(j!==i)assert.deepEqual(a[j].view(),peer[j]);operations++;}
        assert.equal(loop.stats.retainedOwners,0);assert.equal(loop.stats.owners,0);assert.equal(loop.stats.suspended,0);
        assert.equal(turns.length,0);assert.deepEqual(errors,[]);
      }
      loop.close();assert.equal(loop.stats.closed,true);histories++;
    }
  }
  assert.equal(histories,12600);assert.equal(operations,252000);
  console.log('JS_SHARED_LOOP_CLEANUP_PASS histories=12600 operations=252000');
});
