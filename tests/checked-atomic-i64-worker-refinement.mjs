// Test the actual trusted-host cell using independent Node workers.
// No guest lowering, weak-memory equivalence, or wait-free guarantee.
import assert from 'node:assert/strict';
import {Worker, isMainThread, parentPort, workerData} from 'node:worker_threads';
import {CheckedAtomicI64Cell} from '../src/checked-atomic-i64-cell-v1.mjs';
const MIN=-(1n<<63n),MAX=(1n<<63n)-1n;
const N=4, STEPS=128, ROUNDS=8;
if(!isMainThread){
  const {buffer,gate,subtract,steps}=workerData;
  const cell=new CheckedAtomicI64Cell(buffer), start=new Int32Array(gate);
  Atomics.add(start,0,1);Atomics.notify(start,0);
  while(Atomics.load(start,1)===0)Atomics.wait(start,1,0);
  const values=[];let rejected=0;
  for(let i=0;i<steps;i++){
    try{values.push(subtract?cell.fetch_sub(1n):cell.fetch_add(1n));}
    catch(e){if(!(e instanceof RangeError))throw e;rejected++;}
  }
  parentPort.postMessage({values,rejected});
}else{
  async function race(initial,subtract,steps,expected){
    const buffer=new SharedArrayBuffer(8),gate=new SharedArrayBuffer(8);
    const cell=new CheckedAtomicI64Cell(buffer),start=new Int32Array(gate);
    cell.store(initial);
    const workers=[],results=[];
    try{
      for(let i=0;i<N;i++){
        const w=new Worker(new URL(import.meta.url),{workerData:{buffer,gate,subtract,steps}});
        workers.push(w);
        results.push(new Promise((resolve,reject)=>{
          let value;
          w.once('message',x=>{value=x;});w.once('error',reject);
          w.once('exit',code=>code===0&&value?resolve(value):reject(Error('worker exit '+code)));
        }));
      }
      const done=Promise.all(results);done.catch(()=>{});
      const deadline=Date.now()+10000;
      while(Atomics.load(start,0)<N){
        if(Date.now()>deadline)throw Error('worker start timeout');
        await new Promise(r=>setTimeout(r,1));
      }
      Atomics.store(start,1,1);Atomics.notify(start,1,N);
      let timer;
      const rows=await Promise.race([done,new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error('worker completion timeout')),10000);})]).finally(()=>clearTimeout(timer));
      const values=rows.flatMap(x=>x.values).sort((a,b)=>a<b?-1:a>b?1:0);
      const oracle=Array.from({length:expected},(_,i)=>initial+(subtract?-1n:1n)*BigInt(i)).sort((a,b)=>a<b?-1:a>b?1:0);
      assert.deepEqual(values,oracle);
      assert.equal(rows.reduce((n,x)=>n+x.rejected,0),N*steps-expected);
      assert.equal(cell.load(),initial+(subtract?-1n:1n)*BigInt(expected));
    }finally{await Promise.all(workers.map(w=>w.terminate()));}
  }
  for(let i=0;i<ROUNDS;i++){
    await race(0n,false,STEPS,N*STEPS);
    await race(0n,true,STEPS,N*STEPS);
    await race(MAX-31n,false,STEPS,31);
    await race(MIN+31n,true,STEPS,31);
  }
  const c=new CheckedAtomicI64Cell(new SharedArrayBuffer(8));
  c.store(MAX);assert.throws(()=>c.fetch_add(1n),RangeError);assert.equal(c.load(),MAX);
  c.store(MIN);assert.throws(()=>c.fetch_sub(1n),RangeError);assert.equal(c.load(),MIN);
  assert.deepEqual(c.compare_exchange(MAX,0n),{exchanged:false,observed:MIN});assert.equal(c.load(),MIN);
  assert.deepEqual(c.compare_exchange(MIN,0n),{exchanged:true,observed:MIN});assert.equal(c.load(),0n);
  console.log(`PASS histories=${ROUNDS*4} worker_attempts=${ROUNDS*4*N*STEPS} successful=${ROUNDS*(2*N*STEPS+62)} overflow_rejections=${ROUNDS*2*(N*STEPS-31)} sequential_controls=8`);
}
