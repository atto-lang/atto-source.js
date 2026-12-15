import test from 'node:test';
import assert from 'node:assert/strict';
import {Mailbox} from '../src/actor-adt-mailbox-v1.mjs';
import {encode,decode,decodeWithExtent} from '../src/actor-adt-data-wire-v1.mjs';

test('decoded extent and value share one owned snapshot',()=>{
 const values=[{kind:'none'},{kind:'ok',value:-(1n<<63n)},{kind:'ok',value:(1n<<63n)-1n},{kind:'err',value:'é'.repeat(128)},{kind:'err',value:'😀'.repeat(64)},{kind:'err',value:''}];
 for(const value of values){
  const wire=encode(value),storage=new Uint8Array(wire.length+13);
  storage.set(wire,5);const view=storage.subarray(5,5+wire.length);
  const decoded=decodeWithExtent(view);
  assert.deepEqual(decoded,{length:wire.length,value});assert.deepEqual(decode(view),value);
  const m=new Mailbox(1,wire.length);const ticket=m.reserve(view);
  assert.deepEqual(m.stats(),{reserved:1,queued:0,bytes:wire.length,closed:false});
  storage.fill(0);assert.deepEqual(decoded.value,value);
  m.commit(ticket);assert.deepEqual(m.poll(),{kind:'message',value});assert.equal(m.stats().bytes,0);
 }
});

test('single-copy admission retains full-capacity and validation semantics',()=>{
 const m=new Mailbox(4096,4096*265),value={kind:'err',value:'é'.repeat(128)},wire=encode(value);
 assert.equal(wire.length,265);
 for(let i=0;i<4096;i++)m.commit(m.reserve(wire));
 assert.equal(m.closedAndDrained(),false);
 const full=m.stats();assert.deepEqual(full,{reserved:0,queued:4096,bytes:1085440,closed:false});
 assert.throws(()=>m.reserve(wire),/full/);assert.throws(()=>m.reserve(new Uint8Array(6)),/invalid ADT DATA wire/);
 assert.deepEqual(m.stats(),full);
 for(let i=0;i<2048;i++)assert.deepEqual(m.poll(),{kind:'message',value});
 for(let i=0;i<2048;i++)m.commit(m.reserve(wire));
 assert.deepEqual(m.stats(),full);m.close();assert.equal(m.closedAndDrained(),false);assert.equal(m.abort(),4096);
 assert.equal(m.closedAndDrained(),true);
 assert.deepEqual(m.stats(),{reserved:0,queued:0,bytes:0,closed:true});
});
