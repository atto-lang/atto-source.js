import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,writeFile,open,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {launchTrackedIo} from '../src/actor-io-execution-v1.mjs';
import {RetirementMailbox} from '../src/actor-retirement-mailbox-v1.mjs';
import {RetirementLedger} from '../src/actor-retirement-ledger-v1.mjs';
import {encode} from '../src/actor-adt-data-wire-v1.mjs';

test('tracked worker reads a real file and cancellation intent cannot discharge its credit',async()=>{
 const dir=await mkdtemp(join(tmpdir(),'atto-io-'));let file;
 try{
  const path=join(dir,'data');await writeFile(path,Uint8Array.from({length:128},(_,i)=>i));file=await open(path,'r');
  for(let i=0;i<128;i++){
   const m=new RetirementMailbox(1,15,2);m.commit(m.reserve(encode({kind:'ok',value:0n})));const h=m.dispatch().handler;
   let release;const gate=new Promise(resolve=>{release=resolve;});let entered=false;
   const work=launchTrackedIo(m,h,8,async buffer=>{entered=true;await gate;const result=await file.read(buffer,0,1,i);return result.bytesRead;});
   assert.equal(entered,false);await Promise.resolve();assert.equal(entered,true);
   m.close();m.finishHandler(h);assert.equal(work.requestCancel(),true);assert.equal(work.requestCancel(),false);
   assert.equal(m.stats().obligations.io,1);assert.equal(m.tryRetire(),false);release();
   const done=await work.completion;assert.deepEqual(done.outcome,{kind:'ok',value:1});assert.equal(done.buffer[0],i);
   assert.equal(m.stats().obligations.callbacks,1);assert.equal(m.tryRetire(),false);assert.throws(work.requestCancel,/obligation/);
   m.startCallback(done.ticket);assert.equal(m.tryRetire(),false);m.finishHandler(done.ticket);assert.equal(m.tryRetire(),true);
  }
  await file.close();file=undefined;
 }finally{if(file)await file.close();await rm(dir,{recursive:true,force:true});}
});

test('worker rejection and synchronous error preserve callback obligation',async()=>{
 for(let i=0;i<128;i++){
  const l=new RetirementLedger(2),h=l.beginHandler(),error=new Error('worker error');
  const before=l.stats();assert.throws(()=>launchTrackedIo(l,h,-1,()=>{}),/I\/O arguments/);assert.throws(()=>launchTrackedIo(l,h,1,null),/I\/O arguments/);assert.deepEqual(l.stats(),before);
  const work=launchTrackedIo(l,h,3,i%2?async()=>{throw error;}:()=>{throw error;});
  l.close();l.finishHandler(h);assert.equal(l.tryRetire(),false);
  const done=await work.completion;assert.equal(done.outcome.kind,'error');assert.equal(done.outcome.error,error);assert.equal(l.tryRetire(),false);
  l.startCallback(done.ticket);l.finishHandler(done.ticket);assert.equal(l.tryRetire(),true);
 }
});
