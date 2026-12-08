import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Worker,isMainThread,parentPort,workerData } from 'node:worker_threads';
import { CheckedAtomicI64Cell as Cell } from '../src/checked-atomic-i64-cell-v1.mjs';
const MIN=-(1n<<63n),MAX=(1n<<63n)-1n;
const workers=4, attempts=2048, capacity=4096;
if(!isMainThread){
  const {buffer,gate,start,add,id}=workerData;
  const cell=new Cell(buffer),g=new Int32Array(gate);
  Atomics.add(g,0,1); Atomics.notify(g,0);
  Atomics.wait(g,1,0);
  let overflow=0; const observed=[];
  for(let i=0;i<attempts;i++){
    try {observed.push(add?cell.fetch_add(1n,(id+i)%5):cell.fetch_sub(1n,(id+i)%5));}
    catch(e){assert(e instanceof RangeError);assert.equal(cell.load(),add?MAX:MIN);overflow++;}
  }
  parentPort.postMessage({observed,overflow});
}else{
  test('fixed backing, exact signed width, no invalid publication',()=>{
    assert.throws(()=>new Cell(new ArrayBuffer(8)));
    for(const size of [0,4,16])assert.throws(()=>new Cell(new SharedArrayBuffer(size)));
    if('growable' in SharedArrayBuffer.prototype)assert.throws(()=>new Cell(new SharedArrayBuffer(8,{maxByteLength:16})));
    const cell=new Cell(new SharedArrayBuffer(8));cell.store(42n);
    for(const invalid of [42,MAX+1n,MIN-1n,null,'42']){
      for(const op of ['store','swap','fetch_add','fetch_sub','fetch_and','fetch_or','fetch_xor']){assert.throws(()=>cell[op](invalid));assert.equal(cell.load(),42n);}
      assert.throws(()=>cell.compare_exchange(invalid,0n));assert.throws(()=>cell.compare_exchange(42n,invalid));assert.equal(cell.load(),42n);
    }
    assert.equal(cell.swap(3n),42n);assert.equal(cell.fetch_and(2n),3n);
    assert.equal(cell.fetch_or(4n),2n);assert.equal(cell.fetch_xor(7n),6n);assert.equal(cell.load(),1n);
    for(const o of [-1,2,3,5,'4'])assert.throws(()=>cell.load(o));
    for(const o of [-1,1,3,5,'4']){assert.throws(()=>cell.store(42n,o));assert.equal(cell.load(),1n);}
    for(const o of [-1,5,'4'])for(const op of ['swap','fetch_add','fetch_sub','fetch_and','fetch_or','fetch_xor']){assert.throws(()=>cell[op](42n,o));assert.equal(cell.load(),1n);}
    for(const o of [0,1,2,3,4]){
      cell.store(MAX);assert.throws(()=>cell.fetch_add(1n,o));assert.equal(cell.load(),MAX);
      cell.store(MIN);assert.throws(()=>cell.fetch_sub(1n,o));assert.equal(cell.load(),MIN);
      cell.store(0n);assert.throws(()=>cell.fetch_sub(MIN,o));assert.equal(cell.load(),0n);
      cell.store(MIN);assert.equal(cell.fetch_sub(MIN,o),MIN);assert.equal(cell.load(),0n);
    }
  });
  test('shared 1694-case independent sign-bit arithmetic oracle',()=>{
    const values=[MIN,MIN+1n,MIN/2n,-2n,-1n,0n,1n,2n,MAX/2n,MAX-1n,MAX];
    const cell=new Cell(new SharedArrayBuffer(8));let cases=0;
    for(const a of values)for(const b of values)for(let o=-1;o<=5;o++)for(const sub of [false,true]){
      cell.store(a);
      const x=BigInt.asUintN(64,a),y=BigInt.asUintN(64,b),z=BigInt.asUintN(64,sub?x-y:x+y);
      const sx=x>>63n,sy=y>>63n,sz=z>>63n,overflow=(sub?sx!==sy:sx===sy)&&sx!==sz;
      const invalid=o<0||o>4;
      const fn=()=>sub?cell.fetch_sub(b,o):cell.fetch_add(b,o);
      if(invalid||overflow)assert.throws(fn,{name:'RangeError',message:invalid?'invalid memory order':'expected signed i64'});
      else assert.equal(fn(),a);
      assert.equal(cell.load(),invalid||overflow?a:BigInt.asIntN(64,z));
      cases++;
    }
    assert.equal(cases,1694);console.log('JS_ATOMIC_WIDE_PASS cases='+cases);
  });
  test('exhaustive mixed atomic sequences',()=>{
  const starts=[MIN,MIN+1n,-1n,0n,1n,MAX-1n,MAX];
  const requests=[[0,0n,0n,4,4],
    [0,0n,0n,-1,4],
    [0,0n,0n,2,4],
    [1,0n,0n,4,4],
    [1,MIN,0n,4,4],
    [1,MAX,0n,4,4],
    [1,17n,0n,1,4],
    [2,0n,0n,4,4],
    [2,MAX,0n,4,4],
    [2,17n,0n,5,4],
    [3,0n,1n,4,4],
    [3,MAX,MIN,4,4],
    [3,MIN,MAX,4,4],
    [3,0n,17n,0,4],
    [4,1n,0n,4,4],
    [4,-1n,0n,4,4],
    [4,MIN,0n,4,4],
    [4,MAX,0n,4,4],
    [4,1n,0n,-1,4],
    [5,1n,0n,4,4],
    [5,-1n,0n,4,4],
    [5,MIN,0n,4,4],
    [5,MAX,0n,4,4],
    [5,1n,0n,5,4],
    [6,MIN,0n,4,4],
    [6,0n,0n,4,4],
    [7,MAX,0n,4,4],
    [7,-1n,0n,4,4],
    [8,-1n,0n,4,4],
    [8,MIN,0n,4,4],
    [6,17n,0n,5,4],
    [8,17n,0n,-1,4]];
  // Status: 0 success, 1 invalid, 2 overflow, 3 mismatch (canonical census).
  function oracle(x,[op,a,b,o,f]){
    const mask=[1,3,1,3,19];
    const valid=op===0?[0,1,4].includes(o):op===1?[0,2,4].includes(o):
      op===3?o>=0&&o<=4&&f>=0&&f<=4&&((mask[o]>>f)&1)!==0:o>=0&&o<=4;
    if(!valid)return [1,0n,x];
    let next=x;
    switch(op){
      case 0:break;
      case 1:return [0,0n,a];
      case 2:next=a;break;
      case 3:if(x!==a)return [3,x,x];next=b;break;
      case 4:case 5: {
        // Independent sign-bit overflow check over unsigned 64-bit patterns.
        const u=BigInt.asUintN(64,x),v=BigInt.asUintN(64,a),z=BigInt.asUintN(64,op===4?u+v:u-v);
        if((op===4?(u>>63n)===(v>>63n):(u>>63n)!==(v>>63n))&&(u>>63n)!==(z>>63n))return [2,0n,x];
        next=BigInt.asIntN(64,z);break;
      }
      case 6:next=x&a;break;
      case 7:next=x|a;break;
      case 8:next=x^a;break;
      default:throw Error('unknown operation');
    }
    return [0,x,next];
  }
  const cell=new Cell(new SharedArrayBuffer(8));
  const reset=x=>cell.store(x),observe=()=>cell.load();
  function actual([op,a,b,o,f]){
    try{
      switch(op){
        case 0:return [0,cell.load(o)];
        case 1:cell.store(a,o);return [0,0n];
        case 2:return [0,cell.swap(a,o)];
        case 3:{const r=cell.compare_exchange(a,b,o,f);return [r.exchanged?0:3,r.observed];}
        default:return [0,cell[['fetch_add','fetch_sub','fetch_and','fetch_or','fetch_xor'][op-4]](a,o)];
      }
    }catch(e){
      if(e instanceof RangeError&&e.message==='invalid memory order')return [1,0n];
      if(e instanceof RangeError&&e.message==='expected signed i64')return [2,0n];
      throw e;
    }
  }
  let histories=0,transitions=0;const statuses=[0,0,0,0];
  for(const initial of starts)for(const a of requests)for(const b of requests)for(const c of requests){
    reset(initial);let state=initial;
    for(const q of [a,b,c]){
      const [status,receipt,next]=oracle(state,q),got=actual(q);
      assert.equal(got[0],status,'sequence status');
      assert.equal(got[1],receipt,'sequence receipt');
      assert.equal(observe(),next,'sequence state');
      statuses[status]++;state=next;transitions++;
    }
    histories++;
  }
  assert.equal(histories,229376);assert.equal(transitions,688128);
  assert.deepEqual(statuses,[391572,193536,49669,53351]);
  console.log('JS_EXHAUSTIVE_SEQUENCE_PASS histories='+histories+' transitions='+transitions+' statuses='+statuses.join(','));
  });
  test('all 49 CAS order pairs and success/failure observations',()=>{
    const matrix=['10000','11000','10000','11000','11001'];
    const cell=new Cell(new SharedArrayBuffer(8));
    for(let s=-1;s<=5;s++)for(let f=-1;f<=5;f++){
      cell.store(42n);
      if(s>=0&&s<5&&f>=0&&f<5&&matrix[s][f]==='1'){
        assert.deepEqual(cell.compare_exchange(41n,99n,s,f),{exchanged:false,observed:42n});assert.equal(cell.load(),42n);
        assert.deepEqual(cell.compare_exchange(42n,7n,s,f),{exchanged:true,observed:42n});assert.equal(cell.load(),7n);
      }else{assert.throws(()=>cell.compare_exchange(42n,7n,s,f));assert.equal(cell.load(),42n);}
    }
  });
  for(const add of [true,false])test('worker boundary '+(add?'add':'sub'),{timeout:30000},async()=>{
    const buffer=new SharedArrayBuffer(8),gate=new SharedArrayBuffer(8),g=new Int32Array(gate);
    const start=add?MAX-BigInt(capacity):MIN+BigInt(capacity);
    const cell=new Cell(buffer);cell.store(start);
    const ws=Array.from({length:workers},(_,id)=>new Worker(new URL(import.meta.url),{workerData:{buffer,gate,start,add,id}}));
    try{
      const replies=Promise.all(ws.map(w=>new Promise((resolve,reject)=>{let message;w.on('message',m=>{message=m;});w.once('error',reject);w.once('exit',code=>code===0&&message?resolve(message):reject(Error('worker exit '+code)));})));
      // Prevent unhandled rejection during startup; await it again below.
      replies.catch(()=>{});
      const deadline=Date.now()+10000;
      while(Atomics.load(g,0)!==workers){if(Date.now()>deadline)throw Error('startup deadline');await new Promise(r=>setTimeout(r,1));}
      Atomics.store(g,1,1);Atomics.notify(g,1);
      const reports=await replies;
      const observed=reports.flatMap(r=>r.observed);
      assert.equal(observed.length,capacity);assert.equal(new Set(observed).size,capacity);
      const seen=new Set(observed);for(let i=0;i<capacity;i++)assert(seen.has(add?start+BigInt(i):start-BigInt(i)));
      assert.equal(reports.reduce((n,r)=>n+r.overflow,0),workers*attempts-capacity);
      assert.equal(cell.load(),add?MAX:MIN);
      console.log('PASS '+(add?'add':'sub')+': '+capacity+' unique successful values, '+(workers*attempts-capacity)+' overflow failures');
    }finally{await Promise.all(ws.map(w=>w.terminate()));}
  });
}
