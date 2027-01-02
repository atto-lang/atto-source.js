import test from 'node:test';
import assert from 'node:assert/strict';
import {EventEmitter} from 'node:events';
import {createSupervisedWorkerActorClient} from '../src/worker-actor-client.mjs';
import {spawnSupervisedNodeActor} from '../src/actor-host.node.mjs';
import {spawnSupervisedBrowserActor} from '../src/actor-host.browser.mjs';

const protocol='ores.js.worker.v1';
const moduleUrl=new URL('./fixtures/worker-handler.mjs',import.meta.url).href;
class Transport extends EventEmitter {
  sent=[];
  terminations=0;
  postMessage(frame) {this.sent.push(frame);}
  terminate() {this.terminations++;}
  frame(kind,fields={}) {this.emit('message',{protocol,kind,...fields});}
}
function create(worker) {
  return createSupervisedWorkerActorClient({worker,moduleUrl,maxPending:1});
}
function denied(attempt, code='UNHEALTHY') {
  assert.equal(attempt.accepted,false);
  assert.equal(attempt.code,code);
  assert.ok(Object.isFrozen(attempt));
  assert.ok(!('completion' in attempt));
}

test('only a successful start admits DATA and only control can authorize degraded work', async()=>{
  const worker=new Transport(), {actor,control}=create(worker);
  assert.ok(!('control' in actor) && !('panic' in actor) && !('setHealth' in actor));
  assert.equal(control.setHealth('Healthy'),false);
  denied(actor.tryTell(1),'INITIALIZING');
  denied(control.tryRestrictedTell(1),'INITIALIZING');
  assert.equal(actor.pending,0);
  assert.equal(actor.pendingBytes,0);
  worker.frame('ready');
  await actor.ready;
  for (const state of ['Unknown','Unhealthy','Degraded']) {
    assert.equal(control.setHealth(state),true);
    assert.equal(control.setHealth('healthy'),false);
    denied(actor.tryRequest({restricted:true}));
    await assert.rejects(actor.tell(0),{code:'UNHEALTHY'});
    if (state !== 'Degraded') denied(control.tryRestrictedTell(3));
  }
  const result=control.tryRestrictedRequest(9);
  assert.ok(result.accepted);
  denied(control.tryRestrictedTell(0),'MAILBOX_FULL');
  assert.ok(control.setHealth('Unhealthy'));
  denied(actor.tryTell(3)); // health precedes a full mailbox
  await Promise.resolve();
  assert.deepEqual(worker.sent.filter(f=>f.kind==='deliver').map(f=>f.id),[1]);
  worker.frame('result',{id:1,ok:true,value:9});
  assert.equal(await result.completion,9);
  assert.ok(control.setHealth('Healthy'));
  const sent=actor.tryTell(5);
  await Promise.resolve();
  assert.equal(worker.sent.at(-1).id,2);
  worker.frame('result',{id:2,ok:true});
  await sent.completion;
  assert.equal(actor.pendingBytes,0);
  await control.close();
  assert.equal(control.setHealth('Healthy'),false);
  assert.equal(actor.tryTell(3).reason,'actor closed');
});

test('copy-time health revocation leaves the message id, bytes and receipt untouched',async()=>{
  const worker=new Transport(), {actor,control}=create(worker);
  worker.frame('ready');
  const payload=new Proxy({value:1},{ownKeys(target){
    assert.ok(control.setHealth('Degraded'));
    return Reflect.ownKeys(target);
  }});
  denied(actor.tryTell(payload));
  assert.equal(actor.pending,0);
  assert.equal(actor.pendingBytes,0);
  const restricted=control.tryRestrictedTell(2);
  await Promise.resolve();
  assert.equal(worker.sent.at(-1).id,1);
  worker.frame('result',{id:1,ok:true});
  await restricted.completion;
  await control.close();
});

