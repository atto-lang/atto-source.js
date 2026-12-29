import test from 'node:test';
import assert from 'node:assert/strict';
import {DynamicI64ReadPlan as Plan} from '../src/reusable-i64-read-plan.mjs';
import {SelectableI64Channel as Channel} from '../src/selectable-i64-channel.mjs';

const channels=(n=3,maxWaiters=4)=>Array.from({length:n},()=>new Channel(2,{maxWaiters}));
function empty(list){ for(const c of list) assert.equal(c.pendingReaders,0); }

test('every readiness mask through six inputs and every quorum consumes exactly its ordered subset',()=>{
  for(let n=2;n<=6;n++) for(let mask=0;mask<2**n;mask++) for(let q=1;q<=n;q++){
    const list=channels(n), p=new Plan(), ready=[];
    for(let i=0;i<n;i++) if(mask&(1<<i)){
      list[i].tryWrite(BigInt(i-2));
      ready.push({index:i,value:BigInt(i-2)});
    }
    p.putCombination('k',list,'quorum',q);
    const hit=p.trySelect();
    const chosen=ready.length>=q?ready.slice(0,q):[];
    if (!chosen.length) assert.equal(hit,null);
    else assert.deepEqual(hit.values,chosen);
    for(let i=0;i<n;i++)
      assert.equal(list[i].size,Number(Boolean(mask&(1<<i))&&!chosen.some(r=>r.index===i)));
    empty(list);
  }
});

test('group cancellation, losing group and exhausted input never consume a prefix',async()=>{
  const [a,b,c]=channels(), p=new Plan();
  a.tryWrite(1n);
  p.putCombination('both',[a,b],'all');
  const x=p.selectLive();
  assert(x.cancel());
  assert.equal((await x.future).kind,'cancelled');
  p.put('stop',c);
  const y=p.selectLive();
  c.tryWrite(2n);
  assert.equal((await y.future).key,'stop');
  p.remove('stop');
  const z=p.selectLive();
  b.close();
  assert.equal((await z.future).kind,'exhausted');
  assert.equal(a.size,1);
  empty([a,b,c]);
});

test('regrouping at capacity reuses tickets and partial admission failure preserves the old wait', async()=>{
  const [a,b,c,d]=channels(4,1), p=new Plan();
  p.putCombination('pair',[a,b],'all');
  const x=p.selectLive();
  const held=d.subscribeReadable(()=>{});
  assert.throws(()=>p.putCombination('pair',[b,c,d],'all'),/capacity/);
  assert.equal(p.version,1);
  assert.deepEqual([a,b,c,d].map(ch=>ch.pendingReaders),[1,1,0,1]);
  held.close();
  p.putCombination('pair',[b,c],'all');
  assert.equal(a.pendingReaders,0);
  a.tryWrite(7n); b.tryWrite(8n); c.tryWrite(9n);
  const r=await x.future;
  assert.equal(r.version,2);
  assert.deepEqual(r.values.map(x=>x.value),[8n,9n]);
  assert.equal(a.size,1);
  empty([a,b,c,d]);
});

test('atomic admission across two live waits and ready combination',async()=>{
  const [a,b,c]=channels(3,2), p=new Plan();
  const x=p.selectLive(), y=p.selectLive();
  const held=c.subscribeReadable(()=>{});
  for(const ch of [a,b,c]) ch.tryWrite(1n);
  assert.throws(()=>p.putCombination(1,[a,b,c],'any'),/capacity/);
  assert.deepEqual([a,b,c].map(ch=>ch.size),[1,1,1]);
  assert.equal(p.version,0);
  held.close();
  p.putCombination(1,[a,b,c],'any');
  assert.deepEqual((await Promise.all([x.future,y.future])).map(r=>r.values[0].index),[0,1]);
  assert.equal(c.size,1);
  empty([a,b,c]);
});

