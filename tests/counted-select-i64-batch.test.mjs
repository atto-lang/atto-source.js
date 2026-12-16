import test from 'node:test';
import assert from 'node:assert/strict';
import {CountedSelectI64Batch as Batch} from '../src/counted-select-i64-batch.mjs';
import {SelectExhausted} from '../src/counted-select-i64-cursor.mjs';
import {SelectableI64Channel as Channel} from '../src/selectable-i64-channel.mjs';
import {SelectableI64Future as Future} from '../src/selectable-i64-future.mjs';
test('aggregate publishes immutable exact cardinality only after retirement',async()=>{
  const a=new Channel(4);for(const v of [10n,20n,30n,40n])a.tryWrite(v);
  const b=new Batch(3,[a]);let settled=false;b.completion.then(()=>{settled=true;});
  for(let i=0;i<3;i++){
    assert.equal(b.pump(),true);await Promise.resolve();assert.equal(settled,false);
    assert.equal(b.pump(),true);await Promise.resolve();assert.equal(settled,i===2);
  }
  const result=await b.completion;assert.deepEqual(result,[10n,20n,30n]);
  assert.throws(()=>{result[0]=99n;},TypeError);
  assert.equal(a.tryRead().value,40n);assert.equal(a.pendingReaders,0);
  assert.equal(b.cancel(),false);assert.equal(b.pump(),false);
});
test('cancel detaches pending registrations without cancelling producer',async()=>{
  const f=new Future(),b=new Batch(2,[f]);
  const rejected=assert.rejects(b.completion,{name:'AbortError'});
  assert.equal(b.pump(),true);assert.equal(b.pump(),false);assert.equal(f.pendingWaiters,1);
  assert.equal(b.cancel(),true);assert.equal(f.pendingWaiters,0);await rejected;
  assert.equal(f.status,'pending');f.resolve(42n);
});
test('exhaustion and zero are distinct terminal outcomes',async()=>{
  const f=new Future();f.resolve(1n);const b=new Batch(2,[f,f]);
  const rejected=assert.rejects(b.completion,SelectExhausted);
  assert.equal(b.pump(),true);assert.equal(b.pump(),true);await rejected;
  assert.equal(f.pendingWaiters,0);
  assert.deepEqual(await new Batch(0,null).completion,[]);
});
test('notification reentry cannot cancel a committed batch',async()=>{
  const a=new Channel(1);a.tryWrite(42n);const b=new Batch(1,[a]);
  const sub=a.subscribeWritable(()=>assert.throws(()=>b.cancel(),/reentry/));
  assert.equal(b.pump(),true);assert.equal(b.pump(),true);
  assert.deepEqual(await b.completion,[42n]);assert.equal(a.notificationFailure,null);sub.close();
});

test('producer error with the same message is not counted exhaustion',async()=>{
  const f=new Future(),b=new Batch(1,[f]);
  const original=new Error('SelectExhausted');
  const rejected=assert.rejects(b.completion,e=>e===original&&!(e instanceof SelectExhausted));
  assert.equal(b.pump(),true);assert.equal(b.pump(),false);
  f.fail(original);assert.equal(b.pump(),true);await rejected;
  assert.equal(f.pendingWaiters,0);
});

