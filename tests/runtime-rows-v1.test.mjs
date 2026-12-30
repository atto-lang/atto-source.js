import test from 'node:test';
import assert from 'node:assert/strict';
import {RuntimeRowsV1} from '../src/runtime-rows-v1.mjs';

test('initialized row admission is bounded independently of operation count',()=>{
  const capacity=65536;
  const rows=new RuntimeRowsV1(capacity,0);
  assert.equal(rows.length,0);
  assert.throws(()=>rows.checkRow(0),RangeError);
  for(let i=0;i<capacity;i++){
    assert.equal(rows.append(),i);
    assert.equal(rows.length,i+1);
    rows.checkRow(i);
    assert.throws(()=>rows.checkRow(i+1),RangeError);
  }
  for(let i=0;i<1048576;i++)rows.checkRow(i%capacity);
  assert.throws(()=>rows.append(),RangeError);
  assert.equal(rows.length,capacity);
  for(const i of [-1,capacity,NaN,Infinity,1.5,'0',0n])
    assert.throws(()=>rows.checkRow(i),RangeError);
});

test('fixed row compatibility and safe-number boundary',()=>{
  const fixed=new RuntimeRowsV1(5);
  assert.equal(fixed.length,5);
  fixed.checkRow(4);
  assert.throws(()=>fixed.append(),RangeError);
  const max=Number.MAX_SAFE_INTEGER;
  const last=new RuntimeRowsV1(max,max-1);
  assert.equal(last.append(),max-1);
  assert.equal(last.length,max);
  assert.throws(()=>last.append(),RangeError);
  for(const args of [[0],[NaN],[-1],[max+1],[5,-1],[5,6],[5,1.5]])
    assert.throws(()=>new RuntimeRowsV1(...args),RangeError);
  assert.equal(Object.isFrozen(RuntimeRowsV1.prototype),true);
});
