// HOST_ONLY: tokens are local to a trusted facade, never transferable between workers.
import assert from 'node:assert/strict';
import {Worker,isMainThread,workerData,parentPort} from 'node:worker_threads';
const N=2,A=2,G=3,P=4,O=5,C=6,W=7,T=8,B=9,MAX=(1n<<64n)-1n;
function fresh(rev=0n,value=0n){
  const a=new BigUint64Array(new SharedArrayBuffer(13*8));
  for(let i=0;i<2;i++){a[B+2*i]=rev;a[B+2*i+1]=value;}return a.buffer;
}
function facade(buffer){
  const a=new BigUint64Array(buffer),tokens=new WeakMap();
  const load=i=>Atomics.load(a,i),put=(i,v)=>Atomics.store(a,i,v);
  function read(id){
    if(!Number.isInteger(id)||id<0||id>=N)return null;
    const t=load(id);if((t&1n)||t>=MAX-1n||Atomics.compareExchange(a,id,t,t+1n)!==t)return null;
    try{const i=B+2*Number(load(A));const s=Object.freeze({revision:load(i),value:load(i+1)});tokens.set(s,s.revision);return s;}
    finally{put(id,t+2n);}
  }
  function publish(s,value){
    if(!tokens.has(s))return 'foreign';
    if(typeof value!=='bigint'||value<0n||value>MAX)return 'invalid';
    if(Atomics.compareExchange(a,G,0n,1n)!==0n)return 'busy';
    try{
      const old=load(A),i=B+2*Number(old),r=load(i);
      if(tokens.get(s)!==r)return 'stale';if(r===MAX)return 'exhausted';if(load(P))return 'repair_pending';
      const j=B+2*Number(1n-old);put(j,r+1n);put(j+1,value);
      put(O,old);put(C,0n);put(W,0n);put(P,1n);put(A,1n-old);return 'published';
    }finally{put(G,0n);}
  }
  function step(){
    if(Atomics.compareExchange(a,G,0n,1n)!==0n)return 'busy';
    try{
      if(!load(P))return 'idle';
      for(let i=Number(load(C));i<N;i++){
        if(!load(W)){put(T,load(i));put(W,1n);}const t=load(T);
        if((t&1n)&&load(i)===t)return 'waiting';put(C,BigInt(i+1));put(W,0n);
      }
      const old=Number(load(O)),i=B+2*old,j=B+2*(1-old);
      put(i,load(j));put(i+1,load(j+1));put(P,0n);return 'repaired';
    }finally{put(G,0n);}
  }
  return Object.freeze({read,publish,step});
}
const rounds=10000;
if(!isMainThread){
  const s=facade(workerData.buffer),id=workerData.id;
  for(let i=0;i<rounds;i++){
    for(;;){const v=s.read(id);assert.equal(v.revision,v.value);
      const p=s.publish(v,v.value+1n);if(p==='published')break;
      assert(['stale','repair_pending','busy'].includes(p));s.step();
    }s.step();
  }parentPort.postMessage(rounds);
}else{
  const a=facade(fresh()),b=facade(fresh()),t=a.read(0);
  assert.equal(b.publish(t,99n),'foreign');assert.equal(a.publish({...t},99n),'foreign');
  assert.equal(a.publish(t,-1n),'invalid');assert.equal(a.publish(t,1n),'published');
  assert.equal(a.publish(t,2n),'stale');const f=a.read(0);
  assert.equal(a.publish(f,0n),'repair_pending');assert.equal(a.step(),'repaired');
  assert.equal(a.publish(f,0n),'published');assert.equal(a.step(),'repaired');assert.equal(a.publish(t,9n),'stale');
  const retired=facade(fresh()).read(0);assert.equal(facade(fresh()).publish(retired,8n),'foreign');
  const e=facade(fresh(MAX-1n,7n));assert.equal(e.publish(e.read(0),8n),'published');
  assert.equal(e.step(),'repaired');assert.equal(e.publish(e.read(0),9n),'exhausted');assert.equal(e.read(0).value,8n);
  const buffer=fresh(),s=facade(buffer),workers=Array.from({length:N},(_,id)=>new Worker(new URL(import.meta.url),{workerData:{buffer,id}}));
  try{
    await Promise.all(workers.map(w=>new Promise((resolve,reject)=>{let n;w.on('message',m=>n=m);w.once('error',reject);w.once('exit',c=>c===0&&n===rounds?resolve():reject(Error('worker failed')));} )));
    s.step();assert.deepEqual(s.read(0),{revision:20000n,value:20000n});assert.equal(s.read(N),null);
    console.log('PASS: foreign and forged tokens, retired store, ABA, exhaustion, 20000 increments');
  }finally{await Promise.all(workers.map(w=>w.terminate()));}
}
