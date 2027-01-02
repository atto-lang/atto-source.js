import test from 'node:test';
import assert from 'node:assert/strict';
import {DynamicI64ReadPlan as Plan, SelectLane} from '../src/reusable-i64-read-plan.mjs';
import {SelectableI64Channel as Channel} from '../src/selectable-i64-channel.mjs';

function empty(c) {
  assert.deepEqual([c.capacity,c.size,c.pendingReaders,c.pendingWriters],[0,0,0,0]);
}

test('admission order, full signed payload and duplicate send cursor',async()=>{
  const c=Channel.rendezvous(), p=new Plan(), q=new Plan();
  assert.equal(c.tryWrite(1n),false);
  p.putWrite(1,c,-(1n<<63n));
  p.putWrite(2,c,0n);
  q.put(7,c);
  const first=p.selectLive(), second=p.selectLive();
  p.putWrite(2,c,(1n<<63n)-1n);
  assert.equal(q.trySelect().value,-(1n<<63n));
  assert.equal(first.cancel(),false);
  assert.equal(q.trySelect().value,(1n<<63n)-1n);
  assert.equal((await first.future).key,1);
  assert.equal((await second.future).key,2);
  empty(c);
});

test('a rejected multi-wait edit leaves no staged sends visible',async()=>{
  const c=Channel.rendezvous({maxWaiters:1}), p=new Plan(), q=new Plan();
  q.put(1,c);
  const r=q.select();
  const a=p.selectLive(), b=p.selectLive();
  assert.throws(()=>p.putWrite(2,c,42n),/capacity/);
  assert.equal(c.pendingWriters,0);
  assert.equal(p.version,0);
  assert.equal(b.cancel(),true);
  p.putWrite(2,c,43n);
  assert.equal((await r.future).value,43n);
  assert.equal((await a.future).kind,'written');
  empty(c);
});

test('close terminates both directions without self-pairing or a residual value',async()=>{
  for (const kind of ['read','write','both']) {
    const c=Channel.rendezvous(), p=new Plan();
    if (kind!=='write') p.put(1,c);
    if (kind!=='read') p.putWrite(2,c,0n);
    const w=p.select();
    assert.equal(p.pending,1);
    c.close();
    assert.equal((await w.future).kind,kind==='write'?'closed':'eof');
    assert.equal(w.cancel(),false);
    empty(c);
  }
});

test('both sides are terminal before a losing timer calls back into the plan',async()=>{
  const c=Channel.rendezvous(), p=new Plan(), q=new Plan();
  p.putWrite(1,c,42n);
  p.putDeadline(2,BigInt(Math.floor(performance.now()))+60000n);
  q.put(3,c);
  const clear=globalThis.clearTimeout;
  let w,observed;
  globalThis.clearTimeout=handle=>{
    clear(handle);
    observed=[p.pending,q.pending,w.cancel(),q.trySelect()];
    p.clear();
  };
  try {
    w=p.selectLive();
    const r=q.selectLive();
    assert.deepEqual(observed,[0,0,false,null]);
    assert.equal((await r.future).value,42n);
    assert.equal((await w.future).version,2);
    assert.equal(p.version,3);
    empty(c);
  } finally { globalThis.clearTimeout=clear; }
});

test('restart revokes a pending offer and suppresses stale delivery',async()=>{
  const c=Channel.rendezvous(), p=new Plan(), q=new Plan(), lane=new SelectLane();
  p.put(1,c);
  q.putWrite(2,c,1n);
  const delivered=[];
  lane.park(p,r=>delivered.push(r));
  lane.restart();
  assert.equal(q.trySelect(),null);
  lane.park(p,r=>delivered.push(r));
  assert.equal(q.trySelect().kind,'written');
  assert.equal(delivered.length,0);
  await lane.runOne();
  assert.deepEqual(delivered.map(r=>r.value),[1n]);
  lane.close();
  empty(c);
});

test('raw group probes reject unbuffered channels while plans preserve incomplete groups',()=>{
  const a=new Channel(1), b=Channel.rendezvous(), p=new Plan();
  a.tryWrite(42n);
  p.putCombination(1,[a,b],'all');
  assert.equal(p.trySelect(),null);
  assert.throws(()=>Channel.tryReadCombinationDeferred([a,b],1),/unbuffered/);
  assert.equal(a.tryRead().value,42n);
  empty(b);
});
