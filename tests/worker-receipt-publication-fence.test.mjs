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

// MODEL_ONLY: two non-reusable receipt IDs, atomic host events. Does not prove
// production interleavings, worker authenticity, or compiler refinement.
function checkPublication(mutant="none"){
 const initial={closed:false,ready:false,entries:[0,0],published:[false,false],settled:[0,0]};
 const actions=[{k:"ready"},{k:"close"}];for(let i=0;i<2;i++)for(const k of ["reserve","publish","success","error","sendfail"])actions.push({k,i});
 const key=JSON.stringify,clone=s=>JSON.parse(key(s));
 const revoke=n=>{n.closed=true;for(let i=0;i<2;i++)if(n.entries[i]===1||n.entries[i]===2){n.entries[i]=3;n.settled[i]=3}};
 function step(s,a){const n=clone(s),i=a.i,e=s.entries[i];if(s.closed)return n;switch(a.k){
 case "ready":if(s.ready)revoke(n);else n.ready=true;break;
 case "close":revoke(n);break;
 case "reserve":if(e===0)n.entries[i]=1;break;
 case "publish":if(s.ready&&e===1){n.entries[i]=2;n.published[i]=true;}break;
 case "success":case "error":
 if(!s.ready||!(e===2||(mutant==="allow-reserved-result"&&e===1))){revoke(n);break;}
 n.entries[i]=3;n.settled[i]=a.k==="success"?1:2;break;
 case "sendfail":if(e===2){n.entries[i]=3;n.settled[i]=3;if(mutant==="refund-peer"){const peer=1-i;if(n.entries[peer]===1||n.entries[peer]===2){n.entries[peer]=3;n.settled[peer]=3;}}}break;
 }if(mutant==="terminal-leak"&&a.k==="close"&&(s.entries[0]===1||s.entries[0]===2)){n.entries[0]=s.entries[0];n.settled[0]=0;}return n;}
 function invariant(s,a,n){if(n.closed&&n.entries.some(e=>e===1||e===2))return "terminal-credit";for(let i=0;i<2;i++){if((n.settled[i]===1||n.settled[i]===2)&&!n.published[i])return "settlement-without-publication";if(s.entries[i]===3&&s.settled[i]!==n.settled[i])return "double-settlement";if(n.entries[i]===3&&n.settled[i]===0)return "orphaned-receipt";if(a.k==="sendfail"&&a.i!==i&&s.entries[i]!==n.entries[i])return "peer-isolation";if(s.closed&&key(s)!==key(n))return "terminal-revival";}return null;}
 const q=[{s:initial,t:[]}],seen=new Set([key(initial)]);let transitions=0,changes=0;for(let i=0;i<q.length;i++)for(const a of actions){let {s,t}=q[i],n=step(s,a);transitions++;const v=invariant(s,a,n);if(v)return {mutant,violation:v,trace:[...t,a],states:seen.size,transitions};const k=key(n);if(k!==key(s))changes++;if(!seen.has(k)){seen.add(k);q.push({s:n,t:[...t,a]});}}return {mutant,states:seen.size,transitions,changes,violation:null};
}
test('bounded publication model and three mutation counterexamples',()=>{
  assert.deepEqual(checkPublication(),{"mutant":"none","states":69,"transitions":828,"changes":280,"violation":null});
  const mutants=["allow-reserved-result","refund-peer","terminal-leak"].map(checkPublication);
  assert.deepEqual(mutants.map(x=>x.violation),["settlement-without-publication","peer-isolation","terminal-credit"]);
});
