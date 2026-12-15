// HOST_ONLY: tokens are local to a trusted facade, never transferable between workers.
import assert from 'node:assert/strict';
import {Worker,isMainThread,workerData,parentPort} from 'node:worker_threads';
const MAX=(1n<<64n)-1n,N=2,ROUNDS=5000;
const empty=()=>Array(8).fill(0n);
const initial=()=>[1n,0n,2n,MAX,3n,0n,4n,MAX];
function valid(t){
  if(!Array.isArray(t)||t.length!==8)return false;
  let prev=0n,ended=false;
  for(let i=0;i<8;i+=2){
    const k=t[i],v=t[i+1];
    if(typeof k!=='bigint'||typeof v!=='bigint'||k<0n||k>MAX||v<0n||v>MAX)return false;
    if(k===0n){if(v!==0n)return false;ended=true;}else if(ended||k<=prev)return false;else prev=k;
  }return true;
}
// Capture each input word once before validating; never call caller-owned
// slice/iterator methods or run caller accessors under the writer gate.
function copyTable(t){
  try{
    if(!Array.isArray(t)||t.length!==8)return null;
    const copy=[];
    for(let i=0;i<8;i++)copy[i]=t[i];
    return valid(copy)?copy:null;
  }catch{return null;}
}
function nextTable(v,id){
  assert(valid(v.table));const t=v.table.slice();
  assert.equal(t[3],MAX^t[1]);assert.equal(t[7],MAX^t[5]);
  const k=id*4+1;t[k]++;t[k+2]=MAX^t[k];return t;
}
async function checks(make){
  const a=await make(0n,empty()),b=await make(0n,empty()),t=a.read(0);
  assert.equal(b.publish(t,initial()),'foreign');assert.equal(a.publish({...t},initial()),'foreign');
  for(const bad of [[1n,1n,1n,2n,0n,0n,0n,0n],[2n,1n,1n,2n,0n,0n,0n,0n],[0n,1n,0n,0n,0n,0n,0n,0n],[0n,0n,1n,1n,0n,0n,0n,0n],[]]){
    assert.equal(a.publish(t,bad),'invalid');assert.deepEqual(a.read(0).table,empty());
  }
  const input=initial();assert.equal(a.publish(t,input),'published');input.fill(0n);
  const f=a.read(0);assert.deepEqual(f.table,initial());assert.throws(()=>{f.table[0]=99n;},TypeError);
  assert.equal(a.publish(f,empty()),'repair_pending');assert.equal(a.step(),'repaired');
  assert.equal(a.publish(f,empty()),'published');assert.equal(a.step(),'repaired');assert.equal(a.publish(t,initial()),'stale');
  const bounded=await make(0n,empty());
  assert.equal(bounded.publish(bounded.read(0),initial()),'published');
  for(const bad of [-1,NaN,Infinity,1.5,2**53,2n,{valueOf(){throw Error('coercion');}}]){
    assert.throws(()=>bounded.stepBudgeted(bad),RangeError);
  }
  assert.equal(bounded.stepBudgeted(0),'pending');
  assert.equal(bounded.stepBudgeted(1),'pending');
  assert.equal(bounded.publish(bounded.read(0),empty()),'repair_pending');
  assert.equal(bounded.stepBudgeted(1),'repaired');
  assert.equal(bounded.stepBudgeted(0),'idle');
  assert.deepEqual(bounded.read(0),{revision:1n,table:initial()});
  const e=await make(MAX,empty());assert.equal(e.publish(e.read(0),initial()),'exhausted');
  // Caller-controlled copying must not substitute a different batch after validation.
  const h=await make(0n,empty()),h0=h.read(0),input2=initial();
  input2.slice=()=>[0n,1n,0n,0n,0n,0n,0n,0n];
  input2[Symbol.iterator]=function*(){yield 1n;yield MAX+2n;yield* [2n,MAX,3n,0n,4n,MAX];};
  assert.equal(h.publish(h0,input2),'published');
  assert.deepEqual(h.read(0),{revision:1n,table:initial()});assert.equal(h.step(),'repaired');
  let accesses=0;const changing=initial();
  Object.defineProperty(changing,'1',{get(){return ++accesses===1?7n:MAX+1n;}});
  assert.equal(h.publish(h.read(0),changing),'published');
  assert.equal(accesses,1);const expected=initial();expected[1]=7n;
  assert.deepEqual(h.read(0),{revision:2n,table:expected});assert.equal(h.step(),'repaired');
  const throwing=initial();Object.defineProperty(throwing,'1',{get(){throw Error('caller getter');}});
  assert.equal(h.publish(h.read(0),throwing),'invalid');
  const revoked=Proxy.revocable(initial(),{});revoked.revoke();
  assert.equal(h.publish(h.read(0),revoked.proxy),'invalid');
  assert.deepEqual(h.read(0),{revision:2n,table:expected});assert.equal(h.step(),'idle');
  // Reentrant caller accessors run before the gate. A nested successful
  // publication must invalidate the outer token, not be silently overwritten.
  const r=await make(0n,empty()),r0=r.read(0),outer=initial();
  let calls=0,nested,repair;
  Object.defineProperty(outer,'1',{get(){
    calls++;nested=r.publish(r0,initial());repair=r.step();return 99n;
  }});
  assert.equal(r.publish(r0,outer),'stale');
  assert.equal(calls,1);assert.equal(nested,'published');assert.equal(repair,'repaired');
  assert.deepEqual(r.read(0),{revision:1n,table:initial()});assert.equal(r.step(),'idle');
  // A thrown accessor rejects only the outer operation, not a previously
  // committed nested operation. Foreign tokens must not invoke any getter.
  const r1=r.read(0),badOuter=initial();let effects=0,innerResult;
  Object.defineProperty(badOuter,'1',{get(){
    effects++;innerResult=r.publish(r1,empty());throw Error('after nested commit');
  }});
  assert.equal(r.publish(t,badOuter),'foreign');assert.equal(effects,0);
  assert.equal(r.publish(r1,badOuter),'invalid');assert.equal(effects,1);
  assert.equal(innerResult,'published');assert.deepEqual(r.read(0),{revision:2n,table:empty()});
  assert.equal(r.step(),'repaired');
  const terminal=await make(MAX-1n,empty()),last=terminal.read(0),proposal=initial();
  let lastNested;
  Object.defineProperty(proposal,'1',{get(){lastNested=terminal.publish(last,empty());return 99n;}});
  assert.equal(terminal.publish(last,proposal),'stale');assert.equal(lastNested,'published');
  const lastRead=terminal.read(0);
  assert.deepEqual(lastRead,{revision:MAX,table:empty()});
  assert.equal(terminal.publish(lastRead,initial()),'exhausted');assert.equal(terminal.step(),'repaired');
  assert.equal(terminal.publish(lastRead,initial()),'exhausted');assert.deepEqual(terminal.read(0),lastRead);
  console.log('REENTRANT_METADATA_PASS cases=3');
}

