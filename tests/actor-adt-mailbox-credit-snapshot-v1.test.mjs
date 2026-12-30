import test from 'node:test';
import assert from 'node:assert/strict';
import {Mailbox} from '../src/actor-adt-mailbox-v1.mjs';
import {encode} from '../src/actor-adt-data-wire-v1.mjs';

test('slot and byte snapshots conserve credits across close, abort and peer traffic',()=>{
 const values=[{kind:'none'},{kind:'ok',value:42n}];
 const frames=values.map(encode),sizes=frames.map(v=>v.byteLength);
 let histories=0,observations=0,byteLimited=0,closedLive=0;
 for(const cap of [7,15,22])for(let word=0;word<8**5;word++){
   const m=new Mailbox(2,cap),peer=new Mailbox(2,cap);
   const pending=new Map(),queue=[],tickets=[];let bytes=0,closed=false,code=word;
   function observe(){
     const before=m.stats(),s=m.resourceSnapshot();
     assert.deepEqual(s,{slotCapacity:2,freeSlots:2-pending.size-queue.length,
       byteCapacity:cap,freeBytes:cap-bytes,reserved:pending.size,queued:queue.length,bytes,
       closed,drained:closed&&pending.size===0&&queue.length===0&&bytes===0,ticketExhausted:false});
     assert.deepEqual(m.stats(),before);assert.deepEqual(m.resourceSnapshot(),s);
     if(closed&&queue.length)closedLive++;
     observations++;
   }
   observe();
   for(let step=0;step<5;step++){
     const op=code%8;code=Math.floor(code/8);
     if(op<2){
       const i=op,full=pending.size+queue.length===2||bytes+sizes[i]>cap;
       if(closed||full){
         if(!closed&&pending.size+queue.length<2&&bytes+sizes[i]>cap)byteLimited++;
         assert.throws(()=>m.reserve(frames[i]));
       }else{const t=m.reserve(frames[i]);tickets[i]=t;pending.set(t,i);bytes+=sizes[i];}
     }else if(op<4){
       const t=tickets[op%2],i=pending.get(t);
       if(closed||i===undefined)assert.throws(()=>m.commit(t));
       else{m.commit(t);pending.delete(t);queue.push(i);}
     }else if(op===4){
       const t=tickets[0],i=pending.get(t);
       if(i===undefined)assert.throws(()=>m.rollback(t));
       else{m.rollback(t);pending.delete(t);bytes-=sizes[i];}
     }else if(op===5){
       if(queue.length){const i=queue.shift();assert.deepEqual(m.poll(),{kind:'message',value:values[i]});bytes-=sizes[i];}
       else assert.deepEqual(m.poll(),{kind:closed?'closed_drained':'open_empty'});
     }else{
       if(op===6)m.close();else assert.equal(m.abort(),queue.length);
       closed=true;for(const i of pending.values())bytes-=sizes[i];pending.clear();
       if(op===7){for(const i of queue)bytes-=sizes[i];queue.length=0;}
     }
     const before=m.resourceSnapshot();
     const t=peer.reserve(frames[0]);peer.commit(t);assert.deepEqual(peer.receive(),values[0]);
     assert.deepEqual(m.resourceSnapshot(),before);observe();
   }
   histories++;
 }
 assert.equal(histories,98304);assert.equal(observations,589824);
 assert(byteLimited>0&&closedLive>0);
 console.log(`MAILBOX_CREDIT_SNAPSHOT_PASS histories=${histories} observations=${observations} byteLimited=${byteLimited} closedLive=${closedLive}`);
});
