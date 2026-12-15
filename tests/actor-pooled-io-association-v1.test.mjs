import test from 'node:test';
import assert from 'node:assert/strict';
import {IoBufferPool} from '../src/actor-pooled-io-v1.mjs';
import {RetirementLedger} from '../src/actor-retirement-ledger-v1.mjs';

test('combined retirement requires the exact uniquely associated ledger',async()=>{
 for(let i=0;i<128;i++){
  const p=new IoBufferPool(2,8),a=new RetirementLedger(3,16),b=new RetirementLedger(2,16);
  const h=a.beginHandler(),bh=b.beginHandler();
  // Failed admission on an unrelated ledger must not establish association.
  assert.throws(()=>p.launch(b,h,()=>{}),/obligation/);
  const w=p.launch(a,h,buf=>{buf[0]=42;});
  a.close();b.close();b.finishHandler(bh);p.close();
  await w.ready;await w.settle(buf=>assert.equal(buf[0],42));
  assert.equal(p.releaseStorage(),true);
  assert.equal(p.tryRetireAfterStorageRelease(b),false);
  assert.equal(b.stats().retired,false);
  assert.equal(p.tryRetireAfterStorageRelease(a),false);
  a.finishHandler(h);
  assert.equal(p.tryRetireAfterStorageRelease(a),true);
  assert.equal(p.tryRetireAfterStorageRelease(a),true);
  assert.equal(b.stats().retired,false);
 }
});

test('mixed-ledger pools retain reuse but cannot claim exclusive retirement',async()=>{
 for(let i=0;i<128;i++){
  const p=new IoBufferPool(2,8),a=new RetirementLedger(2,8),b=new RetirementLedger(2,8);
  const h=a.beginHandler(),k=b.beginHandler();
  const first=p.launch(a,h,()=>{});await first.ready;await first.settle(()=>{});
  const second=p.launch(b,k,()=>{});await second.ready;await second.settle(()=>{});
  p.close();a.close();b.close();a.finishHandler(h);b.finishHandler(k);
  assert.equal(p.releaseStorage(),true);
  assert.equal(p.tryRetireAfterStorageRelease(a),false);
  assert.equal(p.tryRetireAfterStorageRelease(b),false);
  assert.equal(a.stats().retired,false);assert.equal(b.stats().retired,false);
  assert.equal(a.tryRetire(),true);assert.equal(b.tryRetire(),true);
 }
});

test('unused pool cannot authorize retirement of arbitrary ledger',()=>{
 const p=new IoBufferPool(1,8),l=new RetirementLedger(1,0);
 p.close();l.close();assert.equal(p.releaseStorage(),true);
 assert.equal(p.tryRetireAfterStorageRelease(l),false);
 assert.equal(l.stats().retired,false);
});
