import test from 'node:test';
import assert from 'node:assert/strict';
import {SelectableI64Channel as C} from '../src/selectable-i64-channel.mjs';

test('full destination leaves source intact; successful commit preserves FIFO',()=>{
  const a=new C(2), b=new C(1);
  assert.equal(a.tryWrite(11n),true); assert.equal(a.tryWrite(22n),true);
  assert.equal(b.tryWrite(9n),true);
  assert.equal(C.tryTransferDeferred(a,b).kind,'destination_full');
  assert.equal(a.size,2); assert.equal(b.tryRead().value,9n);
  for (const v of [11n,22n]) {
    const r=C.tryTransferDeferred(a,b);
    assert.equal(r.kind,'transferred'); assert.equal(r.publish(),true);
    assert.equal(r.publish(),false); assert.equal(b.tryRead().value,v);
  }
  assert.equal(C.tryTransferDeferred(a,b).kind,'source_empty');
  assert.equal(a.size,0); assert.equal(b.size,0);
});

test('notification callbacks see both mutations only after publication',()=>{
  const a=new C(1), b=new C(1); a.tryWrite(42n);
  const calls=[];
  const w=a.subscribeWritable(()=>calls.push(['write',a.size,b.size]));
  const r=b.subscribeReadable(()=>calls.push(['read',a.size,b.size]));
  const commit=C.tryTransferDeferred(a,b);
  assert.equal(commit.kind,'transferred');
  assert.deepEqual(calls,[]); assert.equal(a.size,0); assert.equal(b.size,1);
  assert.equal(commit.publish(),true);
  assert.deepEqual(calls,[['write',0,1],['read',0,1]]);
  assert.equal(commit.publish(),false);
  assert.equal(w.close(),true); assert.equal(r.close(),true);
});

test('closed destination preserves payload; closed source drains without closing sink',()=>{
  const a=new C(1), b=new C(1); a.tryWrite(8n); b.close();
  assert.equal(C.tryTransferDeferred(a,b).kind,'destination_closed');
  assert.equal(a.size,1);
  const c=new C(1); a.close();
  let wakes=0; const sub=a.subscribeReadable(()=>wakes++);
  assert.equal(wakes,1);
  const commit=C.tryTransferDeferred(a,c);
  assert.equal(commit.kind,'transferred'); assert.equal(wakes,1);
  commit.publish(); assert.equal(wakes,2); sub.close();
  assert.equal(c.tryRead().value,8n);
  assert.equal(C.tryTransferDeferred(a,c).kind,'source_eof');
  assert.equal(c.closed,false);
});

test('invalid endpoints fail before consumption; notification failure cannot undo commit',()=>{
  const a=new C(1), b=new C(1); a.tryWrite(7n);
  assert.throws(()=>C.tryTransferDeferred(a,a),TypeError);
  assert.throws(()=>C.tryTransferDeferred(a,{}),TypeError);
  assert.equal(a.size,1);
  const e=new Error('trusted callback failure');
  a.subscribeWritable(()=>{throw e;});
  let readWake=0; b.subscribeReadable(()=>readWake++);
  const r=C.tryTransferDeferred(a,b);
  assert.equal(r.publish(),true); assert.equal(a.notificationFailure,e);
  assert.equal(readWake,1); assert.equal(b.tryRead().value,7n);
  assert.equal(a.size,0);
});
