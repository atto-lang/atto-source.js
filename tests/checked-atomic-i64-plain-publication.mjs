// Host-only bounded publication witness; admitted JS orders are strengthened to SC.
import assert from 'node:assert/strict';
import {Worker,isMainThread,workerData} from 'node:worker_threads';
import {CheckedAtomicI64Cell} from '../src/checked-atomic-i64-cell-v1.mjs';
const ROUNDS=10000n, MASK=0x9e3779b97f4a7c15n;
function payload(i){return BigInt.asUintN(64,i*MASK);}
function awaitValue(cell,target,order){
  const deadline=performance.now()+10000;
  for(;;){
    const v=cell.load(order);
    if(v===target)return;
    if(v>target||performance.now()>=deadline)throw Error('publication timeout or sequence overshoot');
  }
}
if(!isMainThread){
  const {data,ready,ack,publish,observe,producer}=workerData;
  const p=new CheckedAtomicI64Cell(ready),a=new CheckedAtomicI64Cell(ack);
  // Two plain shared typed-array words, not Atomics operations on the payload.
  const words=new BigUint64Array(data);
  for(let i=1n;i<=ROUNDS;i++){
    const v=payload(i), complement=BigInt.asUintN(64,~v);
    if(producer){
      awaitValue(a,i-1n,observe);
      words[0]=v;words[1]=complement;
      p.store(i,publish);
    }else{
      awaitValue(p,i,observe);
      assert.equal(words[0],v,'stale payload');assert.equal(words[1],complement,'inconsistent payload');
      a.store(i,publish);
    }
  }
}else{
  async function run(publish,observe){
    const data=new SharedArrayBuffer(16),ready=new SharedArrayBuffer(8),ack=new SharedArrayBuffer(8);
    const workers=[];
    let timer;
    try{
      const completions=[true,false].map(producer=>{
        const w=new Worker(new URL(import.meta.url),{workerData:{data,ready,ack,publish,observe,producer}});workers.push(w);
        return new Promise((resolve,reject)=>{w.once('error',reject);w.once('exit',code=>code===0?resolve():reject(Error('worker exit '+code)));});
      });
      await Promise.race([Promise.all(completions),new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error('worker deadline')),30000);})]);
      assert.equal(new CheckedAtomicI64Cell(ready).load(),ROUNDS);
      assert.equal(new CheckedAtomicI64Cell(ack).load(),ROUNDS);
      console.log('PASS store='+publish+' load='+observe+' rounds='+ROUNDS);
    }finally{clearTimeout(timer);await Promise.all(workers.map(w=>w.terminate()));}
  }
  await run(2,1);await run(4,4);
}
