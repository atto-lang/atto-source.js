import test from 'node:test';
import assert from 'node:assert/strict';
import {SelectableI64Channel as C} from '../src/selectable-i64-channel.mjs';

test('recycled read slot cannot overtake older waiter at transfer publication',()=>{
  const source=new C(1),sink=new C(1,{maxWaiters:3}),order=[];
  const first=sink.subscribeReadable(()=>order.push('first'));
  const older=sink.subscribeReadable(()=>order.push('older'));
  first.close();const younger=sink.subscribeReadable(()=>order.push('younger'));
  source.tryWrite(42n);const receipt=C.tryTransferDeferred(source,sink);
  assert.equal(receipt.kind,'transferred');assert.deepEqual(order,[]);
  receipt.publish();assert.deepEqual(order,['older','younger']);
  older.close();younger.close();assert.equal(sink.tryRead().value,42n);
});
test('recycled write slot cannot overtake older waiter after source transfer',()=>{
  const source=new C(1,{maxWaiters:3}),sink=new C(1),order=[];
  source.tryWrite(42n);
  const first=source.subscribeWritable(()=>order.push('first'));
  const older=source.subscribeWritable(()=>order.push('older'));
  first.close();const younger=source.subscribeWritable(()=>order.push('younger'));
  const receipt=C.tryTransferDeferred(source,sink);assert.deepEqual(order,[]);
  receipt.publish();assert.deepEqual(order,['older','younger']);
  older.close();younger.close();assert.equal(sink.tryRead().value,42n);
});
test('closed endpoint notification remains ordered after repeated slot reuse',()=>{
  const c=new C(1,{maxWaiters:3}),order=[];
  const first=c.subscribeReadable(()=>order.push(1));
  const second=c.subscribeReadable(()=>order.push(2));
  const third=c.subscribeReadable(()=>order.push(3));
  first.close();const fourth=c.subscribeReadable(()=>order.push(4));
  third.close();const fifth=c.subscribeReadable(()=>order.push(5));
  c.close();assert.deepEqual(order,[2,4,5]);
  second.close();fourth.close();fifth.close();
});
