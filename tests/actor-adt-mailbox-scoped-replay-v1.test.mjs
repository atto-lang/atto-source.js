import test from 'node:test';
import assert from 'node:assert/strict';
import {ScopedMailbox,ScopedReplayScheduler} from '../src/actor-adt-mailbox-v1.mjs';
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

test('descriptor traps cannot mutate scoped mailbox during validation',()=>{
  const m=new ScopedMailbox(2n,1n,2,14,4);
  const a=m.reserve(id(1),frame),b=m.reserve(id(2),frame);
  m.commit(a);
  const before=m.stats();
  let attempted=0;
  const hostile=new Proxy(message(id(2)),{
    getOwnPropertyDescriptor(target,key){
      if(key==='kind'){
        for(const mutate of [
          ()=>m.replayPoll(message(id(1))),()=>m.commit(b),()=>m.rollback(b),
          ()=>m.reserve(id(3),frame),()=>m.close(),()=>m.abort()
        ]){
          assert.throws(mutate,/reentrant/);attempted++;
        }
      }
      return Reflect.getOwnPropertyDescriptor(target,key);
    }
  });
  assert.throws(()=>m.replayPoll(hostile),/replay/);
  assert.equal(attempted,6);
  assert.deepEqual(m.stats(),before);
  assert.deepEqual(m.replayHead(),message(id(1)));
  const reserveTrap=new Proxy(id(3),{
    getOwnPropertyDescriptor(target,key){
      if(key==='sender')m.abort();
      return Reflect.getOwnPropertyDescriptor(target,key);
    }
  });
  assert.throws(()=>m.reserve(reserveTrap,frame),/reentrant/);
  assert.deepEqual(m.stats(),before);
  // A thrown trap must release the guard but not consume a message.
  m.commit(b);
  assert.deepEqual(m.replayPoll(message(id(1))),{kind:'message',value});
  assert.deepEqual(m.replayPoll(message(id(2))),{kind:'message',value});
  assert.equal(m.stats().bytes,0);
});

test('exclusive schedule gates derive complete canonical eligible sets and reject divergence',()=>{
  const a=id(1),b={...id(2),receiver:3n},c=id(3);
  const scope=(receiver,ids,commit=true)=>({receiver,incarnation:1n,slots:2,capacity:14,budget:3,
    records:ids.map(id=>({id,frame,commit}))});
  const session=()=>new ScopedReplayScheduler([scope(3n,[b]),scope(2n,[a,c])],3);
  for(const order of [[a,b,c],[a,c,b],[b,a,c]]){
    const s=session();let left=[a,c],right=[b];
    for(const [i,selected] of order.entries()){
      const enabled=[left[0],right[0]].filter(Boolean).sort((x,y)=>x.sequence<y.sequence?-1:1);
      assert.deepEqual(s.enabled(),enabled);
      assert.deepEqual(s.step(i,enabled,selected,value),{kind:'message',value});
      if(selected.receiver===2n)left.shift();else right.shift();
    }
    s.finish();assert.equal(s.consumed(),3);assert.throws(()=>s.finish(),/finished/);
  }
  for(const [ordinal,set,chosen,v] of [[1,[a,b],a,value],[0,[a],a,value],[0,[b,a],a,value],
    [0,[a,a],a,value],[0,[a,b],c,value],[0,[a,b],a,{kind:'ok',value:1n}]]){
    const s=session();assert.throws(()=>s.step(ordinal,set,chosen,v),/divergence/);
    assert.equal(s.consumed(),0);assert.throws(()=>s.step(0,[a,b],a,value),/poisoned/);
    assert.throws(()=>s.finish(),/poisoned/);
  }
  const s=session();
  const trap=new Proxy(a,{getOwnPropertyDescriptor(target,k){
    assert.throws(()=>s.finish(),/reentrant/);
    assert.throws(()=>s.step(0,[a,b],a,value),/reentrant/);
    return Reflect.getOwnPropertyDescriptor(target,k);
  }});
  assert.deepEqual(s.step(0,[a,b],trap,value),{kind:'message',value});
  assert.throws(()=>s.finish(),/divergence/);
  assert.throws(()=>new ScopedReplayScheduler([scope(2n,[a],false)],0).finish(),/divergence/);
  assert.throws(()=>new ScopedReplayScheduler([scope(2n,[a]),scope(2n,[c])],2),/scope/);
});