test('mixed lexical projections survive Future alias retirement',async()=>{
  const a=new Channel(2),b=new Channel(1),f=new Future();
  a.tryWrite(1n);a.tryWrite(4n);b.tryWrite(3n);f.resolve(2n);
  const batch=new Batch(4,[a,f,b,a,f],'fair',[
    v=>v+10n,v=>v+20n,v=>v+30n,v=>v+40n,
    ()=>{throw new Error('retired alias');}
  ]);
  for(let i=0;i<8;i++)assert.equal(batch.pump(),true);
  assert.deepEqual(await batch.completion,[11n,22n,33n,44n]);
  assert.equal(a.pendingReaders+b.pendingReaders+f.pendingWaiters,0);
});
test('invalid projector plans reject before any registration; zero never inspects',async()=>{
  const a=new Channel(1);let invoked=false;
  const projectors=[v=>v];Object.defineProperty(projectors,0,{get(){invoked=true;return v=>v;}});
  for(const bad of [[],[null],[,],projectors])assert.throws(()=>new Batch(1,[a],'fair',bad),/projector/);
  assert.equal(invoked,false);assert.equal(a.pendingReaders,0);
  assert.deepEqual(await new Batch(0,null,'fair',projectors).completion,[]);
  assert.equal(invoked,false);
});
test('projection failure does not publish prefix or consume another message',async()=>{
  const a=new Channel(2);a.tryWrite(1n);a.tryWrite(2n);
  const batch=new Batch(2,[a],'fair',[()=>1n<<64n]);
  const rejected=assert.rejects(batch.completion,/signed i64/);
  assert.equal(batch.pump(),true);assert.equal(batch.pump(),true);await rejected;
  assert.equal(a.pendingReaders,0);assert.equal(a.tryRead().value,2n);
  assert.equal(batch.pump(),false);
});

test('late checked projection failure discards prefix, detaches every alias, preserves peers',async()=>{
  for(let round=0;round<128;round++){
    const a=new Channel(3),b=new Channel(2),f=new Future(),pending=new Future();
    a.tryWrite(7n);a.tryWrite(9n);b.tryWrite(33n);f.resolve(-(1n<<63n));
    const error=new RangeError('checked negation overflow');
    let first=0,failed=0,losers=0;
    const batch=new Batch(3,[a,f,b,f,pending],'fair',[
      v=>{first++;return v;},
      v=>{failed++;assert.equal(v,-(1n<<63n));assert.equal(a.pendingReaders+b.pendingReaders+f.pendingWaiters+pending.pendingWaiters,0);throw error;},
      v=>{losers++;return v;},v=>{losers++;return v;},v=>{losers++;return v;}
    ]);
    const rejected=assert.rejects(batch.completion,e=>e===error);
    let published=false;batch.completion.then(()=>{published=true;},()=>{});
    assert.equal(batch.pump(),true);assert.equal(batch.pump(),true);
    await Promise.resolve();assert.equal(published,false);
    assert.equal(batch.pump(),true);assert.equal(batch.pump(),true);
    await rejected;assert.equal(published,false);
    assert.deepEqual([first,failed,losers],[1,1,0]);
    assert.equal(batch.pump(),false);assert.equal(batch.cancel(),false);
    assert.equal(a.pendingReaders+b.pendingReaders+f.pendingWaiters+pending.pendingWaiters,0);
    assert.equal(pending.status,'pending');pending.resolve(42n);
    const next=new Batch(3,[a,b,pending],'fair');
    for(let i=0;i<6;i++)assert.equal(next.pump(),true);
    assert.deepEqual(await next.completion,[9n,33n,42n]);
  }
  console.log('LATE_PROJECTION_FAILURE_PASS rounds=128');
});

test('projection cannot reenter the serialized batch driver or consume peers',async()=>{
  for(let round=0;round<128;round++){
    const a=new Channel(2),peer=new Future();
    a.tryWrite(7n);a.tryWrite(9n);
    let calls=0,losers=0;
    const batch=new Batch(1,[a,peer],'first',[
      v=>{
        calls++;
        assert.equal(a.pendingReaders+peer.pendingWaiters,0);
        assert.throws(()=>batch.cancel(),/reentry/);
        assert.throws(()=>batch.pump(),/reentry/);
        return v;
      },
      v=>{losers++;return v;}
    ]);
    assert.equal(batch.pump(),true);assert.equal(batch.pump(),true);
    assert.deepEqual(await batch.completion,[7n]);
    assert.deepEqual([calls,losers],[1,0]);
    assert.equal(batch.cancel(),false);assert.equal(batch.pump(),false);
    assert.equal(a.tryRead().value,9n);
    assert.equal(peer.status,'pending');assert.equal(peer.resolve(42n),true);
    assert.equal(a.pendingReaders+peer.pendingWaiters,0);
  }
  console.log('COUNTED_PROJECTION_REENTRY_PASS rounds=128');
});
