import test from 'node:test';
import assert from 'node:assert/strict';
import {create_execution_context} from '../src/unwind-context.mjs';
import {createWorkerControlLoop} from '../src/worker-control-loop.mjs';

// Projection of actual trusted host callbacks onto the shared ranking model.
// The test controls reactor settlement; it does not prove eventual settlement
// or fairness, physical stack allocation, or parallel guest execution.
test('scheduled cleanup progresses through admission, settlement and publication rank',()=>{
  let histories=0,callbacks=0,transitions=0;
  for(let depth=1;depth<=4;depth++)for(let width=0;width<=3;width++)
  for(const initial of ['raise','panic','cancel']){
    const turns=[], errors=[], trace=[], expected=[], events=[];
    const loop=createWorkerControlLoop({maxSuspended:2,maxReady:2,
      postTurn:fn=>turns.push(fn),onTurnError:e=>errors.push(e)});
    assert.equal(loop.attachOwner('actor',1),true);
    const ctx=create_execution_context({tenant_id:'rank-refinement',actor_id:1,generation:1});
    const original=new Error(initial);
    let remaining=depth*width,active=false,published=false;
    let rank=2*remaining+1, settle=null;
    function transition(kind){
      const prior=rank;
      if(kind==='admit'){assert.equal(active,false);assert.ok(remaining>0);active=true;}
      else if(kind==='settle'){assert.equal(active,true);active=false;remaining--;}
      else {assert.equal(kind,'publish');assert.equal(active,false);assert.equal(remaining,0);assert.equal(published,false);published=true;}
      rank=published?0:2*remaining+(active?0:1);
      assert.equal(rank,prior-1);
      assert.ok(rank>=0);
      events.push(kind);
    }
    function callback(c,id){
      assert.equal(c,ctx);trace.push(id);
      return c.suspend_step(ok=>{
        assert.equal(settle,null);
        assert.equal(loop.stats.retainedOwners,1);
        assert.equal(loop.stats.suspended,1);
        transition('admit');settle=ok;
      },value=>{
        assert.equal(value,id);
        transition('settle');
      });
    }
    for(let frame=0;frame<depth;frame++){
      ctx.push_frame(frame);
      for(let i=0;i<width;i++){
        const id=frame*10+i;
        expected.push(id);ctx.register_scheduled_defer_slot(callback,id);
      }
    }
    let publication;
    assert.equal(ctx.dispatch_failure_scheduled(initial,original,loop,'actor',result=>{
      transition('publish');publication=result;
    }),true);
    let budget=128, next=expected.length-1;
    while(turns.length||settle){
      assert.ok(budget-- > 0);
      if(turns.length)turns.shift()();
      else {
        assert.equal(active,true);
        assert.equal(publication,undefined);
        const completion=settle;settle=null;
        assert.equal(completion(expected[next--]),true);
      }
    }
    assert.equal(next,-1);
    assert.equal(rank,0);assert.equal(published,true);
    assert.deepEqual(trace,expected.slice().reverse());
    assert.deepEqual(events,[...expected.flatMap(()=>['admit','settle']),'publish']);
    assert.equal(publication.kind,'unhandled');
    assert.equal(publication.failure_kind,initial);
    assert.equal(publication.error,original);
    assert.equal(ctx.depth,0);assert.equal(ctx.unwind_busy,false);
    assert.equal(loop.stats.retainedOwners,0);assert.equal(loop.stats.suspended,0);
    assert.equal(loop.stats.ready,0);assert.deepEqual(errors,[]);
    ctx.retire();assert.equal(loop.retireOwner('actor',1),true);loop.close();
    histories++;callbacks+=expected.length;transitions+=events.length;
  }
  assert.equal(histories,48);assert.equal(callbacks,180);assert.equal(transitions,408);
  console.log(JSON.stringify({claim:'ACTUAL_HOST_CLEANUP_RANK_REFINEMENT',histories,callbacks,transitions}));
});
