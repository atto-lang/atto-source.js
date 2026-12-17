import test from 'node:test';
import assert from 'node:assert/strict';
import {SelectableI64Channel as C} from '../src/selectable-i64-channel.mjs';
import {createRequiredOperationScope as scope} from '../src/required-operation-scope-v1.mjs';
import {startRequiredI64Read as read,startRequiredI64Write as write} from '../src/required-i64-operation-v1.mjs';
import {startRequiredI64Pump as pump} from '../src/required-i64-pump-v1.mjs';
const tick=()=>new Promise(r=>setTimeout(r,2));
async function until(f){for(let i=0;i<500;i++){if(f())return;await tick();}throw Error('operation timeout');}

test('scope cancellation revokes pending read, write and pump without mutating queues',async()=>{
  const s=scope(),a=new C(1),b=new C(1),c=new C(1),d=new C(1);
  b.tryWrite(3n);d.tryWrite(9n);
  const r=read(s,a,'value'),w=write(s,b,4n,'join'),p=pump(s,c,d);
  await until(()=>c.pendingReaders===1&&d.pendingWriters===1);
  assert.equal(s.pending,3);assert.equal(s.requestCancel(),true);assert.equal(s.requestCancel(),false);
  assert.deepEqual(await r.completion,{kind:'cancelled'});assert.deepEqual(await w.completion,{kind:'cancelled'});
  assert.equal(p.outcome,'cancelled');assert.equal(p.retired,true);
  assert.equal(a.pendingReaders+b.pendingWriters+c.pendingReaders+d.pendingWriters,0);
  a.tryWrite(1n);c.tryWrite(2n);await tick();
  assert.equal(a.tryRead().value,1n);assert.equal(b.tryRead().value,3n);assert.equal(c.tryRead().value,2n);assert.equal(d.tryRead().value,9n);
  assert.equal((await s.seal()).failures,0);assert.equal(s.drained,true);
});
test('scope cancellation from a postcommit callback cannot retract a committed read',async()=>{
  const s=scope(),c=new C(1);c.tryWrite(42n);let op,called=false;
  const sub=c.subscribeWritable(()=>{called=true;assert.equal(op.outcome,'ok');s.requestCancel();assert.equal(op.retired,false);assert.equal(s.drained,false);});
  op=read(s,c,'value');try{assert.deepEqual(await op.completion,{kind:'ok',value:42n});assert.equal(called,true);assert.equal(s.drained,true);assert.equal(c.size,0);}
  finally{sub.close();op.cancel();}
});
test('scope cancellation from a pump notification preserves committed prefix and retires after turn',async()=>{
  const s=scope(),a=new C(2),b=new C(2);a.tryWrite(1n);a.tryWrite(2n);let op,called=false;
  const sub=b.subscribeReadable(()=>{called=true;s.requestCancel();assert.equal(op.retired,false);assert.equal(s.drained,false);});
  op=pump(s,a,b);try{await s.seal();assert.equal(called,true);assert.equal(op.outcome,'cancelled');assert.equal(op.retired,true);assert.equal(b.tryRead().value,1n);assert.equal(a.tryRead().value,2n);}
  finally{sub.close();op.cancel();}
});
test('cancelled scope refuses new read, write and pump admission',()=>{
  const s=scope(),a=new C(1),b=new C(1);s.requestCancel();
  assert.throws(()=>read(s,a),/E_SCOPE_CLOSED/);assert.throws(()=>write(s,a,1n),/E_SCOPE_CLOSED/);assert.throws(()=>pump(s,a,b),/E_SCOPE_CLOSED/);
  assert.equal(s.pending,0);assert.equal(a.pendingReaders+a.pendingWriters+b.pendingWriters,0);
});
