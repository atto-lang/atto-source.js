import test from 'node:test';
import assert from 'node:assert/strict';
import {SelectableFutureI64 as Legacy} from '../src/selectable-future-i64.mjs';
import {SelectableI64Future as Current} from '../src/selectable-i64-future.mjs';

test('legacy forged class instances, identity hooks and proxies cannot consume authority',()=>{
 const f=new Legacy({maxWaiters:1});
 const issued=f.subscribeReady(()=>{});
 const i=issued._identity();
 const constructed=new issued.constructor(i.owner,i.index,i.id);
 let calls=0;
 const fake={_identity(){calls++;throw Error('untrusted identity hook');}};
 const proxy=new Proxy(issued,{get(){calls++;throw Error('untrusted proxy');}});
 assert(f.resolve(42n));
 for(const ticket of [constructed,fake,proxy,Object.create(Object.getPrototypeOf(issued))]){
   assert.equal(f.tryCommit(ticket,{}),false);
   assert.equal(f._close(ticket,i.index,i.id),false);
 }
 assert.equal(calls,0);
 assert.equal(constructed.close(),false);
 const cell={};
 assert(f.tryCommit(issued,cell));assert.deepEqual(cell,{kind:'value',value:42n});
 assert(!f.tryCommit(issued,{}));assert.equal(f.pendingWaiters,0);
});
test('current result cell is authenticated and cannot invoke a setter or forged reset',()=>{
 const f=new Current({maxWaiters:1}),real=f.createResultCell();
 const ticket=f.subscribeReady(()=>{});
 assert(f.resolve(42n));
 let calls=0;
 const forged=Object.create(Object.getPrototypeOf(real),{reset:{value(){calls++;}},status:{set(){calls++;}}});
 const proxy=new Proxy(real,{get(){calls++;throw Error('untrusted proxy');}});
 for(const x of [forged,proxy,{}])assert.throws(()=>f.tryCommit(ticket,x),/result cell/);
 assert.equal(calls,0);assert(ticket.active);
 assert.throws(()=>Object.defineProperty(real,'reset',{value(){calls++;}}),TypeError);
 assert.throws(()=>Object.defineProperty(real,'value',{set(){calls++;}}),TypeError);
 assert(f.tryCommit(ticket,real));assert.equal(real.status,'value');assert.equal(real.value,42n);
 assert(!f.tryCommit(ticket,real));assert.equal(real.status,'pending');
 assert.equal(calls,0);
});

test('legacy result publication cannot recursively consume or replace a ticket',()=>{
 const f=new Legacy({maxWaiters:1}),s=f.subscribeReady(()=>{});
 assert(f.resolve(42n));
 let checks=0;
 const cell={set kind(k){
   assert.equal(k,'value');
   assert.equal(f.tryCommit(s,{}),false);
   assert.equal(s.close(),false);
   assert.throws(()=>f.subscribeReady(()=>{}),/publication in progress/);
   assert.equal(s.active,true);checks++;
 },set value(v){assert.equal(v,42n);checks++;}};
 assert(f.tryCommit(s,cell));assert.equal(checks,2);assert.equal(f.pendingWaiters,0);
 assert.equal(f.tryCommit(s,{}),false);
});
test('throwing legacy result publication leaves receipt available for retry',()=>{
 const f=new Legacy({maxWaiters:1}),s=f.subscribeReady(()=>{});
 assert(f.resolve(42n));
 const bad={set kind(k){assert.equal(k,'value');},set value(v){throw Error('projection fault');}};
 assert.throws(()=>f.tryCommit(s,bad),/projection fault/);
 assert.equal(s.active,true);assert.equal(f.pendingWaiters,1);
 const good={};assert(f.tryCommit(s,good));assert.deepEqual(good,{kind:'value',value:42n});
 assert.equal(f.pendingWaiters,0);
});