test('one FAIR turn per group, lifetime history survives unrelated edits',()=>{
  const [a,b,c]=channels(), p=new Plan();
  p.putCombination(1,[a,b],'all',undefined,{limit:1n});
  p.put(2,c);
  for(const ch of [a,b,c]) { ch.tryWrite(1n); ch.tryWrite(2n); }
  assert.equal(p.trySelect().key,1);
  assert.equal(p.trySelect().key,2);
  p.put(2,c);
  assert.equal(p.trySelect().key,2);
  p.remove(2);
  assert.equal(p.trySelect().kind,'exhausted');
  assert.equal(a.size,1); assert.equal(b.size,1);
  empty([a,b,c]);
});

test('rate-limited ready group wakes after the same window across unrelated edits',{timeout:3000},async()=>{
  const [a,b,c]=channels(), p=new Plan();
  p.putCombination(1,[a,b],'all',undefined,{rate:1n,period:80n});
  for(const ch of [a,b]) { ch.tryWrite(1n); ch.tryWrite(2n); }
  const start=Math.floor(performance.now());
  assert.equal(p.trySelect().key,1);
  const x=p.selectLive();
  p.put(2,c);
  assert.equal((await x.future).key,1);
  assert(Math.floor(performance.now())>=start+80);
  empty([a,b,c]);
});

test('aliases, invalid quorum, accessors and physical endpoint overflow fail before edits',()=>{
  const [a,b]=channels(), p=new Plan();
  for (const q of [0,3,1.5]) assert.throws(()=>p.putCombination(1,[a,b],'quorum',q));
  assert.throws(()=>p.putCombination(1,[a,a],'any'),/duplicate/);
  const list=[a,b];
  Object.defineProperty(list,0,{get(){throw Error('executed');}});
  assert.throws(()=>p.putCombination(1,list,'all'),/dense/);
  assert.equal(p.version,0);
  for(let i=0;i<4;i++) p.putCombination(i,channels(64),'any');
  assert.throws(()=>p.put(5,a),/physical/);
  assert.equal(p.version,4);
});

test('spent group releases every physical slot while preserving logical index',async()=>{
  const [a,b,c]=channels(3,1), p=new Plan();
  p.putCombination(10,[a,b],'all',undefined,{limit:1n});
  p.put(20,c);
  a.tryWrite(1n); b.tryWrite(2n);
  assert.equal(p.trySelect().key,10);
  const w=p.selectLive();
  empty([a,b]);
  p.put(30,a);
  assert.equal(a.pendingReaders,1);
  a.tryWrite(0n);
  assert.deepEqual(await w.future,{kind:'value',index:2,key:30,version:3,value:0n});
  empty([a,b,c]);
});

test('impossible ALL detaches after close and never reuses a retired registration',async()=>{
  const [a,b,c]=channels(3,1), p=new Plan();
  p.putCombination(1,[a,b],'all');
  p.put(2,c);
  const w=p.selectLive();
  b.close();
  empty([a,b]);
  p.put(3,a);
  assert.equal(a.pendingReaders,1);
  a.tryWrite(-1n);
  assert.equal((await w.future).key,3);
  empty([a,b,c]);
});

test('unrepresentable policy deadline fails explicitly before another ready arm consumes',()=>{
  const [a,b,c]=channels(), p=new Plan();
  p.putCombination(1,[a,b],'any',undefined,{cooldown:(1n<<63n)-1n});
  p.put(2,c);
  a.tryWrite(1n);
  assert.equal(p.trySelect().key,1);
  c.tryWrite(42n);
  const result=p.trySelect();
  assert.equal(result.kind,'failed');
  assert.match(result.error.message,/out_of_range/);
  assert.equal(c.size,1);
  assert.equal(p.pending,0);
  empty([a,b,c]);
});

