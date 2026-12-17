import test from 'node:test';
import assert from 'node:assert/strict';
import {Mailbox} from '../src/actor-adt-mailbox-v1.mjs';
import {encode} from '../src/actor-adt-data-wire-v1.mjs';

// Exercise capacity one, non-power-of-two wrap, and the maximum slot budget.
test('bounded ring wraps without losing FIFO, credits or identity',()=>{
 for(const slots of [1,2,3,17,4096]){
  const m=new Mailbox(slots,slots*15),fifo=[];let serial=0;
  const push=()=>{const v={kind:'ok',value:BigInt(++serial)};const t=m.reserve(encode(v));m.commit(t);fifo.push(v);};
  for(let i=0;i<slots;i++)push();
  for(let i=0;i<32768;i++){
   assert.throws(()=>m.reserve(encode({kind:'none'})),/full/);
   const expected=fifo.shift();
   if(i%2)assert.deepEqual(m.receive(),expected);
   else assert.deepEqual(m.poll(),{kind:'message',value:expected});
   if(i%7===0){const t=m.reserve(encode({kind:'none'}));m.rollback(t);assert.throws(()=>m.commit(t),/ticket/);}
   push();
   assert.deepEqual(m.stats(),{reserved:0,queued:slots,bytes:15*slots,closed:false});
  }
  m.close();
  for(const expected of fifo)assert.deepEqual(m.poll(),{kind:'message',value:expected});
  assert.deepEqual(m.poll(),{kind:'closed_drained'});
  assert.deepEqual(m.stats(),{reserved:0,queued:0,bytes:0,closed:true});
 }
});

test('wrapped mixed-size abort refunds both queued and pending records',()=>{
 const m=new Mailbox(3,37),none=encode({kind:'none'}),ok=encode({kind:'ok',value:7n}),err=encode({kind:'err',value:'é'});
 for(let i=0;i<1000;i++){const t=m.reserve(none);m.commit(t);assert.deepEqual(m.receive(),{kind:'none'});}
 const a=m.reserve(ok),b=m.reserve(err),c=m.reserve(none);
 m.commit(b);m.commit(a);
 assert.deepEqual(m.stats(),{reserved:1,queued:2,bytes:33,closed:false});
 m.close();assert.throws(()=>m.commit(c),/closed/);
 assert.equal(m.abort(),2);assert.equal(m.abort(),0);
 assert.deepEqual(m.stats(),{reserved:0,queued:0,bytes:0,closed:true});
 assert.deepEqual(m.poll(),{kind:'closed_drained'});
 assert.equal(m.receive(),undefined);
});
