import test from 'node:test';
import assert from 'node:assert/strict';
import {writeFile,unlink} from 'node:fs/promises';
import {DynamicI64ReadPlan as Plan} from '../src/reusable-i64-read-plan.mjs';
import {SelectableI64Channel as C} from '../src/selectable-i64-channel.mjs';
import {compileLiveSelectV1,lowerLiveSelectV1} from '../src/live-select-compiler-v1.mjs';

const channel=()=>C.rendezvous();
function send(c,value) {
  const p=new Plan();
  p.putWrite(0,c,value);
  return p.select();
}
function empty(cs) {
  for (const c of cs) assert.equal(c.pendingReaders+c.pendingWriters+c.size,0);
}

test('every three-by-three offer graph and quota agrees with a distinct-sender oracle',()=>{
  for (let mask=0;mask<512;mask++) for (let quota=1;quota<=3;quota++) {
    const cs=[channel(),channel(),channel()];
    const writers=cs.map((_,i)=>{
      const p=new Plan();
      cs.forEach((c,j)=>{ if (mask & (1<<(3*i+j))) p.putWrite(j,c,BigInt(3*i+j)); });
      return p.selectLive();
    });
    function possible(j,left,used) {
      if (!left) return true;
      if (j===3) return false;
      for (let i=0;i<3;i++) if (!(used&(1<<i)) && (mask&(1<<(3*i+j))) &&
          possible(j+1,left-1,used|(1<<i))) return true;
      return possible(j+1,left,used);
    }
    const p=new Plan();
    p.putCombination(1,cs,'quorum',quota);
    const hit=p.trySelect();
    assert.equal(!!hit,possible(0,quota,0));
    const used=new Set();
    let last=-1;
    for (const {index,value} of hit?.values??[]) {
      const i=Math.floor(Number(value)/3);
      assert(index>last && Number(value)%3===index && (mask&(1<<Number(value))));
      last=index;
      used.add(i);
    }
    assert.equal(used.size,hit?quota:0);
    writers.forEach((w,i)=>assert.equal(w.cancel(),!used.has(i)));
    empty(cs);
  }
});

test('a live replacement wakes an incomplete group without spending its only policy credit early',async()=>{
  const a=channel(), b=channel(), c=channel(), p=new Plan(), q=new Plan();
  p.putCombination(4,[a,b],'all',undefined,{limit:1n});
  const read=p.select(), first=send(a,40n);
  q.putWrite(1,c,9n);
  const second=q.selectLive();
  assert.equal(a.pendingWriters,1);
  q.putWrite(1,b,2n);
  assert.deepEqual((await read.future).values.map(v=>v.value),[40n,2n]);
  assert.equal((await first.future).kind,'written');
  assert.equal((await second.future).version,2);
  assert.equal(p.trySelect().kind,'exhausted');
  empty([a,b,c]);
});

test('a sender cannot satisfy its own group or supply two inputs',async()=>{
  const a=channel(),b=channel(),p=new Plan(),q=new Plan();
  p.putCombination(0,[a,b],'all');
  p.putWrite(1,b,9n);
  const read=p.select();
  q.putWrite(1,a,1n); q.putWrite(2,b,2n);
  const both=q.select();
  assert.equal(p.pending,1);
  b.close();
  assert.equal((await read.future).kind,'closed');
  assert.equal((await both.future).kind,'closed');
  empty([a,b]);
});

test('close and cancellation preserve unmatched sends',async()=>{
  for (const close of [true,false]) {
    const a=channel(),b=channel(),p=new Plan();
    p.putCombination(1,[a,b],'all');
    const w=send(a,0n), r=p.select();
    if (close) b.close(); else r.cancel();
    assert.equal((await r.future).kind,close?'exhausted':'cancelled');
    p.put(1,a);
    assert.equal(p.trySelect().value,0n);
    assert.equal((await w.future).kind,'written');
    empty([a,b]);
  }
});

for (const [word,mode,projection] of [
  ['when','all','x + y'],
  ['upon','quorum=2','x + y'],
  ['case','any','{ if selected(x) then return x + 2; fi return 0; }']
]) test('compiled '+word+' '+mode,async()=>{
  const source=`pub susp fnc main(): int {
    val Channel<int> a = Channel.new<int>(0);
    val Channel<int> b = Channel.new<int>(0);
    val SelectPlan<int> p = SelectPlan.new<int>();
    const Future<int> r = select<int> { ${word}<${mode}>(a >> val x,b >> val y) -> ${projection}; };
    p.put_write(1,a,40);
    const Future<Selection<int>> f = select from p;
    ${mode==='any'?'':'writech b,2;'}
    await f;
    const int result = await r;
    return result;
  }`;
  assert.throws(()=>lowerLiveSelectV1(source,{rendezvous:true}),/unbuffered compound group/);
  const path=new URL('./.group-'+process.pid+'-'+word+'.mjs',import.meta.url);
  await writeFile(path,compileLiveSelectV1(source),{flag:'wx'});
  try { assert.equal(await (await import(path)).main(),42n); }
  finally { await unlink(path); }
});

