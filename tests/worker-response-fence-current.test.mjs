import test from 'node:test';
import assert from 'node:assert/strict';
import {createWorkerActorClient,rejectUnsupportedWorkerPlacement} from '../src/worker-actor-client.mjs';
import {installWorkerActorEndpoint} from '../src/worker-actor-endpoint.mjs';
const protocol='ores.js.worker.v1';
function client(){
  const callbacks=new Map();let terminations=0;
  const actor=createWorkerActorClient({worker:{
    on(k,f){callbacks.set(k,f);},postMessage(){},terminate(){terminations++;}
  },moduleUrl:'file:///unused.mjs',maxPending:2});
  return {actor,emit(k,v){callbacks.get(k)(v);},terminations:()=>terminations};
}
test('invalid protocol does not inspect kind; terminal ok getter does not inspect payload',async()=>{
  const a=client();let reads=0;
  const startup=assert.rejects(a.actor.ready,/invalid actor frame/);
  a.emit('message',{protocol:'wrong',get kind(){reads++;return 'ready';}});
  await startup;assert.equal(reads,0);assert.equal(a.terminations(),1);
  const b=client();b.emit('message',{protocol,kind:'ready'});await b.actor.ready;
  const completion=assert.rejects(b.actor.request(42n),/reentrant actor event/);
  await Promise.resolve();
  b.emit('message',{protocol,kind:'result',id:1,get ok(){b.emit('error',Error('nested'));return true;},get value(){reads++;return 42n;}});
  await completion;assert.equal(reads,0);assert.equal(b.actor.pending,0);assert.equal(b.actor.pendingBytes,0);assert.equal(b.terminations(),1);
});
test('mutable includes cannot widen mode or alter placement rejection',()=>{
  const original=Array.prototype.includes;
  let invalid=false,placement=false;
  try{
    Array.prototype.includes=()=>true;
    try{createWorkerActorClient({worker:{postMessage(){},terminate(){},on(){}},moduleUrl:'file:///unused.mjs',mode:'bad'});}catch(e){invalid=/invalid entrypoint/.test(e.message);}
    try{rejectUnsupportedWorkerPlacement({maxParallelism:2});}catch(e){placement=/elastic actor scheduling/.test(e.message);}
  }finally{Array.prototype.includes=original;}
  assert.equal(invalid,true);assert.equal(placement,true);
});
const hook='__atto_response_fence_test_359';
function endpoint(guest,afterPost=()=>{}){
  let listener;const frames=[];
  globalThis[hook]=guest;
  installWorkerActorEndpoint({subscribe(f){listener=f;},post(frame){frames.push(frame);afterPost(frame);}});
  const send=frame=>listener(frame);
  const url='data:text/javascript,'+encodeURIComponent('export function receive(v,self){return globalThis.'+hook+'(v,self)}');
  send({protocol,kind:'init',moduleUrl:url,exportName:'receive',mode:'handler',maxPending:2,maxPendingBytes:1024});
  return {frames,send};
}
async function until(h,kind){
  for(let i=0;i<100;i++){if(h.frames.some(f=>f.kind===kind))return;await new Promise(r=>setTimeout(r,1));}
  throw Error('endpoint did not emit '+kind);
}
test('copy-time recursive response and done cannot commit before outer copy settles',async()=>{
  let nested=0,done=0;
  const h=endpoint((v,self)=>{
    const p=new Proxy({x:1},{ownKeys(t){
      try{self.respond(99n);nested++;}catch{}
      try{self.done();done++;}catch{}
      return Reflect.ownKeys(t);
    }});
    try{self.respond(p);}catch{}
    self.respond(42n);self.done();
  });
  try{
    await until(h,'ready');h.send({protocol,kind:'deliver',id:1,reply:true,value:0});
    await until(h,'result');const result=h.frames.find(f=>f.kind==='result');
    assert.equal(nested,0);assert.equal(done,0);assert.equal(result.ok,true);assert.equal(result.value,42n);
  }finally{delete globalThis[hook];}
});
test('terminal revocation during guest error formatting suppresses late result',async()=>{
  let h;
  h=endpoint(()=>{throw {get message(){h.send(null);return 'late error';}};});
  try{
    await until(h,'ready');h.send({protocol,kind:'deliver',id:1,reply:true,value:0});
    await until(h,'fatal');await Promise.resolve();
    assert.equal(h.frames.filter(f=>f.kind==='fatal').length,1);
    assert.equal(h.frames.filter(f=>f.kind==='result').length,0);
  }finally{delete globalThis[hook];}
});

