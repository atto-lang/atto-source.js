import assert from 'node:assert/strict';
import test from 'node:test';
import {fixedTreeSum} from '../src/fixed-tree-f64-reduction.mjs';

// Recursive oracle uses a different decomposition: split at the largest
// power of two strictly below the length. Compare NaNs semantically, all
// other results including signed zero by Object.is.
function reference(values, lo=0, hi=values.length) {
  const n=hi-lo;
  if(n===0)return 0;
  if(n===1)return values[lo];
  let cut=1;while(cut*2<n)cut*=2;
  return reference(values,lo,lo+cut)+reference(values,lo+cut,hi);
}
test('fixed reduction tree is independent of partition width',()=>{
  const pool=[0,-0,1,-1,1e16,-1e16,Number.MIN_VALUE,-Number.MIN_VALUE,Number.MAX_VALUE,-Number.MAX_VALUE,Infinity,-Infinity,NaN,0.1,-0.1];
  let checks=0;
  for(let n=0;n<=129;n++)for(let seed=0;seed<12;seed++) {
    const input=Float64Array.from({length:n},(_,i)=>pool[(i*i+3*i+seed*7)%pool.length]);
    const before=input.slice(), expected=reference(input);
    for(const w of [1,2,3,4,7,8,16,32]) {
      assert.ok(Object.is(fixedTreeSum(input,w),expected));checks++;
    }
    assert.deepEqual(input,before);
  }
  assert.equal(checks,12480);
  assert.equal(fixedTreeSum(Float64Array.of(1e16,1,-1e16,1),4),0);
  assert.ok(Object.is(fixedTreeSum(Float64Array.of(-0,-0),7),-0));
  assert.ok(Object.is(fixedTreeSum(new Float64Array(0),1),0));
  for(const w of [0,-1,1.5,257,NaN])assert.throws(()=>fixedTreeSum(Float64Array.of(1),w),RangeError);
  assert.throws(()=>fixedTreeSum([1,2]),RangeError);
  console.log(`FIXED_TREE_JS_PASS checks=${checks}`);
});
