// HOST ONLY: Node workers, SC Atomics, fixed slots, scalar copy-out; no guest lowering.
import assert from 'node:assert/strict';
import { Worker, isMainThread, workerData, parentPort } from 'node:worker_threads';
const N=2, ACTIVE=2, BASE=3, START=7, READY=8, MAX=(1n<<64n)-1n;
const READS=20000, WRITES=2000;
function read(a,id) {
  if (!Number.isInteger(id)||id<0||id>=N) return null;
  const t=Atomics.load(a,id);
  if ((t&1n)||t>=MAX-1n||Atomics.compareExchange(a,id,t,t+1n)!==t) return null;
  try {
    const p=BASE+2*Number(Atomics.load(a,ACTIVE));
    return [Atomics.load(a,p),Atomics.load(a,p+1)];
  } finally { Atomics.store(a,id,t+2n); }
}
function publish(a,v) {
  const old=Number(Atomics.load(a,ACTIVE)), p=BASE+2*(1-old);
  Atomics.store(a,p,v); Atomics.store(a,p+1,MAX^v);
  Atomics.store(a,ACTIVE,BigInt(1-old));
  const deadline=Date.now()+10000;
  for(let i=0;i<N;i++) {
    const t=Atomics.load(a,i);
    if(t&1n) while(Atomics.load(a,i)===t) {
      if(Date.now()>deadline) throw Error('reader drain deadline');
    }
  }
  Atomics.store(a,BASE+2*old,v); Atomics.store(a,BASE+2*old+1,MAX^v);
}
if(!isMainThread) {
  const a=new BigUint64Array(workerData.buffer), id=workerData.id;
  Atomics.add(a,READY,1n);
  while(!Atomics.load(a,START)) {}
  let last=0n;
  for(let i=0;i<READS;i++) {
    const [v,w]=read(a,id);
    assert.equal(w,MAX^v); assert(v>=last&&v<=BigInt(WRITES)); last=v;
  }
  parentPort.postMessage(READS);
} else {
  const a=new BigUint64Array(new SharedArrayBuffer(9*8));
  a[BASE+1]=a[BASE+3]=MAX;
  assert.equal(read(a,N),null);
  Atomics.store(a,0,MAX-3n); assert.deepEqual(read(a,0),[0n,MAX]);
  assert.equal(Atomics.load(a,0),MAX-1n); assert.equal(read(a,0),null);
  // New isolated test instance; never reset a live slot in the algorithm.
  const b=new BigUint64Array(new SharedArrayBuffer(9*8));
  b[BASE+1]=b[BASE+3]=MAX;
  const workers=Array.from({length:N},(_,id)=>new Worker(new URL(import.meta.url),{workerData:{buffer:b.buffer,id}}));
  const results=workers.map(w=>new Promise((resolve,reject)=>{
    let count; w.on('message',m=>{count=m;}); w.once('error',reject);
    w.once('exit',code=>code===0&&count===READS?resolve(count):reject(Error('worker failed')));
  }));
  try {
    const deadline=Date.now()+10000;
    while(Atomics.load(b,READY)!==BigInt(N)) if(Date.now()>deadline) throw Error('startup deadline');
    Atomics.store(b,START,1n);
    for(let v=1;v<=WRITES;v++) publish(b,BigInt(v));
    const counts=await Promise.all(results);
    for(let id=0;id<N;id++) assert.deepEqual(read(b,id),[BigInt(WRITES),MAX^BigInt(WRITES)]);
    console.log(`PASS: ${counts.reduce((x,y)=>x+y,0)} reads, ${WRITES} publications, u64 exhaustion and final snapshots`);
  } finally { await Promise.all(workers.map(w=>w.terminate())); }
}
