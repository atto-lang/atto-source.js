import test from 'node:test';
import assert from 'node:assert/strict';
import {RetirementLedger} from '../src/actor-retirement-ledger-v1.mjs';
import {RetirementMailbox} from '../src/actor-retirement-mailbox-v1.mjs';
import {launchTrackedIo} from '../src/actor-io-execution-v1.mjs';
import {encode} from '../src/actor-adt-data-wire-v1.mjs';

test('budget remains charged through cancellation, completion and callback',async()=>{
 for(let i=0;i<256;i++){
  const m=new RetirementMailbox(1,15,4,8);m.commit(m.reserve(encode({kind:'ok',value:0n})));const h=m.dispatch().handler;
  let release;const gate=new Promise(r=>{release=r;});const work=launchTrackedIo(m,h,8,async b=>{await gate;b[0]=42;});
  const full={capacity:8,used:8,free:0};assert.deepEqual(m.ioBudget(),full);
  assert.throws(()=>launchTrackedIo(m,h,Number.MAX_SAFE_INTEGER,()=>{}),/byte full/);
  assert.deepEqual(m.ioBudget(),full);assert.equal(work.requestCancel(),true);assert.equal(work.requestCancel(),false);
  m.close();m.finishHandler(h);assert.equal(m.tryRetire(),false);release();const done=await work.completion;
  assert.equal(done.buffer[0],42);assert.deepEqual(m.ioBudget(),full);m.startCallback(done.ticket);
  assert.throws(()=>m.launchIo(done.ticket,1),/byte full/);assert.deepEqual(m.ioBudget(),full);
  const child=m.launchIo(done.ticket,0);m.finishHandler(done.ticket);assert.deepEqual(m.ioBudget(),{capacity:8,used:0,free:8});
  assert.throws(()=>m.finishHandler(done.ticket),/obligation/);m.completeIo(child);m.startCallback(child);m.finishHandler(child);assert.equal(m.tryRetire(),true);
 }
});

test('mixed extents, zero budget, safe integer boundary and failed admission',()=>{
 for(const cap of [0,1,7,265,Number.MAX_SAFE_INTEGER]){
  const l=new RetirementLedger(4,cap);const h=l.beginHandler(),a=l.launchIo(h,Math.floor(cap/2)),b=l.launchIo(h,cap-Math.floor(cap/2));
  const full={capacity:cap,used:cap,free:0};assert.deepEqual(l.ioBudget(),full);
  assert.throws(()=>l.launchIo(h,1),/byte full/);assert.throws(()=>l.launchIo(h,-1),/byte bounds/);assert.throws(()=>l.launchIo(h,Number.MAX_SAFE_INTEGER+1),/byte bounds/);
  assert.deepEqual(l.ioBudget(),full);l.completeIo(b);l.startCallback(b);l.finishHandler(b);
  assert.deepEqual(l.ioBudget(),{capacity:cap,used:Math.floor(cap/2),free:cap-Math.floor(cap/2)});
  assert.throws(()=>l.finishHandler(b),/obligation/);l.close();l.finishHandler(h);l.completeIo(a);l.startCallback(a);l.finishHandler(a);assert.equal(l.tryRetire(),true);assert.equal(l.ioBudget().used,0);
 }
 assert.throws(()=>new RetirementLedger(2,-1),/byte bounds/);
});