test('probe never schedules, and initial policy timer rejection rolls back admission',()=>{
  const [a,b]=channels(2,1), p=new Plan(1);
  p.putCombination(1,[a,b],'any',undefined,{cooldown:10000n});
  a.tryWrite(1n);
  assert.equal(p.trySelect().key,1);
  const schedule=globalThis.setTimeout;
  let calls=0;
  try {
    globalThis.setTimeout=()=>{calls++; throw Error('timer admission denied');};
    assert.equal(p.trySelect(),null);
    p.putDeadline(2,BigInt(Math.floor(performance.now()))+10000n);
    assert.equal(p.trySelect(),null);
    assert.equal(calls,0);
    p.remove(2);
    assert.throws(()=>p.selectLive(),/timer admission denied/);
    assert.equal(calls,1);
    assert.equal(p.pending,0);
    empty([a,b]);
  } finally {globalThis.setTimeout=schedule;}
});

test('failed chunk re-arm settles the correct edited wait and detaches all readers',async()=>{
  const [a,b]=channels(),p=new Plan();
  const schedule=globalThis.setTimeout;
  let deliver;
  try {
    globalThis.setTimeout=fn=>{
      if (deliver) throw Error('chunk admission denied');
      deliver=fn;
      return 1;
    };
    p.putDeadline(1,BigInt(Math.floor(performance.now()))+5000000000n);
    p.put(2,a);
    const w=p.selectLive();
    p.put(2,b);
    deliver(); deliver();
    const r=await w.future;
    assert.equal(r.kind,'failed');
    assert.equal(r.version,3);
    assert.match(r.error.message,/chunk admission denied/);
    assert.equal(w.cancel(),false);
    assert.equal(p.pending,0);
    empty([a,b]);
  } finally {globalThis.setTimeout=schedule;}
});

test('clear failure is observable and cannot erase winner or strand siblings',async()=>{
  const [a,b]=channels(),p=new Plan();
  const schedule=globalThis.setTimeout, clear=globalThis.clearTimeout;
  try {
    globalThis.setTimeout=()=>1;
    globalThis.clearTimeout=()=>{throw Error('clear failed');};
    p.putDeadline(1,BigInt(Math.floor(performance.now()))+60000n);
    p.put(2,a); p.put(3,b);
    const w=p.selectLive();
    a.tryWrite(9n);
    assert.equal((await w.future).value,9n);
    assert.match(p.cleanupFailure.message,/clear failed/);
    assert.equal(p.pending,0);
    empty([a,b]);
  } finally { globalThis.setTimeout=schedule; globalThis.clearTimeout=clear; }
});

test('live timer staging failure preserves old wait, FIFO and cancellation handle',async()=>{
  const [a,b]=channels(2,1),p=new Plan();
  p.putCombination('pair',[a,b],'all');
  const w=p.selectLive();
  assert(a.tryWrite(6n));
  const schedule=globalThis.setTimeout;
  try {
    globalThis.setTimeout=()=>{throw Error('no timer slot');};
    assert.throws(()=>p.putDeadline('deadline',BigInt(Math.floor(performance.now()))+20000n),/no timer slot/);
  } finally {globalThis.setTimeout=schedule;}
  assert.equal(p.version,1);
  assert.equal(a.size,1);
  assert.equal(b.pendingReaders,1);
  assert(b.tryWrite(7n));
  assert.deepEqual((await w.future).values.map(x=>x.value),[6n,7n]);
  assert.equal(w.cancel(),false);
  empty([a,b]);
});