test('64 inputs commit once and preserve ordinal order',async()=>{
  const cs=Array.from({length:64},channel), p=new Plan();
  p.putCombination(0,cs,'all');
  const writers=cs.map((c,i)=>send(c,BigInt(i)));
  const result=p.trySelect();
  assert.deepEqual(result.values,cs.map((_,index)=>({index,value:BigInt(index)})));
  for (const w of writers) assert.equal((await w.future).kind,'written');
  empty(cs);
});

test('loser cleanup sees all three participants terminal',async t=>{
  const a=channel(),b=channel(),p=new Plan(),q=new Plan();
  let before;
  const clear=globalThis.clearTimeout;
  t.mock.method(globalThis,'clearTimeout',handle=>{
    clear(handle);
    before=[p.pending,q.pending,first.cancel(),second.cancel(),read.cancel()];
  });
  q.putWrite(1,a,0n);
  q.putDeadline(2,BigInt(Math.floor(performance.now()))+60000n);
  const first=q.select();
  p.putCombination(1,[a,b],'all');
  const read=p.select();
  const other=new Plan();
  const second=other.selectLive();
  other.putWrite(2,b,42n);
  assert.deepEqual(before,[0,0,false,false,false]);
  assert.equal((await read.future).values[1].value,42n);
  assert.equal((await first.future).kind,'written');
  assert.equal((await second.future).kind,'written');
  empty([a,b]);
});

test('a partial quorum leaves unused offers available',()=>{
  const cs=[channel(),channel(),channel()], p=new Plan();
  const writers=cs.map((c,i)=>send(c,BigInt(i)));
  p.putCombination(0,cs,'quorum',2);
  assert.deepEqual(p.trySelect().values.map(v=>v.index),[0,1]);
  assert.equal(cs[2].pendingWriters,1);
  assert.equal(writers[2].cancel(),true);
  empty(cs);
});

test('all 144 mixed storage, readiness and quorum masks preserve unmatched inputs',()=>{
  for (let queues=1;queues<7;queues++) for (let ready=0;ready<8;ready++)
    for (let quota=1;quota<=3;quota++) {
      const cs=[0,1,2].map(i=>queues&(1<<i)?new C(1):channel());
      const offers=[],available=[];
      cs.forEach((c,i)=>{
        if (!(ready&(1<<i))) return;
        available.push(i);
        if (c.capacity) assert(c.tryWrite(BigInt(i)));
        else offers[i]=send(c,BigInt(i));
      });
      const p=new Plan();
      p.putCombination(0,cs,'quorum',quota);
      const r=p.trySelect();
      const expected=available.length>=quota?available.slice(0,quota):[];
      assert.deepEqual(r?.values??[],expected.map(index=>({index,value:BigInt(index)})));
      cs.forEach((c,i)=>{
        if (offers[i]) assert.equal(offers[i].cancel(),!expected.includes(i));
        else assert.equal(c.size,Number(available.includes(i) && !expected.includes(i)));
        assert.equal(c.pendingReaders+c.pendingWriters,0);
      });
    }
});

test('a mixed group publishes freed capacity only after every winner detaches',async()=>{
  const a=new C(1), b=channel(), p=new Plan(), q=new Plan();
  assert(a.tryWrite(40n));
  p.putCombination(0,[a,b],'all');
  const r=p.selectLive();
  const w=q.selectLive();
  let snapshot;
  const sub=a.subscribeWritable(()=>{
    snapshot=[p.pending,q.pending,r.cancel(),w.cancel(),b.pendingWriters];
    a.tryWrite(99n);
  });
  q.putWrite(0,b,2n);
  assert.deepEqual(snapshot,[0,0,false,false,0]);
  assert.deepEqual((await r.future).values.map(x=>x.value),[40n,2n]);
  assert.equal((await w.future).kind,'written');
  sub.close();
  assert.equal(a.tryRead().value,99n);
});

test('mixed groups drain a closed queue once and leave the next sender pending',async()=>{
  const a=new C(1), b=channel(), p=new Plan();
  assert(a.tryWrite(40n));
  a.close();
  p.putCombination(0,[b,a],'all');
  const first=send(b,2n);
  assert.deepEqual(p.trySelect().values.map(x=>x.value),[2n,40n]);
  assert.equal((await first.future).kind,'written');
  const second=send(b,3n);
  assert.equal(p.trySelect().kind,'exhausted');
  assert(second.cancel());
});
