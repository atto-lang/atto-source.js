import test from 'node:test';
import assert from 'node:assert/strict';
import {createWorkerActorClient,rejectUnsupportedWorkerPlacement} from '../src/worker-actor-client.mjs';
const protocol='ores.js.worker.v1';
function fake(){
  const callbacks=new Map();let terminated=0;
  const worker={on(k,f){callbacks.set(k,f);},postMessage(){},terminate(){terminated++;}};
  const fire=callbacks; // capture original Map operations before mutation
  const get=Map.prototype.get,apply=Reflect.apply;
  return {worker,emit(k,v){apply(get,fire,[k])(v);},get terminated(){return terminated;}};
}
test('patched host Map operations cannot bypass capacity or strand accepted requests',async()=>{
  const h=fake(),a=createWorkerActorClient({worker:h.worker,moduleUrl:'file:///unused.mjs',maxPending:1});
  h.emit('message',{protocol,kind:'ready'});await a.ready;
  const first=a.tryRequest(42n);
  assert.equal(first.accepted,true);
  // Attach rejection handler before triggering fatal, avoiding unhandled rejection.
  const rejected=assert.rejects(first.completion,/fatal|failure|retired/);
  const desc=Object.getOwnPropertyDescriptor(Map.prototype,'size'),set=Map.prototype.set,values=Map.prototype.values,clear=Map.prototype.clear;
  let admission;
  try{
    Object.defineProperty(Map.prototype,'size',{configurable:true,get(){return 0;}});
    Map.prototype.set=function(){throw Error('poisoned set');};
    Map.prototype.values=function(){return [][Symbol.iterator]();};
    Map.prototype.clear=function(){throw Error('poisoned clear');};
    admission=a.tryRequest(7n);
    h.emit('message',{protocol,kind:'fatal',error:'retired'});
  }finally{
    Object.defineProperty(Map.prototype,'size',desc);
    Map.prototype.set=set;Map.prototype.values=values;Map.prototype.clear=clear;
  }
  assert.deepEqual(admission,{accepted:false,reason:'actor mailbox capacity exceeded'});
  await rejected;assert.equal(a.pending,0);assert.equal(a.pendingBytes,0);assert.equal(h.terminated,1);
});
test('patched Array iterator cannot hide forbidden placement',()=>{
  const original=Array.prototype[Symbol.iterator];let denied=false;
  try{Array.prototype[Symbol.iterator]=function*(){};
    try{rejectUnsupportedWorkerPlacement({maxParallelism:2});}catch(e){denied=/elastic actor scheduling/.test(e.message);}
  }finally{Array.prototype[Symbol.iterator]=original;}
  assert.equal(denied,true);
});

test('Promise rebinding and public readiness then override cannot strand a receipt',async()=>{
  for(const mode of ['constructor','then']){
    const h=fake(),a=createWorkerActorClient({worker:h.worker,moduleUrl:'file:///unused.mjs',maxPending:1,maxPendingBytes:8});
    h.emit('message',{protocol,kind:'ready'});await a.ready;
    const NativePromise=globalThis.Promise;let receipt;
    try{
      if(mode==='constructor')globalThis.Promise=class {constructor(){throw Error('poisoned constructor');}};
      else Object.defineProperty(a.ready,'then',{value(){throw Error('poisoned then');},configurable:true});
      receipt=a.tryRequest('abcd');
    }finally{globalThis.Promise=NativePromise;delete a.ready.then;}
    assert.equal(receipt.accepted,true);
    await NativePromise.resolve();
    h.emit('message',{protocol,kind:'result',id:1,ok:true,value:'done'});
    assert.equal(await receipt.completion,'done');
    assert.equal(a.pending,0);assert.equal(a.pendingBytes,0);
    await a.close();
  }
});
test('throwing Promise species rolls back the accepted receipt and permits subsequent admission',async()=>{
  const h=fake(),a=createWorkerActorClient({worker:h.worker,moduleUrl:'file:///unused.mjs',maxPending:1,maxPendingBytes:8});
  h.emit('message',{protocol,kind:'ready'});await a.ready;
  let receipt;
  try{
    Object.defineProperty(a.ready,'constructor',{value:{get [Symbol.species](){throw Error('poisoned species');}},configurable:true});
    receipt=a.tryRequest('abcd');
  }finally{delete a.ready.constructor;}
  assert.equal(receipt.accepted,true);
  await assert.rejects(receipt.completion,/poisoned species/);
  assert.equal(a.pending,0);assert.equal(a.pendingBytes,0);
  const next=a.tryRequest('abcd');
  assert.equal(next.accepted,true);
  await Promise.resolve();
  h.emit('message',{protocol,kind:'result',id:2,ok:true,value:'done'});
  assert.equal(await next.completion,'done');
  assert.equal(a.pending,0);assert.equal(a.pendingBytes,0);
  await a.close();
});
