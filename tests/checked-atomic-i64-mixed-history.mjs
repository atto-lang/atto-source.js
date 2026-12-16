// Actual trusted-host cell, finite mixed-operation linearizability witnesses.
import assert from 'node:assert/strict';
import {Worker,isMainThread,parentPort,workerData} from 'node:worker_threads';
import {CheckedAtomicI64Cell} from '../src/checked-atomic-i64-cell-v1.mjs';
const MIN=-(1n<<63n),MAX=(1n<<63n)-1n;
function invoke(c,[op,a,b]){
  try {
    if(op==='cas') {const r=c.compare_exchange(a,b);return ['cas',r.exchanged,r.observed];}
    if(op==='load') return ['value',c.load()];
    return ['value',c[op](a)];
  } catch(e){if(e instanceof RangeError)return ['overflow'];throw e;}
}
function step(v,[op,a,b]){
  if(op==='cas')return [v===a?b:v,['cas',v===a,v]];
  if(op==='load')return [v,['value',v]];
  const n=op==='swap'?a:op==='fetch_add'?v+a:op==='fetch_sub'?v-a:op==='fetch_xor'?v^a:null;
  if(n===null)throw Error('unknown operation');
  return n<MIN||n>MAX?[v,['overflow']]:[n,['value',v]];
}
function equal(a,b){return a.length===b.length&&a.every((x,i)=>x===b[i]);}
function legal(initial,history,final){
  function search(v,remaining){
    if(!remaining.length)return v===final;
    return remaining.some(h=>{
      if(remaining.some(p=>p.end<h.start))return false;
      const [next,expected]=step(v,h.op);
      return equal(expected,h.result)&&search(next,remaining.filter(p=>p!==h));
    });
  }
  return search(initial,history);
}
const profiles=[
  [MAX-1n,[['fetch_add',1n],['fetch_add',1n],['fetch_sub',1n],['load']]],
  [MIN+1n,[['fetch_sub',1n],['fetch_sub',1n],['fetch_add',1n],['load']]],
  [0n,[['cas',0n,7n],['cas',0n,9n],['swap',0n],['load']]],
  [MAX,[['fetch_add',1n],['swap',MIN],['fetch_sub',MIN],['fetch_xor',-1n]]],
];
if(!isMainThread){
  const {buffer,barrier,clock,index}=workerData;
  const c=new CheckedAtomicI64Cell(buffer),g=new Int32Array(barrier),t=new Int32Array(clock);
  for(let round=0;round<64;round++){
    const op=profiles[round%profiles.length][1][index];
    Atomics.add(g,0,1);Atomics.notify(g,0);
    while(Atomics.load(g,1)<=round)Atomics.wait(g,1,round);
    const start=Atomics.add(t,0,1),result=invoke(c,op),end=Atomics.add(t,0,1);
    parentPort.postMessage({round,op,start,result,end});
    Atomics.add(g,2,1);Atomics.notify(g,2);
    while(Atomics.load(g,3)<=round)Atomics.wait(g,3,round);
  }
}else{
  const buffer=new SharedArrayBuffer(8),barrier=new SharedArrayBuffer(16),clock=new SharedArrayBuffer(4);
  const c=new CheckedAtomicI64Cell(buffer),g=new Int32Array(barrier),workers=[],histories=Array.from({length:64},()=>[]);
  let failure;
  async function until(predicate){const deadline=Date.now()+10000;while(!predicate()){if(failure)throw failure;if(Date.now()>deadline)throw Error('history timeout');await new Promise(r=>setTimeout(r,1));}}
  try{
    for(let index=0;index<4;index++){
      const w=new Worker(new URL(import.meta.url),{workerData:{buffer,barrier,clock,index}});workers.push(w);
      w.on('message',h=>histories[h.round].push(h));w.on('error',e=>{failure=e;});w.on('exit',code=>{if(code!==0)failure=Error('worker exit '+code);});
    }
    for(let round=0;round<64;round++){
      const [initial]=profiles[round%profiles.length];
      await until(()=>Atomics.load(g,0)===4*(round+1));c.store(initial);
      Atomics.store(g,1,round+1);Atomics.notify(g,1);
      await until(()=>Atomics.load(g,2)===4*(round+1)&&histories[round].length===4);
      assert(legal(initial,histories[round],c.load()),'nonlinearizable round '+round);
      Atomics.store(g,3,round+1);Atomics.notify(g,3);
    }
    const h=[{op:['fetch_add',1n],start:0,end:1,result:['value',0n]},{op:['load'],start:2,end:3,result:['value',1n]}];
    assert(legal(0n,h,1n));assert(!legal(0n,h,0n));
    assert(!legal(0n,[h[0],{...h[1],result:['value',0n]}],1n));
    assert(!legal(MAX,[{op:['fetch_add',1n],start:0,end:1,result:['value',MAX]}],MIN));
    console.log('PASS histories=64 operations=256 profiles=4 negative_controls=3 positive_controls=1');
  }finally{await Promise.all(workers.map(w=>w.terminate()));}
}