test('panic fences before termination, rejects outstanding work once and cannot reopen',async()=>{
  const worker=new Transport(), {actor,control}=create(worker);
  worker.frame('ready');
  const before=actor.tryRequest({value:1});
  assert.equal(before.accepted,true);
  let reentrant;
  worker.terminate=()=>{worker.terminations++; reentrant=actor.tryRequest(2);};
  assert.equal(control.panic(),true);
  denied(reentrant);
  denied(control.tryRestrictedRequest(2));
  assert.equal(control.setHealth('Healthy'),false);
  assert.equal(control.panic(),false);
  worker.frame('ready');
  worker.frame('result',{id:1,ok:true,value:0});
  await assert.rejects(before.completion,/actor panic/);
  assert.equal(actor.pending,0);
  assert.equal(actor.pendingBytes,0);
  assert.deepEqual(worker.sent.map(f=>f.kind),['init']);
  await control.close();
  assert.equal(worker.terminations,1);
  denied(actor.tryTell(0),'TERMINATED');
});

test('a fatal frame fences DATA before reading transport error details', async()=>{
  const worker=new Transport(), {actor,control}=create(worker);
  worker.frame('ready');
  let attempt;
  worker.emit('message',{protocol,kind:'fatal',get error(){
    attempt=actor.tryTell(10);
    return new Error('failed');
  }});
  denied(attempt);
  assert.equal(actor.pendingBytes,0);
  assert.equal(control.setHealth('Healthy'),false);
  await control.close();
});

test('an early panic rejects readiness even if a late ready event arrives',async()=>{
  const worker=new Transport(), {actor,control}=create(worker);
  assert.ok(control.panic());
  worker.frame('ready');
  await assert.rejects(actor.ready,/actor panic/);
  denied(actor.tryTell(1));
  assert.equal(control.setHealth('Healthy'),false);
  await control.close();
});

test('browser host uses the same gate at its Worker event boundary',async()=>{
  const original=Object.getOwnPropertyDescriptor(globalThis,'location');
  let worker;
  class BrowserTransport extends EventTarget {
    constructor(){super();worker=this;}
    postMessage(){}
    terminate(){}
  }
  try {
    Object.defineProperty(globalThis,'location',{configurable:true,value:new URL('https://app.example/')});
    const {actor,control}=spawnSupervisedBrowserActor({moduleUrl:'/actor.mjs',WorkerCtor:BrowserTransport});
    denied(actor.tryRequest(0),'INITIALIZING');
    worker.dispatchEvent(new MessageEvent('message',{data:{protocol,kind:'ready'}}));
    await actor.ready;
    assert.ok(control.setHealth('Degraded'));
    denied(actor.tryTell(0));
    const outstanding=control.tryRestrictedTell(1);
    assert.ok(outstanding.accepted);
    worker.dispatchEvent(new Event('error'));
    await assert.rejects(outstanding.completion,/execution failure/);
    assert.equal(actor.pendingBytes,0);
    assert.equal(control.setHealth('Healthy'),false);
    await control.close();
  } finally {
    if (original) Object.defineProperty(globalThis,'location',original);
    else delete globalThis.location;
  }
});

test('real Workers isolate failure, retain handled errors and fence only one incarnation',async()=>{
  const a=spawnSupervisedNodeActor({moduleUrl}), b=spawnSupervisedNodeActor({moduleUrl});
  let replacement;
  const add={type:'add',x:40n,y:2n};
  try {
    await Promise.all([a.actor.ready,b.actor.ready]);
    await assert.rejects(a.actor.request({type:'crash'}),/intentional handler error/);
    assert.equal(await a.actor.request(add),42n);
    const live=a.actor.request({type:'sleep',ms:300,n:7n});
    await Promise.resolve();
    assert.equal(a.control.panic(),true);
    await assert.rejects(live,/actor panic/);
    denied(a.actor.tryRequest(add));
    assert.equal(await b.actor.request(add),42n);
    replacement=spawnSupervisedNodeActor({moduleUrl});
    await replacement.actor.ready;
    assert.equal(a.control.setHealth('Healthy'),false);
    assert.equal(await replacement.actor.request(add),42n);
    assert.equal(a.actor.pendingBytes,0);
  } finally {
    await Promise.all([a.control.close(),b.control.close(),replacement?.control.close()]);
  }
});