const A=2,G=3,P=4,O=5,C=6,W=7,T=8,B=9;
function fresh(rev=0n,table=empty()){
  const a=new BigUint64Array(new SharedArrayBuffer(27*8));
  for(let i=0;i<2;i++){a[B+9*i]=rev;for(let k=0;k<8;k++)a[B+9*i+1+k]=table[k];}return a.buffer;
}
function facade(buffer){
  const a=new BigUint64Array(buffer),tokens=new WeakMap();
  const load=i=>Atomics.load(a,i),put=(i,v)=>Atomics.store(a,i,v);
  function read(id){return tryReadDetailed(id).snapshot??null;}
  function tryReadDetailed(id){
    if(!Number.isInteger(id)||id<0||id>=N)return {status:'invalid_slot'};
    const t=load(id);
    if(t&1n)return {status:'busy'};
    if(t>=MAX-1n)return {status:'exhausted'};
    if(Atomics.compareExchange(a,id,t,t+1n)!==t)return {status:'busy'};
    try{const i=B+9*Number(load(A));const s=Object.freeze({revision:load(i),table:Object.freeze(Array.from({length:8},(_,k)=>load(i+1+k)))});tokens.set(s,s.revision);return {status:'read',snapshot:s};}
    finally{put(id,t+2n);}
  }
  function publish(s,table){
    if(!tokens.has(s))return 'foreign';
    const copy=copyTable(table);if(!copy)return 'invalid';
    if(Atomics.compareExchange(a,G,0n,1n)!==0n)return 'busy';
    try{
      const old=load(A),i=B+9*Number(old),r=load(i);
      if(tokens.get(s)!==r)return 'stale';if(r===MAX)return 'exhausted';if(load(P))return 'repair_pending';
      const j=B+9*Number(1n-old);put(j,r+1n);for(let k=0;k<8;k++)put(j+1+k,copy[k]);
      put(O,old);put(C,0n);put(W,0n);put(P,1n);put(A,1n-old);return 'published';
    }finally{put(G,0n);}
  }
  function step(){return stepBudgeted(N);}
  function stepBudgeted(maxSlots){
    // Validate before gate admission; never coerce a caller-supplied object.
    if(!Number.isSafeInteger(maxSlots)||maxSlots<0)throw new RangeError('repair budget');
    if(Atomics.compareExchange(a,G,0n,1n)!==0n)return 'busy';
    try{
      if(!load(P))return 'idle';
      if(maxSlots===0)return 'pending';
      let scanned=0;
      for(let i=Number(load(C));i<N&&scanned<maxSlots;i++,scanned++){
        if(!load(W)){put(T,load(i));put(W,1n);}const t=load(T);
        if((t&1n)&&load(i)===t)return 'waiting';put(C,BigInt(i+1));put(W,0n);
      }
      if(load(C)<BigInt(N))return 'pending';
      const old=Number(load(O)),i=B+9*old,j=B+9*(1-old);
      for(let k=0;k<9;k++)put(i+k,load(j+k));put(P,0n);return 'repaired';
    }finally{put(G,0n);}
  }
  return Object.freeze({read,tryReadDetailed,publish,step,stepBudgeted});
}
if(!isMainThread){
  const s=facade(workerData.buffer),id=workerData.id;
  for(let i=0;i<ROUNDS;i++){for(;;){const v=s.read(id);assert(v);
    const p=s.publish(v,nextTable(v,id));if(p==='published')break;
    assert(['stale','repair_pending','busy'].includes(p));s.stepBudgeted(1);
  }s.stepBudgeted(1);}parentPort.postMessage(ROUNDS);
}else{
  await checks(async(r,t)=>facade(fresh(r,t)));
  // Deterministic old reader fixture: only its physical owner retires it.
  const fixture=fresh(),a=new BigUint64Array(fixture),held=facade(fixture);
  for(const id of [-1,2,1.5,NaN,0n,'0'])assert.deepEqual(held.tryReadDetailed(id),{status:'invalid_slot'});
  assert.equal(Atomics.load(a,0),0n);
  Atomics.store(a,0,1n);
  assert.deepEqual(held.tryReadDetailed(0),{status:'busy'});assert.equal(held.read(0),null);
  assert.equal(Atomics.load(a,0),1n);
  Atomics.store(a,0,MAX-3n);
  const finalTicket=held.tryReadDetailed(0);
  assert.equal(finalTicket.status,'read');assert.deepEqual(finalTicket.snapshot.table,empty());
  assert.equal(Atomics.load(a,0),MAX-1n);
  assert.deepEqual(held.tryReadDetailed(0),{status:'exhausted'});assert.equal(held.read(0),null);
  assert.equal(Atomics.load(a,0),MAX-1n);
  Atomics.store(a,0,0n); // isolated test fixture reset, never a production operation
  console.log('JS_DETAILED_READ_PASS');
  const token=held.read(1);Atomics.store(a,0,1n);
  assert.equal(held.publish(token,initial()),'published');
  assert.equal(held.stepBudgeted(1),'waiting');
  assert.equal(Atomics.load(a,C),0n);
  Atomics.store(a,0,2n);Atomics.store(a,0,3n);
  assert.equal(held.stepBudgeted(1),'pending');
  assert.equal(Atomics.load(a,C),1n);
  assert.equal(held.stepBudgeted(1),'repaired');
  Atomics.store(a,0,4n);
  const buffer=fresh(0n,initial()),s=facade(buffer),workers=Array.from({length:N},(_,id)=>new Worker(new URL(import.meta.url),{workerData:{buffer,id}}));
  try{
    await Promise.all(workers.map(w=>new Promise((resolve,reject)=>{let n;w.on('message',m=>n=m);w.once('error',reject);w.once('exit',c=>c===0&&n===ROUNDS?resolve():reject(Error('worker failed')));})));
    s.step();assert.deepEqual(s.read(0),{revision:10000n,table:[1n,5000n,2n,MAX^5000n,3n,5000n,4n,MAX^5000n]});
    console.log('JS_BUDGET_REPAIR_PASS publications=10000');
  }finally{await Promise.all(workers.map(w=>w.terminate()));}
}
