import test from 'node:test';
import assert from 'node:assert/strict';
import {create_execution_context} from '../src/unwind-context.mjs';
import {createWorkerControlLoop} from '../src/worker-control-loop.mjs';

// Static functions shared across all registrations, with explicit logical
// capture records. This is a host API refinement, not physical allocation proof.
function cleanup(ctx, slot) { slot.trace.push(['defer',slot.id,ctx.owner.actor_id]); }
function recovery(ctx, slot, view, cursor) {
  slot.trace.push(['recover',slot.id,ctx.owner.actor_id,view.is_raise]);
  if(slot.selected)return ctx.recovered(slot.result);
  return cursor.next();
}
function body(ctx, slot) { slot.trace.push(['body',slot.id,ctx.owner.actor_id]); return slot.result; }
function setup(actor_id) {
  const turns=[],errors=[],done=[];
  const loop=createWorkerControlLoop({maxSuspended:2,maxReady:2,postTurn:f=>turns.push(f),onTurnError:e=>errors.push(e)});
  const c=create_execution_context({tenant_id:'capture-refinement',actor_id,generation:1});
  assert.equal(loop.attachOwner('a',1),true);
  const publish=r=>{done.push(r);};
  const pump=()=>{let ticks=0;while(turns.length){assert.ok(++ticks<=32);turns.shift()();}};
  const verify=()=>{
    assert.equal(done.length,1);
    assert.equal(c.depth,0);
    assert.equal(c.unwind_busy,false);
    assert.equal(loop.stats.retainedOwners,0);
    assert.equal(loop.stats.suspended,0);
    assert.equal(loop.stats.ready,0);
    assert.deepEqual(errors,[]);
  };
  return {c,loop,done,publish,pump,verify};
}
test('static capture-slot recovery follows independent ordered selection',()=>{
  let histories=0;
  for(const actor of [1,2])for(const n of [1,2,3,4])
  for(let chosen=-1;chosen<n;chosen++)for(const kind of ['throw','raise','return']){
    const {c,loop,done,publish,pump,verify}=setup(actor);
    const trace=[],error=new Error('original');
    const result=Object.freeze({actor,n,chosen});
    c.push_frame(1);
    for(let i=0;i<n;i++){
      c.register_scheduled_defer_slot(cleanup,{trace,id:i});
      c.register_scheduled_recover_slot(recovery,{trace,id:i,selected:i===chosen,result});
    }
    if(kind==='return')assert.equal(c.run_body_scheduled_slot(body,{trace,id:n,result},loop,'a',publish),true);
    else assert.equal(c.dispatch_failure_scheduled(kind,error,loop,'a',publish),true);
    pump();verify();
    const ids=Array.from({length:n},(_,i)=>n-1-i);
    const expected=ids.map(i=>['defer',i,actor]);
    if(kind==='return'){
      expected.unshift(['body',n,actor]);
      assert.equal(done[0].kind,'returned');
      assert.equal(done[0].value,result);
    }else{
      const selected=ids.filter(i=>chosen<0||i>=chosen);
      expected.push(...selected.map(i=>['recover',i,actor,kind==='raise']));
      assert.equal(done[0].kind,chosen<0?'unhandled':'recovered');
      assert.equal(done[0].error,error);
      if(chosen>=0)assert.equal(done[0].value,result);
      else assert.equal(done[0].failure_kind,kind);
    }
    assert.deepEqual(trace,expected);
    c.retire();assert.equal(loop.retireOwner('a',1),true);loop.close();
    histories++;
  }
  assert.equal(histories,84);
});
test('logical capture registration budget is reusable after complete frame drain',()=>{
  const {c,loop,done,publish,pump,verify}=setup(3);
  const trace=[];
  for(let round=0;round<2;round++){
    c.push_frame(round);
    for(let i=0;i<1023;i++)c.register_scheduled_defer_slot(cleanup,{trace,id:round*1024+i});
    c.register_scheduled_recover_slot(recovery,{trace,id:-1,selected:false});
    assert.throws(()=>c.register_scheduled_defer_slot(cleanup,{trace,id:-2}),/E_UNWIND_REGISTRATION_LIMIT/);
    assert.equal(c.return_frame_scheduled(round,loop,'a',publish),true);
    pump();verify();
    assert.equal(done[0].kind,'returned');
    assert.equal(done[0].value,round);
    const expected=Array.from({length:1023},(_,i)=>['defer',round*1024+1022-i,3]);
    assert.deepEqual(trace.splice(0),expected);
    done.length=0;
  }
  c.retire();assert.equal(loop.retireOwner('a',1),true);loop.close();
});