test('reserved-only receipt cannot be settled before transport handoff',async()=>{
  const a=client();a.emit('message',{protocol,kind:'ready'});await a.actor.ready;
  const pending=assert.rejects(a.actor.request(7n),/actor result before delivery/);
  let reads=0;
  a.emit('message',{protocol,kind:'result',id:1,get ok(){reads++;return true;},value:99n});
  await pending;assert.equal(reads,0);assert.equal(a.actor.pending,0);assert.equal(a.actor.pendingBytes,0);
  assert.equal(a.terminations(),1);await a.actor.close();
});
test('ambiguous result post failure does not attempt a second result',async()=>{
  const h=endpoint((v,self)=>{self.respond(42n);self.done();},f=>{
    if(f.kind==='result'&&f.ok)throw Error('transport delivered then threw');
  });
  try{
    await until(h,'ready');h.send({protocol,kind:'deliver',id:1,reply:true,value:0});
    await until(h,'fatal');assert.deepEqual(h.frames.map(f=>f.kind),['ready','result','fatal']);
    assert.equal(h.frames[1].value,42n);
  }finally{delete globalThis[hook];}
});
test('handler failure revokes self before inspecting error details',async()=>{
  let claims=0;
  const h=endpoint((v,self)=>{throw {get message(){
    try{self.respond(99n);claims++;}catch{}
    try{self.done();claims++;}catch{}
    return 'guest failed';
  }};});
  try{
    await until(h,'ready');h.send({protocol,kind:'deliver',id:1,reply:true,value:0});
    await until(h,'result');assert.equal(claims,0);assert.equal(h.frames[1].ok,false);
  }finally{delete globalThis[hook];}
});
test('endpoint invalid protocol never inspects kind',()=>{
  let send,reads=0;const frames=[];
  installWorkerActorEndpoint({subscribe(f){send=f;},post(f){frames.push(f);}});
  send({protocol:'wrong',get kind(){reads++;return 'init';}});
  assert.equal(reads,0);assert.deepEqual(frames.map(f=>f.kind),['fatal']);
});

test('postMessage lookup cannot grant dispatch authority or post after revocation',async()=>{
  for(const mode of ['forge','close','throw','nonfunction','sync','normal']){
    const callbacks=new Map();let posts=0,terminations=0;
    const worker={on(k,f){callbacks.set(k,f);},postMessage(){},terminate(){terminations++;}};
    const actor=createWorkerActorClient({worker,moduleUrl:'file:///unused.mjs',maxPending:1});
    const emit=frame=>callbacks.get('message')(frame);
    emit({protocol,kind:'ready'});await actor.ready;
    Object.defineProperty(worker,'postMessage',{configurable:true,get(){
      if(mode==='forge')emit({protocol,kind:'result',id:1,ok:true,value:99});
      if(mode==='close')void actor.close();
      if(mode==='throw')throw Error('getter failed');
      if(mode==='nonfunction')return 1;
      return function(frame){
        assert.equal(this,worker);posts++;
        if(mode==='sync')emit({protocol,kind:'result',id:frame.id,ok:true,value:42});
      };
    }});
    const attempt=actor.tryRequest(42);assert.equal(attempt.accepted,true);
    const outcome=attempt.completion.then(value=>({value}),error=>({error:error.message}));
    await Promise.resolve();
    if(mode==='normal')emit({protocol,kind:'result',id:1,ok:true,value:42});
    const result=await outcome;
    if(mode==='sync'||mode==='normal'){assert.deepEqual(result,{value:42});assert.equal(posts,1);}
    else{assert.match(result.error,/actor result before delivery|actor closed|getter failed|invalid Worker postMessage/);assert.equal(posts,0);}
    assert.equal(actor.pending,0);assert.equal(actor.pendingBytes,0);
    await actor.close();assert.equal(terminations,1);
  }
});
