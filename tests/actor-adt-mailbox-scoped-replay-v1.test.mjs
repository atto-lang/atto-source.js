import test from 'node:test';
import assert from 'node:assert/strict';
import {ScopedMailbox} from '../src/actor-adt-mailbox-v1.mjs';
import {encode} from '../src/actor-adt-data-wire-v1.mjs';
const value={kind:'none'},frame=encode(value);
const id=sequence=>({sender:1n,senderIncarnation:1n,sequence:BigInt(sequence),receiver:2n,receiverIncarnation:1n});
const message=(identity,v=value)=>({kind:'message',id:identity,value:v});
test('portable scope, commit FIFO, snapshot and failed replay stutter',()=>{
  const m=new ScopedMailbox(2n,1n,3,21,8);
  const mutable=id(1),a=m.reserve(mutable,frame),b=m.reserve(id(2),frame),c=m.reserve(id(3),frame);
  mutable.sequence=99n;
  assert.deepEqual(m.replayHead(),{kind:'open_empty'});
  assert.throws(()=>m.reserve(id(1),frame),/identity/);
  m.commit(b);m.rollback(c);m.commit(a);
  const before=m.stats();
  for(const wrong of [id(1),id(3),{...id(2),sender:9n},{...id(2),senderIncarnation:9n},{...id(2),receiver:9n},{...id(2),receiverIncarnation:9n}]){
    assert.throws(()=>m.replayPoll(message(wrong)),/replay/);
    assert.deepEqual(m.stats(),before);
  }
  assert.throws(()=>m.replayPoll(message(id(2),{kind:'ok',value:1n})),/replay/);
  const observed=m.replayHead(); observed.id.sequence=99n;observed.value.kind='err';
  for(const n of [2,1]){
    assert.deepEqual(m.replayPoll(message(id(n))),{kind:'message',value});
    assert.throws(()=>m.reserve(id(n),frame),/identity/);
  }
  assert.throws(()=>m.reserve(id(3),frame),/identity/);
  assert.equal(m.stats().bytes,0);
});
test('scope restart, foreign tickets, close, abort and exhaustion',()=>{
  const m=new ScopedMailbox(2n,1n,2,14,2),a=m.reserve(id(1),frame),b=m.reserve(id(2),frame);
  m.commit(a);m.close();assert.throws(()=>m.commit(b),/ticket/);
  assert.equal(m.abort(),1);assert.deepEqual(m.replayHead(),{kind:'closed_drained'});
  const replacement=new ScopedMailbox(2n,2n,1,7,1);
  assert.throws(()=>replacement.reserve(id(1),frame),/identity/);
  const fresh={...id(1),receiverIncarnation:2n},t=replacement.reserve(fresh,frame);
  assert.throws(()=>replacement.commit(a),/ticket/);
  replacement.rollback(t);assert.throws(()=>replacement.reserve(fresh,frame),/identity/);
  assert.throws(()=>replacement.reserve({...fresh,sequence:2n},frame),/budget/);
  assert.equal(replacement.stats().bytes,0);
});
test('failed admission does not burn identity; reject non-u64 and accessors',()=>{
  const m=new ScopedMailbox(2n,1n,1,7,2),a=m.reserve(id(1),frame);
  assert.throws(()=>m.reserve(id(2),frame),/full/);
  m.rollback(a);
  for(const sequence of [0n,-1n,1n<<64n,2,undefined])assert.throws(()=>m.reserve({...id(2),sequence},frame),/identity/);
  const getter={...id(2)};Object.defineProperty(getter,'sequence',{get(){throw new Error('unexpected getter');}});
  assert.throws(()=>m.reserve(getter,frame),/identity/);
  const b=m.reserve(id(2),frame);m.commit(b);
  assert.deepEqual(m.replayHead(),message(id(2)));
});
