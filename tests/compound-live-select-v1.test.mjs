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
