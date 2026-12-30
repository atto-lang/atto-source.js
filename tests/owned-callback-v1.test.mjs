import test from 'node:test';
import assert from 'node:assert/strict';
import {ownedCallback} from '../src/owned-callback-v1.mjs';

test('argument failure preserves the owner and successful admission consumes all aliases',()=>{
  const value={n:40},events=[];
  const h=ownedCallback(value,(v,x)=>{events.push('body');return v.n+x;},
    v=>{assert.equal(v,value);events.push('drop');});
  const alias=h;
  assert.throws(()=>h.invoke(()=>{throw Error('operand');}),/operand/);
  assert.deepEqual(events,[]);
  assert.equal(alias.invoke(()=>2),42);
  assert.throws(()=>h.invoke(()=>events.push('unexpected')),/E_CAPTURE_UNAVAILABLE/);
  alias.drop();
  assert.deepEqual(events,['body','drop']);
});
test('body, operand and destructor cannot reenter or release an active capture',()=>{
  let calls=0;
  function probe(){
    calls++;
    assert.throws(()=>h.invoke(()=>1),/E_CAPTURE_UNAVAILABLE/);
    if(calls<3)assert.throws(h.drop,/E_CAPTURE_UNAVAILABLE/);
    else h.drop();
  }
  const h=ownedCallback({},probe,probe);
  h.invoke(probe);
  assert.equal(calls,3);
});
test('drop, body failure and cleanup failure release once and retain both causes',()=>{
  for(const mode of ['drop','return','throw'])for(const fails of [false,true]){
    let count=0;
    const primary=Error('body'),secondary=Error('release');
    const h=ownedCallback({},()=>{if(mode==='throw')throw primary;},
      ()=>{count++;if(fails)throw secondary;});
    const run=()=>mode==='drop'?h.drop():h.invoke(()=>1);
    if(mode==='throw'&&fails)assert.throws(run,e=>{
      assert.ok(e instanceof AggregateError);
      assert.deepEqual(e.errors,[primary,secondary]);return true;
    });
    else if(fails||mode==='throw')assert.throws(run,e=>e===(fails?secondary:primary));
    else run();
    h.drop();
    assert.equal(count,1);
    assert.throws(()=>h.invoke(()=>1),/E_CAPTURE_UNAVAILABLE/);
  }
});
