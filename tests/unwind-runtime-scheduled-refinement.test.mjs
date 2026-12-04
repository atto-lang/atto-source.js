import test from 'node:test';
import assert from 'node:assert/strict';
import {create_execution_context} from '../src/unwind-context.mjs';
import {createWorkerControlLoop} from '../src/worker-control-loop.mjs';

// Actual host reference runtime, deterministic queued turns, not parallel workers.
test('scheduled cleanup refines a sequential drain oracle across two suspension steps',()=>{
  let histories=0, settlements=0, cancellations=0;
  for(const depth of [1,2,3])for(const count of [0,1,2])
  for(const cancelAt of [-1,0,1])for(const completion of ['ok','handled-error'])
  for(const entry of ['return','raise']){
    const turns=[],errors=[],trace=[],done=[],arms=[];
    const loop=createWorkerControlLoop({maxSuspended:2,maxReady:2,postTurn:f=>turns.push(f),onTurnError:e=>errors.push(e)});
    const c=create_execution_context({tenant_id:'refinement',actor_id:1,generation:1});
    const original=new Error('original'),cancel=new Error('cancelled'),handled=new Error('handled');
    assert.equal(loop.attachOwner('a',1),true);
    const frames=Array.from({length:depth},(_,i)=>Array.from({length:count},(_,j)=>i*10+j));
    for(let i=0;i<depth;i++){
      c.push_frame(i);
      for(const id of frames[i])c.register_defer(()=>{trace.push(id);});
    }
    const wait=(i)=>c.suspend_step((ok,no)=>{arms.push({ok,no});},
      value=>{assert.equal(value,i);trace.push('resume:'+i);if(i===0)return wait(1);},
      error=>{assert.equal(error,handled);trace.push('resume:'+i);if(i===0)return wait(1);});
    c.register_scheduled_defer(()=>{trace.push('start');return wait(0);});
    const publish=r=>{done.push(r);assert.equal(loop.retireOwner('a',1),false);};
    assert.equal(entry==='return'?c.return_frame_scheduled(42n,loop,'a',publish):
      c.dispatch_failure_scheduled('raise',original,loop,'a',publish),true);
    let ticks=0;
    const pump=()=>{while(turns.length){assert.ok(++ticks<=24);turns.shift()();}};
    pump();
    assert.equal(arms.length,1);
    for(let i=0;i<2;i++){
      assert.equal(done.length,0);
      assert.equal(loop.stats.retainedOwners,1);
      assert.equal(loop.stats.suspended,1);
      if(cancelAt===i){
        assert.equal(c.request_cancel(cancel),true);
        assert.equal(c.request_cancel(new Error('duplicate')),false);
        cancellations++;
      }
      assert.equal(completion==='ok'?arms[i].ok(i):arms[i].no(handled),true);
      settlements++;
      pump();
    }
    const terminal=entry==='raise'||cancelAt>=0;
    const expected=['start','resume:0','resume:1',...(terminal?frames.flat().reverse():frames.at(-1).slice().reverse())];
    assert.deepEqual(trace,expected);
    assert.equal(done.length,1);
    if(terminal){
      assert.equal(done[0].kind,'unhandled');
      assert.equal(done[0].failure_kind,cancelAt>=0?'cancel':'raise');
      assert.equal(done[0].error,cancelAt>=0?cancel:original);
      assert.equal(c.depth,0);
    }else{
      assert.equal(done[0].kind,'returned');
      assert.equal(done[0].value,42n);
      assert.equal(c.depth,depth-1);
    }
    assert.equal(c.unwind_busy,false);
    assert.equal(loop.stats.retainedOwners,0);
    assert.equal(loop.stats.suspended,0);
    assert.equal(loop.stats.ready,0);
    assert.equal(errors.length,0);
    while(c.depth)c.return_frame(0n);
    c.retire();
    assert.equal(loop.retireOwner('a',1),true);
    loop.close();
    histories++;
  }
  assert.equal(histories,108);
  assert.equal(settlements,216);
  assert.equal(cancellations,72);
});
