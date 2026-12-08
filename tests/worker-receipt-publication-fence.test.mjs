import test from 'node:test';
import assert from 'node:assert/strict';
import {EventEmitter} from 'node:events';
import {createWorkerActorClient} from '../src/worker-actor-client.mjs';
const PROTOCOL='ores.js.worker.v1';
class Stub extends EventEmitter {
  sent=[];terminated=0;sync=false;fail=false;
  postMessage(frame){
    this.sent.push(frame);
    if(frame.kind==='deliver'&&this.fail)throw Error('transport failure');
    if(frame.kind==='deliver'&&this.sync)this.frame('result',{id:frame.id,ok:true,value:42});
  }
  frame(kind,extra={}){this.emit('message',{protocol:PROTOCOL,kind,...extra});}
  terminate(){this.terminated++;return Promise.resolve(0);}
}
const make=w=>createWorkerActorClient({worker:w,moduleUrl:'file:///trusted/mock.mjs',maxPending:3});
for(const ok of [true,false]){
  test('premature '+(ok?'success':'negative')+' revokes reserved but unpublished receipts',async()=>{
    const w=new Stub(),a=make(w);
    const first=assert.rejects(a.request('first'),/actor result before delivery/);
    const second=assert.rejects(a.tell('second'),/actor result before delivery/);
    w.frame('ready');
    w.frame('result',{id:1,ok,value:42,error:'failed'});
    await Promise.all([first,second]);
    assert.equal(a.pending,0);assert.equal(a.pendingBytes,0);
    assert.equal(w.sent.filter(f=>f.kind==='deliver').length,0);
    assert.equal(w.terminated,1);
    await a.close();
  });
}
test('post-ready reservation is not published before delivery microtask',async()=>{
  const w=new Stub(),a=make(w);w.frame('ready');await a.ready;
  const result=assert.rejects(a.request('payload'),/actor result before delivery/);
  w.frame('result',{id:1,ok:true,value:42});
  await result;assert.equal(a.pendingBytes,0);
  assert.equal(w.sent.filter(f=>f.kind==='deliver').length,0);
  await a.close();
});
test('synchronous reply inside actual postMessage boundary remains valid',async()=>{
  const w=new Stub();w.sync=true;const a=make(w);w.frame('ready');await a.ready;
  assert.equal(await a.request('payload'),42);
  assert.equal(a.pending,0);assert.equal(a.pendingBytes,0);assert.equal(w.terminated,0);
  await a.close();
});
test('transport throw returns credit without settling a sibling',async()=>{
  const w=new Stub(),a=make(w);w.frame('ready');await a.ready;
  const first=a.request('first');await Promise.resolve();
  w.fail=true;await assert.rejects(a.request('second'),/transport failure/);
  assert.equal(a.pending,1);
  w.frame('result',{id:1,ok:true,value:42});assert.equal(await first,42);
  assert.equal(a.pendingBytes,0);await a.close();
});

test('transport method getter cannot settle before publication authority',async()=>{
  const w=new Stub(),a=make(w);w.frame('ready');await a.ready;
  const send=w.postMessage;
  Object.defineProperty(w,'postMessage',{get(){
    w.frame('result',{id:1,ok:true,value:42});
    return send;
  }});
  await assert.rejects(a.request('payload'),/actor result before delivery/);
  assert.equal(a.pending,0);assert.equal(a.pendingBytes,0);
  assert.equal(w.sent.filter(f=>f.kind==='deliver').length,0);
  assert.equal(w.terminated,1);await a.close();
});
