import test from 'node:test';
import assert from 'node:assert/strict';
import {create_execution_context} from '../src/unwind-context.mjs';

// Exercise the actual trusted host unwind API against a separate list oracle.
// No claim about compiler-generated code, physical stack allocation or parallel workers.
function cases(){
  const result=[];
  for(let depth=1;depth<=4;depth++){
    for(let encoded=0;encoded<3**depth;encoded++){
      const frames=Array.from({length:depth},(_,i)=>
        Array.from({length:Math.floor(encoded/3**i)%3},(_,j)=>i*10+j));
      result.push(frames);
    }
  }
  return result;
}
function context(frames, failAt=-1){
  const c=create_execution_context({tenant_id:'refinement',actor_id:1,generation:1});
  const trace=[], fault=new Error('cleanup failure');
  for(let i=0;i<frames.length;i++){
    c.push_frame(i);
    for(const id of frames[i])c.register_defer(()=>{
      trace.push(id);
      if(id===failAt)throw fault;
    });
  }
  return {c,trace,fault};
}
test('actual unwind runtime refines per-frame reverse acquisition on normal exits',()=>{
  let count=0;
  for(const frames of cases()){
    const {c,trace}=context(frames);
    const expected=[];
    for(let i=frames.length-1;i>=0;i--){
      const marker={i};
      const r=c.return_frame(marker);
      expected.push(...frames[i].slice().reverse());
      assert.equal(r.kind,'returned');
      assert.equal(r.value,marker);
      assert.deepEqual(trace,expected);
      assert.equal(c.depth,i);
      assert.equal(c.unwind_busy,false);
    }
    assert.equal(new Set(trace).size,trace.length);
    c.retire();
    count++;
  }
  assert.equal(count,120);
});
test('actual failure and cancellation exits drain all registered defers exactly once',()=>{
  let count=0;
  for(const frames of cases())for(const kind of ['throw','raise','panic','cancel','host-fatal']){
    const {c,trace}=context(frames);
    const original=new Error(kind);
    const r=c.dispatch_failure(kind,original);
    assert.deepEqual(trace,frames.flat().reverse());
    assert.equal(r.kind,'unhandled');
    assert.equal(r.failure_kind,kind);
    assert.equal(r.error,original);
    assert.equal(c.depth,0);
    assert.equal(c.unwind_busy,false);
    c.retire();
    count++;
  }
  assert.equal(count,600);
});
test('actual cleanup callback faults preserve full drain and original fault identity',()=>{
  let count=0;
  for(const frames of cases())for(const id of frames.at(-1)){
    const {c,trace,fault}=context(frames,id);
    const r=c.return_frame(42n);
    assert.deepEqual(trace,frames.flat().reverse());
    assert.equal(r.kind,'unhandled');
    assert.equal(r.failure_kind,'host-fatal');
    assert.equal(r.error,fault);
    assert.equal(c.depth,0);
    assert.equal(c.unwind_busy,false);
    c.retire();
    count++;
  }
  assert.equal(count,120);
});
