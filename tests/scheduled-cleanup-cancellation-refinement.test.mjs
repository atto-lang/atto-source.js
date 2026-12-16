import test from 'node:test';
import assert from 'node:assert/strict';
import {create_execution_context} from '../src/unwind-context.mjs';
import {createWorkerControlLoop} from '../src/worker-control-loop.mjs';

// Trusted host integration, deterministic event-loop turns, not parallel workers
// or generated guest code. Cancellation seals the pending outcome but does not
// interrupt the active cleanup; that cleanup must settle before publication.
test('scheduled cleanup cancellation drains the lexical inventory before publication',()=>{
  let histories=0,cleanups=0;
  for(let depth=1;depth<=4;depth++)for(let width=0;width<=2;width++)
  for(const initial of ['return','raise'])for(const settlement of ['ok','error']){
    const turns=[], trace=[], expected=[], done=[], errors=[];
    const loop=createWorkerControlLoop({maxSuspended:4,maxReady:4,
      postTurn:fn=>turns.push(fn),onTurnError:e=>errors.push(e)});
    assert.equal(loop.attachOwner('actor',1),true);
    const c=create_execution_context({tenant_id:'refinement',actor_id:1,generation:1});
    const cancellation=new Error('cancel'),original=new Error('raise'),fault=new Error('cleanup');
    let wake,fail;
    function record(ctx,value){assert.equal(ctx,c);trace.push(value);}
    function park(ctx,value){
      assert.equal(ctx,c);trace.push(value);
      return ctx.suspend_step((ok,no)=>{wake=ok;fail=no;},()=>{trace.push('settled');});
    }
    for(let f=0;f<depth;f++){
      c.push_frame(f);
      for(let j=0;j<width;j++){const id=f*10+j;c.register_scheduled_defer_slot(record,id);expected.push(id);}
    }
    c.register_scheduled_defer_slot(park,'park');
    const publish=result=>{assert.deepEqual(trace,settlement==='ok'?['park','settled',...expected.slice().reverse()]:['park',...expected.slice().reverse()]);done.push(result);};
    assert.equal(initial==='return'?c.return_frame_scheduled(42n,loop,'actor',publish):c.dispatch_failure_scheduled('raise',original,loop,'actor',publish),true);
    assert.equal(turns.length,1);turns.shift()();
    assert.deepEqual(trace,['park']);assert.equal(done.length,0);
    assert.equal(c.unwind_busy,true);assert.equal(loop.stats.retainedOwners,1);
    assert.equal(c.request_cancel(cancellation),true);
    assert.equal(done.length,0);
    assert.equal(settlement==='ok'?wake(1):fail(fault),true);
    let budget=32;
    while(turns.length){assert.ok(budget-- > 0);turns.shift()();}
    assert.equal(done.length,1);assert.equal(done[0].kind,'unhandled');
    assert.equal(done[0].failure_kind,settlement==='ok'?'cancel':'host-fatal');
    assert.equal(done[0].error,settlement==='ok'?cancellation:fault);
    assert.deepEqual(errors,[]);assert.equal(c.depth,0);assert.equal(c.unwind_busy,false);
    assert.equal(loop.stats.retainedOwners,0);assert.equal(loop.stats.suspended,0);
    assert.equal(loop.stats.ready,0);
    c.retire();assert.equal(loop.retireOwner('actor',1),true);loop.close();
    histories++;cleanups+=expected.length+1;
  }
  assert.equal(histories,48);assert.equal(cleanups,168);
  console.log(JSON.stringify({claim:'ACTUAL_TRUSTED_HOST_SCHEDULED_CLEANUP',histories,cleanups}));
});
