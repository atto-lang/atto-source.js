import test from 'node:test';
import assert from 'node:assert/strict';
import {IoBufferPool} from '../src/actor-pooled-io-v1.mjs';
import {RetirementLedger} from '../src/actor-retirement-ledger-v1.mjs';
const gate=()=>{let release;const promise=new Promise(r=>{release=r;});return {promise,release};};
test('close fences admission through pending worker and async callback',async()=>{
 for(let i=0;i<256;i++){
  const p=new IoBufferPool(2,8),l=new RetirementLedger(3,16),h=l.beginHandler(),worker=gate(),callback=gate();
  const w=p.launch(l,h,async b=>{await worker.promise;b[0]=42;});
  p.close();p.close();assert.deepEqual(p.drainStatus(),{capacity:2,available:1,leased:1,quarantined:0,closed:true,drained:false});
  assert.throws(()=>p.launch(l,h,()=>{}),/pool closed/);l.close();l.finishHandler(h);assert.equal(w.requestCancel(),true);assert.equal(l.tryRetire(),false);
  worker.release();await w.ready;assert.equal(p.drainStatus().drained,false);
  const done=w.settle(async (b,o)=>{assert.equal(b[0],42);assert.equal(o.kind,'ok');await callback.promise;});
  assert.equal(p.drainStatus().leased,1);assert.equal(l.tryRetire(),false);await assert.rejects(w.settle(()=>{}),/execution stage/);
  callback.release();await done;assert.deepEqual(p.drainStatus(),{capacity:2,available:2,leased:0,quarantined:0,closed:true,drained:true});assert.equal(l.tryRetire(),true);
 }
});
test('closed empty pool and quarantined pool distinguish clean drain',async()=>{
 const p=new IoBufferPool(1,8),l=new RetirementLedger(2,8),h=l.beginHandler();
 p.close();assert.equal(p.drainStatus().drained,true);assert.throws(()=>p.launch(l,h,()=>{}),/pool closed/);assert.equal(l.ioBudget().used,0);
 const q=new IoBufferPool(1,8),w=q.launch(l,h,b=>{structuredClone(b.buffer,{transfer:[b.buffer]});});q.close();await w.ready;await w.settle(()=>{});
 assert.deepEqual(q.drainStatus(),{capacity:1,available:0,leased:0,quarantined:1,closed:true,drained:false});assert.throws(()=>q.launch(l,h,()=>{}),/pool closed/);
 l.close();l.finishHandler(h);assert.equal(l.tryRetire(),true);
});
