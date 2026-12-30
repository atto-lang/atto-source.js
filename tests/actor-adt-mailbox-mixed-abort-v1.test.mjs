import test from 'node:test';
import assert from 'node:assert/strict';
import {Mailbox} from '../src/actor-adt-mailbox-v1.mjs';
import {encode} from '../src/actor-adt-data-wire-v1.mjs';

test('mixed-size typed polling and abort: 200000 histories',()=>{
 const vals=[{kind:'none'},{kind:'ok',value:-42n},{kind:'err',value:'é'}],sizes=[7,15,11],frames=vals.map(encode);
 for(const [slots,cap] of [[2,22],[3,21]])for(let start=0;start<100000;start++){
  let code=start,closed=false,accepted=0,delivered=0,discarded=0;
  const m=new Mailbox(slots,cap),tickets=[],pending=new Map(),queue=[];
  const bytes=()=>[...pending.values(),...queue].reduce((n,k)=>n+sizes[k],0);
  for(let step=0;step<5;step++){
   const op=code%10;code=Math.floor(code/10);
   if(op<=2){
    if(!closed&&pending.size+queue.length<slots&&bytes()+sizes[op]<=cap){tickets.push(m.reserve(frames[op]));pending.set(tickets.length-1,op);}
    else assert.throws(()=>m.reserve(frames[op]));
   }else if(op<=5){
    if(tickets.length){
     const index=op===4?tickets.length-1:0,act=()=>op===5?m.rollback(tickets[index]):m.commit(tickets[index]);
     if(pending.has(index)){act();const k=pending.get(index);pending.delete(index);if(op!==5){queue.push(k);accepted++;}}
     else assert.throws(act);
    }
   }else if(op===6){
    const expected=queue.length?{kind:'message',value:vals[queue.shift()]}:{kind:closed?'closed_drained':'open_empty'};
    if(expected.kind==='message')delivered++;
    assert.deepEqual(m.poll(),expected);
   }else if(op===7){m.close();closed=true;pending.clear();}
   else if(op===8){assert.equal(m.abort(),queue.length);discarded+=queue.length;closed=true;pending.clear();queue.length=0;assert.deepEqual(m.poll(),{kind:'closed_drained'});}
   else assert.throws(()=>m.reserve(Uint8Array.of(1)));
   assert.deepEqual(m.stats(),{reserved:pending.size,queued:queue.length,bytes:bytes(),closed});
   assert.equal(accepted,delivered+discarded+queue.length);
  }
 }
});
