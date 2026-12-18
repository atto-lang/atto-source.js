import assert from 'node:assert/strict';
import test from 'node:test';
import {Worker} from 'node:worker_threads';
import {fixedTreeSumNode} from '../src/fixed-tree-f64-reduction.node.mjs';
import {fixedTreeSum} from '../src/fixed-tree-f64-reduction.mjs';

function reference(values, lo=0, hi=values.length) {
  const n=hi-lo;
  if(n===0)return 0;
  if(n===1)return values[lo];
  let cut=1;while(cut*2<n)cut*=2;
  return reference(values,lo,lo+cut)+reference(values,lo+cut,hi);
}

test('real Node workers preserve fixed ordered f64 tree', async () => {
  const inputs=[[],[-0],[-0,-0],[1e16,1,-1e16,1],[Number.MIN_VALUE,Number.MIN_VALUE,-Number.MIN_VALUE],
    [Infinity,-Infinity,1],Array.from({length:17},(_,i)=>(i%3-1)*1e16+i),
    Array.from({length:33},(_,i)=>i%5?0.1:-0.1)];
  let checks=0;
  for(const data of inputs)for(const workers of [1,2,4]){
    const input=Float64Array.from(data), before=new Uint8Array(input.buffer).slice();
    const actual=await fixedTreeSumNode(input,workers);
    assert.ok(Object.is(actual,reference(input)));
    assert.ok(Object.is(actual,fixedTreeSum(input,workers)));
    assert.deepEqual(new Uint8Array(input.buffer),before);checks++;
  }
  assert.equal(checks,24);
  for(const workers of [0,-1,1.5,33,NaN])await assert.rejects(fixedTreeSumNode(Float64Array.of(1),workers),RangeError);
  await assert.rejects(fixedTreeSumNode([1,2]),RangeError);
  console.log(`NODE_FIXED_TREE_PASS checks=${checks}`);
});

test('worker rejects invalid range without changing output', async () => {
  const input=new SharedArrayBuffer(32),output=new SharedArrayBuffer(16);
  const target=new Uint8Array(output);target.fill(0xa5);
  for(const [begin,end] of [[0,3],[-1,1],[1,0],[0,1.5]]){
    const child=new Worker(new URL('../src/fixed-tree-f64-worker.node.mjs',import.meta.url),{workerData:{input,output,begin,end}});
    await new Promise((resolve,reject)=>{
      let failure;
      child.once('error',err=>{failure=err;});
      child.once('exit',code=>{
        if(code!==0&&failure?.name==='RangeError')resolve();else reject(new Error('invalid worker range was not rejected'));
      });
    });
    assert.ok(target.every(v=>v===0xa5));
  }
});
