// Trusted host only; JS Atomics strengthen all admitted orders to SC.
import assert from 'node:assert/strict';
import { Worker,isMainThread,workerData,parentPort } from 'node:worker_threads';
import { CheckedAtomicI64Cell as Cell } from '../src/checked-atomic-i64-cell-v1.mjs';
const rounds=4096;
if(!isMainThread){
 const {buffers,publish,observe,producer}=workerData;
 const [data,ready,ack]=buffers.map(b=>new Cell(b));
 const deadline=performance.now()+15000;
 function wait(c,target){for(;;){const n=c.load(observe);assert(n<=target);if(n===target)return;if(performance.now()>deadline)throw Error('deadline');}}
 for(let i=1n;i<=BigInt(rounds);i++){
  if(producer){wait(ack,i-1n);data.store(-17n*i,0);ready.store(i,publish);}
  else{wait(ready,i);assert.equal(data.load(0),-17n*i);ack.store(i,publish);}
 }
 parentPort.postMessage('done');
}else{
 for(const [publish,observe,label] of [[2,1,'release_acquire'],[4,4,'seq_cst']]){
  const buffers=Array.from({length:3},()=>new SharedArrayBuffer(8));
  const ws=[true,false].map(producer=>new Worker(new URL(import.meta.url),{workerData:{buffers,publish,observe,producer}}));
  try{
   await Promise.all(ws.map(w=>new Promise((resolve,reject)=>{let done=false;w.on('message',m=>{done=m==='done'});w.once('error',reject);w.once('exit',c=>c===0&&done?resolve():reject(Error('worker exit '+c)));})));
   assert.equal(new Cell(buffers[2]).load(),BigInt(rounds));
   console.log('JS_PUBLICATION_PASS mode='+label+' rounds='+rounds);
  }finally{await Promise.all(ws.map(w=>w.terminate()));}
 }
}
