import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,writeFile,open,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {IoBufferPool} from '../src/actor-pooled-io-v1.mjs';
import {RetirementLedger} from '../src/actor-retirement-ledger-v1.mjs';
const gate=()=>{let release;const promise=new Promise(r=>{release=r;});return {promise,release};};

test('reuses fixed payloads, clears every byte and holds charge through async callback',async()=>{
 const p=new IoBufferPool(1,16),l=new RetirementLedger(2,16),h=l.beginHandler();let prior;
 for(let i=0;i<8192;i++){
  const w=p.launch(l,h,b=>{if(prior){assert.notEqual(b,prior);assert.equal(b.buffer,prior.buffer);}prior=b;assert(b.every(x=>x===0));b.fill(42);});
  assert.equal(p.stats().available,0);assert.equal(l.ioBudget().used,16);await w.ready;
  assert.equal(p.stats().available,0);await w.settle((b,o)=>{assert.equal(o.kind,'ok');assert(b.every(x=>x===42));});
  assert.equal(p.stats().available,1);assert.equal(l.ioBudget().used,0);
 }
 l.close();l.finishHandler(h);assert.equal(l.tryRetire(),true);
});

test('real file reads, cancellation and competing callback settlement',async()=>{
 const dir=await mkdtemp(join(tmpdir(),'atto-pool-'));let file;
 try{
  const path=join(dir,'data');await writeFile(path,Uint8Array.from({length:128},(_,i)=>i));file=await open(path,'r');
  const p=new IoBufferPool(1,8),other=new RetirementLedger(2,8),oh=other.beginHandler();
  for(let i=0;i<128;i++){
   const l=new RetirementLedger(2,8),h=l.beginHandler(),worker=gate(),callback=gate();
   const w=p.launch(l,h,async b=>{await worker.promise;return (await file.read(b,0,1,i)).bytesRead;});
   l.close();l.finishHandler(h);assert.equal(w.requestCancel(),true);assert.equal(w.requestCancel(),false);
   assert.throws(()=>p.launch(other,oh,()=>{}),/pool full/);await assert.rejects(w.settle(()=>{}),/execution stage/);assert.equal(l.tryRetire(),false);
   worker.release();await w.ready;assert.equal(p.stats().available,0);
   const settled=w.settle(async (b,o)=>{assert.equal(b[0],i);assert.deepEqual(o,{kind:'ok',value:1});await callback.promise;});
   await assert.rejects(w.settle(()=>{}),/execution stage/);assert.equal(l.tryRetire(),false);assert.equal(p.stats().available,0);
   callback.release();await settled;assert.equal(p.stats().available,1);assert.equal(l.tryRetire(),true);
  }
 }finally{if(file)await file.close();await rm(dir,{recursive:true,force:true});}
});

test('admission rollback, worker/callback error and detached slot quarantine',async()=>{
 const p=new IoBufferPool(1,8),small=new RetirementLedger(2,7),sh=small.beginHandler();
 assert.throws(()=>p.launch(small,sh,()=>{}),/byte full/);assert.equal(p.stats().available,1);
 const l=new RetirementLedger(2,8),h=l.beginHandler(),failure=new Error('worker');
 const w=p.launch(l,h,()=>{throw failure;});l.close();l.finishHandler(h);await w.ready;
 await assert.rejects(w.settle((b,o)=>{assert.equal(o.error,failure);throw new Error('callback');}),/callback/);assert.equal(l.tryRetire(),true);assert.equal(p.stats().available,1);
 const next=new RetirementLedger(2,8),nh=next.beginHandler();const d=p.launch(next,nh,b=>{structuredClone(b.buffer,{transfer:[b.buffer]});});
 await d.ready;await d.settle(()=>{});assert.deepEqual(p.stats(),{capacity:1,extent:8,available:0,quarantined:1});assert.throws(()=>p.launch(next,nh,()=>{}),/pool full/);
 next.close();next.finishHandler(nh);assert.equal(next.tryRetire(),true);
});

test('lease view shadowing cannot suppress scrub, leak metadata or counterfeit detached storage',async()=>{
 const pool=new IoBufferPool(1,8),ledger=new RetirementLedger(2,8),h=ledger.beginHandler();
 for(let i=0;i<64;i++){
   const a=pool.launch(ledger,h,b=>{
     assert.deepEqual([...b],Array(8).fill(0));
     assert.equal(Object.hasOwn(b,'secret'),false);
     b.fill(0xA5);b.secret='prior lease';
     Object.defineProperty(b,'fill',{value:()=>b});
     Object.defineProperty(b,'byteLength',{value:8});
   });
   await a.ready;await a.settle((b,o)=>{assert.equal(o.kind,'ok');assert.equal(b[0],0xA5);assert.equal(b.secret,'prior lease');});
   assert.equal(pool.stats().available,1);
   const b=pool.launch(ledger,h,v=>{
     assert.deepEqual([...v],Array(8).fill(0));
     assert.equal(Object.hasOwn(v,'secret'),false);
     assert.equal(Object.hasOwn(v,'fill'),false);
     assert.equal(Object.hasOwn(v,'byteLength'),false);
   });
   await b.ready;await b.settle((_,o)=>assert.equal(o.kind,'ok'));
 }
 const d=pool.launch(ledger,h,b=>{
   Object.defineProperty(b,'byteLength',{value:8});
   Object.defineProperty(b,'fill',{value:()=>b});
   structuredClone(b.buffer,{transfer:[b.buffer]});
 });
 await d.ready;await d.settle((_,o)=>assert.equal(o.kind,'ok'));
 assert.deepEqual(pool.stats(),{capacity:1,extent:8,available:0,quarantined:1});
 assert.throws(()=>pool.launch(ledger,h,()=>{}),/pool full/);
 pool.close();ledger.finishHandler(h);ledger.close();
 assert.equal(pool.tryRetireAfterStorageRelease(ledger),false);
 console.log('POOL_PRIVATE_SCRUB_PASS reuse=64 detached=1');
});
