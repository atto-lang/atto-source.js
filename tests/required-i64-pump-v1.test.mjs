import test from 'node:test';
import assert from 'node:assert/strict';
import {SelectableI64Channel as C} from '../src/selectable-i64-channel.mjs';
import {createRequiredOperationScope as scope} from '../src/required-operation-scope-v1.mjs';
import {startRequiredI64Pump as start} from '../src/required-i64-pump-v1.mjs';
const tick=()=>new Promise(r=>setTimeout(r,2));
async function until(predicate){for(let i=0;i<500;i++){if(predicate())return;await tick();}throw Error('pump did not progress');}

test('empty source waits, full destination backpressures, EOF drains and retires',async()=>{
  const s=scope(), a=new C(2), b=new C(1);
  const p=start(s,a,b,1), done=s.seal();
  try {
    assert.equal(s.pending,1);assert.equal(p.outcome,null);
    await until(()=>a.pendingReaders===1&&b.pendingWriters===1);
    assert.equal(a.tryWrite(1n),true);assert.equal(a.tryWrite(2n),true);a.close();
    await until(()=>b.size===1&&a.pendingReaders===1&&b.pendingWriters===1);
    assert.equal(a.size,1);assert.equal(s.drained,false);
    assert.equal(b.tryRead().value,1n);
    await until(()=>p.retired);assert.equal(b.tryRead().value,2n);
    assert.equal(b.closed,false);assert.equal(p.outcome,'ok');
    assert.equal((await done).failures,0);
    assert.equal(a.pendingReaders+b.pendingWriters,0);
  } finally {p.cancel();}
});
test('cancellation before readiness revokes both subscriptions and queued work',async()=>{
  const s=scope(),a=new C(1),b=new C(1),p=start(s,a,b);
  try {
    await until(()=>a.pendingReaders===1&&b.pendingWriters===1);
    assert.equal(p.cancel(),true);assert.equal(p.cancel(),false);
    assert.equal(p.retired,true);assert.equal(a.pendingReaders+b.pendingWriters,0);
    a.tryWrite(8n);await tick();assert.equal(a.size,1);assert.equal(b.size,0);
    assert.equal((await s.seal()).failures,0);
  } finally {p.cancel();}
});
test('sink closes while source empty; pending pump fails and retires',async()=>{
  const s=scope(),a=new C(1),b=new C(1),p=start(s,a,b);
  try {
    await until(()=>a.pendingReaders===1&&b.pendingWriters===1);b.close();
    await until(()=>p.retired);const d=await s.seal();
    assert.equal(d.failures,1);assert.equal(d.firstFailure.message,'E_PUMP_DESTINATION_CLOSED');
    assert.equal(a.pendingReaders+b.pendingWriters,0);
  } finally {p.cancel();}
});
test('partial subscription failure revokes first registration and refunds quota',async()=>{
  const s=scope(1),a=new C(1),b=new C(1,{maxWaiters:1});
  const blocker=b.subscribeWritable(()=>{}),p=start(s,a,b);
  try {
    await until(()=>p.retired);assert.equal(a.pendingReaders,0);assert.equal(b.pendingWriters,1);
    assert.equal(s.pending,0);const d=await s.seal();assert.equal(d.failures,1);
  } finally {p.cancel();blocker.close();}
});
test('reentrant cancellation during postcommit notification waits for physical turn retirement',async()=>{
  const s=scope(),a=new C(2),b=new C(2);a.tryWrite(1n);a.tryWrite(2n);
  let p,observed=false;const sub=b.subscribeReadable(()=>{assert.equal(p.cancel(),true);assert.equal(p.retired,false);assert.equal(s.pending,1);observed=true;});
  p=start(s,a,b);try {
    await until(()=>p.retired);assert.equal(observed,true);assert.equal(p.outcome,'cancelled');
    assert.equal(b.tryRead().value,1n);assert.equal(a.tryRead().value,2n);assert.equal(b.size,0);
    assert.equal((await s.seal()).failures,0);
  } finally {p.cancel();sub.close();}
});
