import test from 'node:test';
import assert from 'node:assert/strict';
import {Mailbox} from '../src/actor-adt-mailbox-v1.mjs';
import {encode} from '../src/actor-adt-data-wire-v1.mjs';

test('terminal observation is nondestructive and absorbing across serialized histories',()=>{
 const vals=[{kind:'none'},{kind:'ok',value:42n}], lens=[7,15];
 let histories=0,steps=0,positive=0,closedLive=0;
 for(let h=0;h<9**5;h++){
  const m=new Mailbox(2,22),pending=new Map(),queued=[],tickets=[];
  let closed=false,bytes=0,code=h,wasTerminal=false;
  function observe(){
   const expected=closed&&pending.size===0&&queued.length===0&&bytes===0;
   const before=m.stats();
   assert.deepEqual(before,{reserved:pending.size,queued:queued.length,bytes,closed});
   assert.equal(m.closedAndDrained(),expected);
   assert.equal(m.closedAndDrained(),expected);
   assert.deepEqual(m.stats(),before);
   if(wasTerminal)assert(expected);
   if(expected)positive++;
   if(closed&&queued.length)closedLive++;
   wasTerminal=expected;
  }
  observe();
  for(let i=0;i<5;i++){
   const op=code%9;code=Math.floor(code/9);
   if(op<2){
    const k=op;
    if(closed||pending.size+queued.length===2||bytes+lens[k]>22)assert.throws(()=>m.reserve(encode(vals[k])));
    else{const t=m.reserve(encode(vals[k]));tickets[k]=t;pending.set(t,k);bytes+=lens[k];}
   }else if(op<6){
    const t=tickets[op%2],k=pending.get(t),commit=op<4;
    if(k===undefined||(commit&&closed))assert.throws(()=>commit?m.commit(t):m.rollback(t));
    else{if(commit){m.commit(t);queued.push(k);}else{m.rollback(t);bytes-=lens[k];}pending.delete(t);}
   }else if(op===6){
    if(queued.length){const k=queued.shift();assert.deepEqual(m.poll(),{kind:'message',value:vals[k]});bytes-=lens[k];}
    else assert.deepEqual(m.poll(),{kind:closed?'closed_drained':'open_empty'});
   }else{
    if(op===7)m.close();else assert.equal(m.abort(),queued.length);
    for(const k of pending.values())bytes-=lens[k];pending.clear();closed=true;
    if(op===8){for(const k of queued)bytes-=lens[k];queued.length=0;}
   }
   steps++;observe();
  }
  histories++;
 }
 assert.equal(histories,59049);assert.equal(steps,295245);assert(positive>0&&closedLive>0);
 console.log(`MAILBOX_TERMINAL_OBSERVATION_PASS histories=${histories} steps=${steps} terminal=${positive} closedLive=${closedLive}`);
});
