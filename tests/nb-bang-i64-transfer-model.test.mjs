import test from 'node:test';
import assert from 'node:assert/strict';
import {SelectableI64Channel as Channel} from '../src/selectable-i64-channel.mjs';

// Exhaust finite FIFO states and ring cursor positions, not arbitrary histories.
// Trusted host only: no asynchronous pump, scheduler or Atto source claim.
const actions = [
  ['write',0,1], ['write',0,2], ['write',1,1], ['write',1,2],
  ['read',0], ['read',1], ['close',0], ['close',1],
  ['transfer',0], ['transfer',1]
];
const clone = s => JSON.parse(JSON.stringify(s));
const initial = caps => caps.map(cap => ({cap,queue:[],head:0,tail:0,closed:false}));
function enqueue(c,v) { c.queue.push(v); c.tail=(c.tail+1)%c.cap; }
function dequeue(c) { const v=c.queue.shift(); c.head=(c.head+1)%c.cap; return v; }
function model(state,[op,i,v]) {
  const s=clone(state), c=s[i], d=s[1-i];
  let outcome;
  if(op==='write') {
    outcome=!c.closed&&c.queue.length<c.cap;
    if(outcome) enqueue(c,v);
  } else if(op==='read') {
    outcome=c.queue.length?{ok:true,eof:false,value:dequeue(c)}:{ok:false,eof:c.closed,value:0};
  } else if(op==='close') {
    outcome=!c.closed; c.closed=true;
  } else if(!c.queue.length&&c.closed) outcome='source_eof';
  else if(d.closed) outcome='destination_closed';
  else if(!c.queue.length) outcome='source_empty';
  else if(d.queue.length===d.cap) outcome='destination_full';
  else { enqueue(d,dequeue(c)); outcome='transferred'; }
  return {state:s,outcome};
}
function actual(channels,[op,i,v]) {
  const c=channels[i],d=channels[1-i];
  if(op==='write') return c.tryWrite(BigInt(v));
  if(op==='read') {const r=c.tryRead(); return {...r,value:Number(r.value)};}
  if(op==='close') return c.close();
  const r=Channel.tryTransferDeferred(c,d);
  if(r.kind==='transferred') {
    assert.equal(r.publish(),true); assert.equal(r.publish(),false);
  } else assert.equal(Object.hasOwn(r,'publish'),false);
  return r.kind;
}
function replay(caps,trace) {
  const cs=caps.map(c=>new Channel(c,{maxWaiters:1}));
  let s=initial(caps);
  for(const a of trace) {
    const n=model(s,a);
    assert.deepEqual(actual(cs,a),n.outcome,JSON.stringify(trace));
    s=n.state;
    for(let i=0;i<2;i++) {
      assert.equal(cs[i].size,s[i].queue.length);
      assert.equal(cs[i].closed,s[i].closed);
    }
  }
  return cs;
}
function explore(caps) {
  const first=initial(caps), queue=[{s:first,trace:[]}], seen=new Set([JSON.stringify(first)]);
  let edges=0;
  for(let q=0;q<queue.length;q++) {
    const {s,trace}=queue[q];
    // Inspect actual FIFO contents without perturbing the successor replay.
    const cs=replay(caps,trace);
    for(let i=0;i<2;i++) {
      const values=[];
      for(let k=0;k<s[i].queue.length;k++) {
        const r=cs[i].tryRead(); assert.equal(r.ok,true); values.push(Number(r.value));
      }
      assert.deepEqual(values,s[i].queue);
      assert.deepEqual(cs[i].tryRead(),{ok:false,eof:s[i].closed,value:0n});
    }
    for(const a of actions) {
      const n=model(s,a), path=[...trace,a], key=JSON.stringify(n.state);
      replay(caps,path); edges++;
      if(!seen.has(key)) {seen.add(key);queue.push({s:n.state,trace:path});}
    }
  }
  return {caps,states:seen.size,edges};
}

test('bounded real channel transfer refines FIFO model across all reachable cursor states',()=>{
  const results=[[1,1],[1,2],[2,1],[2,2]].map(explore);
  assert.deepEqual(results.map(x=>x.states),[36,168,168,784]);
  assert.ok(results.every(x=>x.edges===10*x.states));
  console.log(JSON.stringify(results));
});
