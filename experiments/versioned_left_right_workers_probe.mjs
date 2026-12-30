// HOST_ONLY Node workers: fixed slots, SC atomics, store-local u64 revisions.
import assert from 'node:assert/strict';
import { Worker, isMainThread, workerData, parentPort } from 'node:worker_threads';
const N=2, ACTIVE=2,GATE=3,PENDING=4,OLD=5,CURSOR=6,WATCH=7,OBS=8,BASE=9;
const MAX=(1n<<64n)-1n, ROUNDS=10000;
const P={published:1,stale:2,exhausted:3,repair_pending:4,busy:5};
const S={idle:0,waiting:1,repaired:2,busy:3};
function store(rev=0n,value=0n) {
  const a=new BigUint64Array(new SharedArrayBuffer(13*8));
  for(let side=0;side<2;side++){a[BASE+2*side]=rev;a[BASE+2*side+1]=value;}
  return a;
}
function read(a,id) {
  if(!Number.isInteger(id)||id<0||id>=N)return null;
  const t=Atomics.load(a,id);
  if((t&1n)||t>=MAX-1n||Atomics.compareExchange(a,id,t,t+1n)!==t)return null;
  try {const i=BASE+2*Number(Atomics.load(a,ACTIVE));return [Atomics.load(a,i),Atomics.load(a,i+1)];}
  finally {Atomics.store(a,id,t+2n);}
}
function publish(a,expected,value) {
  if(Atomics.compareExchange(a,GATE,0n,1n)!==0n)return P.busy;
  try {
    const old=Atomics.load(a,ACTIVE),i=BASE+2*Number(old),rev=Atomics.load(a,i);
    if(expected!==rev)return P.stale;
    if(rev===MAX)return P.exhausted;
    if(Atomics.load(a,PENDING))return P.repair_pending;
    const j=BASE+2*Number(1n-old);
    Atomics.store(a,j,rev+1n);Atomics.store(a,j+1,value);
    Atomics.store(a,OLD,old);Atomics.store(a,CURSOR,0n);Atomics.store(a,WATCH,0n);
    Atomics.store(a,PENDING,1n);Atomics.store(a,ACTIVE,1n-old);return P.published;
  } finally {Atomics.store(a,GATE,0n);}
}
function step(a) {
  if(Atomics.compareExchange(a,GATE,0n,1n)!==0n)return S.busy;
  try {
    if(!Atomics.load(a,PENDING))return S.idle;
    for(let i=Number(Atomics.load(a,CURSOR));i<N;i++) {
      if(!Atomics.load(a,WATCH)){Atomics.store(a,OBS,Atomics.load(a,i));Atomics.store(a,WATCH,1n);}
      const t=Atomics.load(a,OBS);if((t&1n)&&Atomics.load(a,i)===t)return S.waiting;
      Atomics.store(a,CURSOR,BigInt(i+1));Atomics.store(a,WATCH,0n);
    }
    const old=Number(Atomics.load(a,OLD)),i=BASE+2*old,j=BASE+2*(1-old);
    Atomics.store(a,i,Atomics.load(a,j));Atomics.store(a,i+1,Atomics.load(a,j+1));
    Atomics.store(a,PENDING,0n);return S.repaired;
  } finally {Atomics.store(a,GATE,0n);}
}
if(!isMainThread) {
  const a=new BigUint64Array(workerData.buffer),id=workerData.id;
  for(let i=0;i<ROUNDS;i++) {
    for(;;) {
      const [rev,value]=read(a,id);assert.equal(rev,value);
      const r=publish(a,rev,value+1n);if(r===P.published)break;
      assert.notEqual(r,P.exhausted);step(a);
    }
    step(a);
  }
  parentPort.postMessage(ROUNDS);
} else {
  const a=store();assert.deepEqual(read(a,0),[0n,0n]);assert.equal(read(a,N),null);
  assert.equal(publish(a,0n,1n),P.published);assert.equal(publish(a,1n,2n),P.repair_pending);
  assert.equal(publish(a,0n,99n),P.stale);assert.equal(step(a),S.repaired);
  assert.equal(publish(a,1n,0n),P.published);assert.equal(step(a),S.repaired);
  assert.equal(publish(a,0n,99n),P.stale);assert.deepEqual(read(a,0),[2n,0n]);
  const e=store(MAX-1n,7n);assert.equal(publish(e,MAX-1n,8n),P.published);assert.equal(step(e),S.repaired);
  assert.equal(publish(e,MAX,9n),P.exhausted);assert.deepEqual(read(e,0),[MAX,8n]);
  const b=store();const workers=Array.from({length:N},(_,id)=>new Worker(new URL(import.meta.url),{workerData:{buffer:b.buffer,id}}));
  try {
    await Promise.all(workers.map(w=>new Promise((resolve,reject)=>{let count;w.on('message',m=>count=m);w.once('error',reject);w.once('exit',c=>c===0&&count===ROUNDS?resolve():reject(Error('worker failed')));} )));
    step(b);assert.deepEqual(read(b,0),[20000n,20000n]);
    console.log('PASS: JS shared-memory revision checks, ABA, repair, exhaustion, 20000 competing increments');
  } finally {await Promise.all(workers.map(w=>w.terminate()));}
}