test('paused membership retains positions and releases live subscriptions atomically',async()=>{
  const [a,b,c]=channels(), p=new Plan();
  p.put(1,a); p.putCombination(2,[b,c],'all');
  const live=p.selectLive(), pinned=p.select();
  assert.ok(p.disable(2)); assert.ok(!p.disable(2)); assert.ok(p.contains(2));
  assert.equal(b.pendingReaders,1);
  assert.ok(p.disable(1)); assert.equal(p.version,4);
  assert.throws(()=>p.select(),/empty/);
  b.tryWrite(1n); c.tryWrite(2n);
  assert.equal((await pinned.future).version,2);
  empty([a,b,c]);
  b.tryWrite(3n); c.tryWrite(4n);
  assert.ok(p.enable(2)); assert.equal((await live.future).index,1);
  const wait=p.selectLive();
  assert.ok(p.clear()); assert.ok(!p.clear()); empty([a,b,c]);
  assert.ok(wait.cancel()); assert.equal(p.pending,0);
});
test('failed enable restores every live wait and leaves the version unchanged',()=>{
  const [a,b]=channels(2,1), p=new Plan();
  p.putCombination(1,[a,b],'all'); p.disable(1);
  const x=p.selectLive(),y=p.selectLive();
  assert.throws(()=>p.enable(1)); empty([a,b]); assert.equal(p.version,2);
  y.cancel(); assert.ok(p.enable(1)); x.cancel(); empty([a,b]);
});

test('one batch publication across all live waits, with rollback on the last reservation',async()=>{
  const [old,mid,last]=channels(3,2), p=new Plan();
  p.put(1,old);
  const x=p.selectLive(), y=p.selectLive();
  const block=new Plan(); block.put(1,last);
  const held=block.select();
  mid.tryWrite(99n);
  const batch=d=>{ d.clear(); d.put(2,mid); d.put(2,last); };
  assert.throws(()=>p.edit(batch));
  assert.equal(old.pendingReaders,2); assert.equal(last.pendingReaders,1);
  assert.equal(mid.pendingReaders,0); assert.equal(p.version,1);
  assert.deepEqual(p.keys(),[1]);
  held.cancel(); y.cancel();
  const snapshot=p.select();
  last.tryWrite(42n);
  assert.ok(p.edit(batch));
  const hit=await x.future;
  assert.equal(hit.version,2); assert.equal(hit.value,42n);
  assert.equal(mid.size,1);
  old.tryWrite(10n);
  assert.equal((await snapshot.future).version,1);
  empty([old,mid,last]);
});
test('editor expires on error and cannot publish reentrantly',()=>{
  const p=new Plan(), [a]=channels();
  p.put(1,a);
  let escaped;
  assert.throws(()=>p.edit(d=>{escaped=d; d.clear(); throw Error('abort');}),/abort/);
  assert.throws(()=>escaped.put(2,a),/expired/);
  assert.throws(()=>p.edit(()=>{p.clear();}),/draft/);
  assert.throws(()=>p.edit(()=>{p.selectLive();}),/inside plan edit/);
  assert.throws(()=>p.edit(()=>{p.edit(()=>{});}),/nested/);
  assert.throws(()=>p.edit(d=>{d.clear();return 1;}),/return void/);
  assert.equal(p.edit(d=>{d.remove(99);}),false);
  assert.equal(p.version,1); assert.equal(p.pending,0);
  assert.deepEqual(p.keys(),[1]);
});

test('arm handles survive pause and rollback but cannot remove a reused key',async()=>{
  const [a]=channels(), p=new Plan(), q=new Plan();
  p.put(7,a); q.put(7,a);
  const first=p.armHandle(7), pinned=p.select();
  assert.equal(p.removeArm(q.armHandle(7)),false);
  assert.equal(p.removeArm({get key(){throw Error('untrusted');}}),false);
  p.disable(7); p.enable(7);
  assert.equal(p.armHandle(7),first);
  p.edit(d=>{ d.removeArm(first); d.put(7,a); });
  assert.equal(p.removeArm(first),false);
  assert.equal(p.version,4);
  const second=p.armHandle(7);
  assert.throws(()=>p.edit(d=>{ d.put(7,a); throw Error('rollback'); }),/rollback/);
  assert.ok(p.removeArm(second));
  assert.equal(p.removeArm(second),false);
  assert.equal(p.armHandle(7),null);
  a.tryWrite(42n);
  assert.equal((await pinned.future).value,42n);
});
