import test from 'node:test';
import assert from 'node:assert/strict';
import {RetirementMailbox} from '../src/actor-retirement-mailbox-v1.mjs';
import {RetirementLedger} from '../src/actor-retirement-ledger-v1.mjs';
import {encode} from '../src/actor-adt-data-wire-v1.mjs';

test('cancel request retains obligation through abort and physical completion',()=>{
 for(let i=0;i<4096;i++){
  const m=new RetirementMailbox(2,30,2),f=encode({kind:'ok',value:BigInt(i)});
  m.commit(m.reserve(f));m.commit(m.reserve(f));const h=m.dispatch().handler,t=m.launchIo(h);
  assert.equal(m.abort(),1);m.finishHandler(h);const before=m.stats();
  assert.equal(m.requestCancel(t),true);assert.equal(m.requestCancel(t),false);assert.deepEqual(m.stats(),before);assert.equal(m.tryRetire(),false);
  m.completeIo(t);assert.throws(()=>m.requestCancel(t),/obligation/);assert.throws(()=>m.completeIo(t),/obligation/);assert.equal(m.tryRetire(),false);
  m.startCallback(t);assert.equal(m.tryRetire(),false);m.finishHandler(t);assert.equal(m.tryRetire(),true);assert.throws(()=>m.requestCancel(t),/obligation/);
 }
});

test('cancel is identity-specific and normal completion needs no cancel request',()=>{
 const l=new RetirementLedger(2),other=new RetirementLedger(2),h=l.beginHandler(),foreign=other.beginHandler(),t=l.launchIo(h);
 const before=l.stats();assert.throws(()=>l.requestCancel(h),/obligation/);assert.throws(()=>l.requestCancel(foreign),/obligation/);assert.deepEqual(l.stats(),before);
 l.completeIo(t);assert.throws(()=>l.requestCancel(t),/obligation/);l.startCallback(t);l.finishHandler(t);
 const next=l.launchIo(h);assert.throws(()=>l.requestCancel(t),/obligation/);assert.equal(l.requestCancel(next),true);l.completeIo(next);l.startCallback(next);l.finishHandler(next);l.finishHandler(h);l.close();assert.equal(l.tryRetire(),true);
});
