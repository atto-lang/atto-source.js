import {test} from 'node:test';
import assert from 'node:assert/strict';
import {ReversibleScalarTurnV1} from '../src/reversible-scalar-turn-v1.mjs';

test('debug branch preserves historical redo after a live overwrite',()=>{
  const live=new ReversibleScalarTurnV1(-3n,2,5);
  const first=live.apply(1n,0n,'commit',7n);
  assert.equal(live.apply(1n,0n,'commit',7n),first);
  assert.equal(live.apply(2n,0n,'commit',42n).status,'conflict');
  assert.equal(live.apply(2n,1n,'commit',9n).status,'ok');
  assert.equal(live.apply(3n,2n,'undo',2n).value,7n);
  assert.equal(live.apply(4n,3n,'commit',55n).value,55n);
  const branch=live.forkAt(3n);
  assert.deepEqual(branch.apply(1n,0n,'commit',7n),first);
  assert.equal(branch.apply(4n,3n,'redo',2n).value,9n);
  assert.equal(branch.apply(5n,4n,'undo',2n).value,7n);
  assert.equal(branch.apply(6n,5n,'redo',2n).status,'quota');
  assert.equal(live.value,55n);
  assert.equal(live.version,4n);
  assert.equal(live.apply(4n,3n,'redo',2n).status,'id_reuse');
  assert.equal(live.apply(5n,4n,'undo',4n).value,7n);
  for(const [i,value] of [-3n,7n,9n,7n,55n,7n].entries()){
    const view=live.forkAt(BigInt(i));
    assert.equal(view.value,value);
    assert.equal(view.version,BigInt(i));
  }
  for(const version of [-1n,6n,0,{},null]) assert.throws(()=>live.forkAt(version),RangeError);
});
