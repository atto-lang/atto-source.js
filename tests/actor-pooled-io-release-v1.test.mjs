import test from 'node:test';
import assert from 'node:assert/strict';
import {IoBufferPool} from '../src/actor-pooled-io-v1.mjs';
import {RetirementLedger} from '../src/actor-retirement-ledger-v1.mjs';
test('storage release requires clean closed pool, combined gate requires settled ledger',async()=>{
 for(let i=0;i<256;i++){
  const p=new IoBufferPool(2,8),l=new RetirementLedger(3,16),h=l.beginHandler();
  let release;const gate=new Promise(r=>{release=r;});const work=p.launch(l,h,b=>{b[0]=42;});
  assert.equal(p.storageBytes(),16);assert.equal(p.releaseStorage(),false);assert.equal(p.tryRetireAfterStorageRelease(l),false);
  p.close();l.close();await work.ready;
  const done=work.settle(async(b,o)=>{assert.equal(b[0],42);assert.equal(o.kind,'ok');await gate;});
  assert.equal(p.releaseStorage(),false);assert.equal(p.tryRetireAfterStorageRelease(l),false);
  release();await done;assert.equal(p.releaseStorage(),true);assert.equal(p.releaseStorage(),true);
  assert.equal(p.storageBytes(),0);assert.equal(p.stats().available,2);assert.equal(p.drainStatus().drained,true);
  assert.equal(p.tryRetireAfterStorageRelease(l),false);assert.equal(l.stats().retired,false);
  l.finishHandler(h);assert.equal(p.tryRetireAfterStorageRelease(l),true);assert.equal(p.tryRetireAfterStorageRelease(l),true);
  assert.throws(()=>p.launch(l,h,()=>{}),/pool closed/);
 }
});
test('quarantine prevents storage release and combined retirement',async()=>{
 const p=new IoBufferPool(1,8),l=new RetirementLedger(2,8),h=l.beginHandler();
 const w=p.launch(l,h,b=>{structuredClone(b.buffer,{transfer:[b.buffer]});});p.close();l.close();l.finishHandler(h);
 await w.ready;await w.settle(()=>{});assert.equal(p.releaseStorage(),false);assert.equal(p.tryRetireAfterStorageRelease(l),false);assert.equal(l.stats().retired,false);
});
