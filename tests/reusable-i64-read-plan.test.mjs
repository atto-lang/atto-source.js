import test from 'node:test';
import assert from 'node:assert/strict';
import {ReusableI64ReadPlan as Plan, DynamicI64ReadPlan as Dynamic, SelectLane} from '../src/reusable-i64-read-plan.mjs';
import {SelectableI64Channel as Channel} from '../src/selectable-i64-channel.mjs';

const hit=(index,value)=>({kind:'value',index,value:BigInt(value)});
const empty=(...chs)=>{for(const c of chs)assert.equal(c.pendingReaders,0);};
test('copied descriptors, explicit Future, FAIR and exact zero/signed payloads',async()=>{
  const l=new Channel(2),r=new Channel(2),list=[l,r],p=new Plan(list);
  list.reverse();list.pop();
  assert.equal(p.trySelect(),null);empty(l,r);
  assert(l.tryWrite(0n));assert(l.tryWrite(11n));assert(r.tryWrite(-7n));assert(r.tryWrite(21n));
  const pending=p.select();
  assert.equal(p.pending,0);assert.equal(pending.cancel(),false);
  assert.deepEqual(await pending.future,hit(0,0));
  assert.deepEqual(await p.select().future,hit(1,-7));
  assert.deepEqual(await p.select().future,hit(0,11));
  assert.deepEqual(await p.select().future,hit(1,21));
  empty(l,r);
});
test('all registrations admitted before ready case consumes; failed quota is atomic',()=>{
  const l=new Channel(1),r=new Channel(1,{maxWaiters:1}),p=new Plan([l,r]);
  const occupied=r.subscribeReadable(()=>{});
  assert(l.tryWrite(42n));
  assert.throws(()=>p.select(),/capacity exhausted/);
  assert.equal(p.pending,0);assert.equal(l.size,1);assert.equal(l.pendingReaders,0);
  assert.equal(r.pendingReaders,1);assert(occupied.close());
  assert.deepEqual(p.trySelect(),hit(0,42));empty(l,r);
});
test('precommit cancel retires every waiter and does not move FAIR; postcommit cannot rollback',async()=>{
  const l=new Channel(2),r=new Channel(2),p=new Plan([l,r],1);
  const pending=p.select();
  assert.equal(p.pending,1);assert.equal(l.pendingReaders,1);assert.equal(r.pendingReaders,1);
  assert.throws(()=>p.select(),/pending capacity/);
  assert(pending.cancel());assert.equal(pending.cancel(),false);
  assert.deepEqual(await pending.future,{kind:'cancelled'});empty(l,r);
  assert(l.tryWrite(10n));assert(r.tryWrite(20n));
  const done=p.select();assert.equal(done.cancel(),false);
  assert.deepEqual(await done.future,hit(0,10));assert.equal(r.size,1);
  assert.deepEqual(await p.select().future,hit(1,20));empty(l,r);
});
test('duplicate channel aliases select once, and successive overlapping invocations use fresh cursor',async()=>{
  const ch=new Channel(4),p=new Plan([ch,ch]);
  const a=p.select(),b=p.select(),c=p.select();
  assert.equal(p.pending,3);assert.equal(ch.pendingReaders,6);
  assert(ch.tryWrite(8n));assert(ch.tryWrite(9n));assert(ch.tryWrite(10n));
  assert.deepEqual(await a.future,hit(0,8));
  assert.deepEqual(await b.future,hit(1,9));
  assert.deepEqual(await c.future,hit(0,10));
  assert.equal(p.pending,0);assert.equal(ch.size,0);empty(ch);
});
test('closed buffer drains before EOF and EOF is an explicit host receipt',async()=>{
  const ch=new Channel(1),p=new Plan([ch]);
  assert(ch.tryWrite(7n));assert(ch.close());
  assert.deepEqual(await p.select().future,hit(0,7));
  assert.deepEqual(await p.select().future,{kind:'eof',index:0});empty(ch);
});
test('invalid descriptors fail closed without invoking accessors',()=>{
  const ch=new Channel(1);
  for(const x of [[],Array(1),[{}],Array(257).fill(ch)])
    assert.throws(()=>new Plan(x));
  const a=[];Object.defineProperty(a,'0',{get(){throw Error('accessor executed');}});
  assert.throws(()=>new Plan(a),/own concrete/);
  assert.throws(()=>new Plan([ch],0));empty(ch);
});
test('bounded exhaustive five-step immediate and Future trace differential against independent queue oracle',async()=>{
  const depth=5,actions=6,traces=actions**depth;let edges=0;
  for(let trace=0;trace<traces;trace++){
    const l=new Channel(2),r=new Channel(2),p=new Plan([l,r]);
    const ch=[l,r],q=[[],[]];let next=trace,turn=0,serial=0;
    for(let step=0;step<depth;step++){
      const action=next%actions;next=Math.floor(next/actions);
      if(action<2){
        const v=BigInt(serial++);const ok=q[action].length<2;
        assert.equal(ch[action].tryWrite(v),ok);if(ok)q[action].push(v);
      }else if(action<4){
        const i=action-2;const want=q[i].length?{ok:true,eof:false,value:q[i].shift()}:{ok:false,eof:false,value:0n};
        assert.deepEqual(ch[i].tryRead(),want);
      }else{
        let winner=q[turn].length?turn:q[1-turn].length?1-turn:null;
        const want=winner===null?null:hit(winner,q[winner].shift());
        if(action===4) assert.deepEqual(p.trySelect(),want);
        else {
          const invocation=p.select();
          if(want===null){assert(invocation.cancel());assert.deepEqual(await invocation.future,{kind:'cancelled'});}
          else {assert.equal(invocation.cancel(),false);assert.deepEqual(await invocation.future,want);}
        }
        if(winner!==null)turn=1-winner;
      }
      assert.equal(l.size,q[0].length);assert.equal(r.size,q[1].length);assert.equal(p.pending,0);empty(l,r);edges++;
    }
  }
  assert.equal(edges,38880);
  console.log('READ_PLAN_HOST_ORACLE_PASS traces='+traces+' transitions='+edges);
});

// With all arms eligible, a miss or cancelled invocation cannot spend FAIR credit.
test('three-arm continuous FAIR reuse and exact payload conservation',async()=>{
  const channels=Array.from({length:3},()=>new Channel(1)),p=new Plan(channels);
  for(let round=0;round<3334;round++){
    assert.equal(p.trySelect(),null);
    const miss=p.select();assert(miss.cancel());
    assert.deepEqual(await miss.future,{kind:'cancelled'});
    empty(...channels);
    for(let i=0;i<3;i++)assert(channels[i].tryWrite(BigInt(round*3+i)));
    for(let i=0;i<3;i++){
      const got=i%2===0?p.trySelect():await p.select().future;
      assert.deepEqual(got,hit(i,round*3+i));
      assert.equal(p.pending,0);empty(...channels);
    }
    for(const c of channels)assert.equal(c.size,0);
  }
  console.log('JS_THREE_ARM_FAIR_PASS selections=10002');
});

test('256-arm distinct-channel boundary preserves FAIR and retires every registration',async()=>{
  const channels=Array.from({length:256},()=>new Channel(1));
  const p=new Plan(channels);
  const pending=p.select();assert.equal(p.pending,1);
  for(const c of channels)assert.equal(c.pendingReaders,1);
  assert(pending.cancel());assert.deepEqual(await pending.future,{kind:'cancelled'});
  empty(...channels);
  for(let i=0;i<256;i++)assert(channels[i].tryWrite(BigInt(i)));
  for(let i=0;i<256;i++)assert.deepEqual(p.trySelect(),hit(i,i));
  empty(...channels);assert.equal(p.pending,0);
});

test('removed and reused keys cannot redirect old waits or rotate the new generation', async () => {
  const p = new Dynamic(), old = new Channel(1), a = new Channel(1), b = new Channel(1);
  p.put('jobs', old);
  p.put('stop', b);
  const first = p.select();
  assert(p.remove('jobs'));
  p.put('jobs', a);
  assert.deepEqual(p.keys(), ['stop', 'jobs']);
  assert(a.tryWrite(0n));
  assert.equal(p.pending, 1);
  assert(old.tryWrite(-8n));
  assert.deepEqual(await first.future, {...hit(0,-8), key:'jobs', version:2});
  assert.equal(first.cancel(), false);
  assert(b.tryWrite(9n));
  assert.deepEqual(p.trySelect(), {...hit(0,9), key:'stop', version:4});
  assert.deepEqual(await p.select().future, {...hit(1,0), key:'jobs', version:4});
  empty(a,b,old);
});

test('overlapping aliases share FAIR credit within each generation only', async () => {
  const p = new Dynamic(), a = new Channel(2), b = new Channel(2);
  p.put(0,a);
  p.put('0',a);
  const x = p.select(), y = p.select();
  p.put(0,b);
  assert.deepEqual(p.keys(), [0,'0']);
  const z = p.select();
  assert(b.tryWrite(1n));
  assert.deepEqual(await z.future, {...hit(0,1), key:0, version:3});
  assert(a.tryWrite(2n));
  assert(a.tryWrite(3n));
  assert.deepEqual(await x.future, {...hit(0,2), key:0, version:2});
  assert.deepEqual(await y.future, {...hit(1,3), key:'0', version:2});
  assert(b.tryWrite(4n));
  assert(a.close());
  assert.deepEqual(p.trySelect(), {kind:'eof', index:1, key:'0', version:3});
  assert.deepEqual(p.trySelect(), {...hit(0,4), key:0, version:3});
  empty(a,b);
});

test('pending limit spans edits, removal to empty and cancellation', async () => {
  const p = new Dynamic(1), a = new Channel(1), b = new Channel(1);
  assert.throws(() => p.select(), /empty/);
  p.put('a',a);
  const x = p.select();
  assert(p.remove('a'));
  p.put('b',b);
  assert(b.tryWrite(5n));
  assert.throws(() => p.trySelect(), /pending capacity/);
  assert.equal(b.size,1);
  assert(x.cancel());
  assert.equal(x.cancel(),false);
  assert.deepEqual(await x.future,{kind:'cancelled'});
  assert.equal(p.pending,0);
  assert.deepEqual(p.trySelect(), {...hit(0,5), key:'b', version:3});
  assert(p.remove('b'));
  assert.throws(() => p.trySelect(), /empty/);
  empty(a,b);
});

test('invalid edits, missing keys and quota failure preserve order, cursor and version', () => {
  const p = new Dynamic(), a = new Channel(2), b = new Channel(1);
  p.put('a',a);
  p.put('b',b);
  assert(a.tryWrite(1n));
  assert.equal(p.trySelect().key,'a');
  p.keys().reverse();
  assert.equal(p.remove('absent'),false);
  for (const k of [null,{},NaN,1.2,2**53]) {
    assert.throws(() => p.put(k,a),TypeError);
    assert.throws(() => p.remove(k),TypeError);
  }
  assert.throws(() => p.put('a',Object.create(Channel.prototype)),TypeError);
  assert.deepEqual(p.keys(),['a','b']);
  assert.equal(p.version,2);
  assert(a.tryWrite(2n));
  assert(b.tryWrite(3n));
  assert.deepEqual(p.trySelect(), {...hit(1,3), key:'b', version:2});
  for(let i=2;i<256;i++) p.put(i,a);
  assert.throws(() => p.put(256,b), /256/);
  assert.equal(p.version,256);
  p.put(255,b);
  assert.equal(p.version,257);
  assert.equal(p.size,256);
  empty(a,b);
});

test('dynamic edits and probes agree with an independent ordered FIFO model', () => {
  // put A, put B, delete A, delete B, write left, write right, probe
  const traces = 7**5;
  for (let trace = 0; trace < traces; trace++) {
    const p = new Dynamic(), channels = [new Channel(2), new Channel(2)];
    const keys = [], queues = [[],[]];
    let code = trace, version = 0, cursor = 0;
    for (let step = 0; step < 5; step++) {
      const op = code % 7, key = op % 2;
      code = Math.floor(code / 7);
      if (op < 2) {
        p.put(key, channels[key]);
        if (!keys.includes(key)) keys.push(key);
        version++;
      } else if (op < 4) {
        const index = keys.indexOf(key);
        assert.equal(p.remove(key), index >= 0);
        if (index >= 0) {
          keys.splice(index,1);
          version++;
        }
      } else if (op < 6) {
        const value = BigInt(step-2);
        const room = queues[key].length < 2;
        assert.equal(channels[key].tryWrite(value),room);
        if (room) queues[key].push(value);
      } else if (keys.length) {
        let expected = null;
        for (let n = 0; n < keys.length; n++) {
          const i = (cursor+n) % keys.length, k = keys[i];
          if (!queues[k].length) continue;
          expected = {...hit(i,queues[k].shift()),key:k,version};
          cursor = (i+1) % keys.length;
          break;
        }
        assert.deepEqual(p.trySelect(),expected);
      }
      assert.equal(p.version,version);
      assert.deepEqual(p.keys(),keys);
      assert.equal(p.pending,0);
      empty(...channels);
      for (const k of [0,1]) assert.equal(channels[k].size,queues[k].length);
    }
  }
});

import {SelectableI64Future} from '../src/selectable-i64-future.mjs';

test('live waits follow removal to empty and re-add, snapshot waits stay pinned', async () => {
  const p = new Dynamic(), a = new Channel(1), b = new Channel(1);
  const live = p.selectLive();
  p.put('job',a);
  const fixed = p.select();
  assert.equal(a.pendingReaders,2);
  p.remove('job');
  assert.equal(a.pendingReaders,1);
  assert(a.tryWrite(1n));
  assert.deepEqual(await fixed.future,{...hit(0,1),key:'job',version:1});
  assert(b.tryWrite(2n));
  p.put('job',b);
  assert.equal(live.cancel(),false);
  assert.deepEqual(await live.future,{...hit(0,2),key:'job',version:3});
  empty(a,b);
});

test('failed second live admission rolls back all stages before a ready arm consumes', async () => {
  const p = new Dynamic(2), a = new Channel(2,{maxWaiters:2}), b = new Channel(1,{maxWaiters:1});
  p.put(1,a);
  const x = p.selectLive(), y = p.selectLive();
  assert(b.tryWrite(3n));
  assert.throws(() => p.put(2,b), /capacity/);
  assert.equal(p.version,1);
  assert.equal(b.pendingReaders,0);
  assert.equal(b.size,1);
  assert.equal(a.pendingReaders,2);
  assert(x.cancel());
  assert.deepEqual(await x.future,{kind:'cancelled'});
  p.put(2,b);
  assert.deepEqual(await y.future,{...hit(1,3),key:2,version:2});
  empty(a,b);
});

test('in-flight old notification cannot consume after reentrant removal', async () => {
  const a = new Channel(1), b = new Channel(1), p = new Dynamic();
  const hook = a.subscribeReadable(() => p.put('work',b));
  p.put('work',a);
  const x = p.selectLive();
  assert(a.tryWrite(11n));
  assert.equal(a.size,1);
  assert.equal(p.pending,1);
  hook.close();
  assert(b.tryWrite(12n));
  assert.equal((await x.future).value,12n);
  empty(a,b);
});

test('mixed backpressure, shutdown, timeout and I/O preserve losing effects', async () => {
  const p = new Dynamic(), out = new Channel(1), stop = new SelectableI64Future();
  assert(out.tryWrite(9n));
  p.putWrite('out',out,0n);
  p.putFuture('shutdown',stop);
  p.putDeadline('timeout',BigInt(Math.floor(performance.now()))+60000n);
  const x = p.selectLive();
  assert.equal(out.pendingWriters,1);
  assert(stop.cancel());
  assert.deepEqual(await x.future,{kind:'future_cancelled',index:1,key:'shutdown',version:3});
  assert.equal(out.pendingWriters,0);
  assert.equal(new Plan([out]).trySelect().value,9n);
  const io = new SelectableI64Future();
  p.putFuture('shutdown',io);
  assert.equal(p.trySelect().kind,'written');
  assert.equal(io.pendingWaiters,0);
  assert.equal(io.status,'pending');
  assert.equal(new Plan([out]).trySelect().value,0n);
  assert(io.fail(new Error('IO')));
  assert.equal(p.trySelect().error.message,'IO');
  p.remove('shutdown');
  out.close();
  assert.equal(p.trySelect().kind,'closed');
  assert.throws(() => p.putWrite('x',out,2n**63n),TypeError);
});

test('absolute deadline wakes once and removed timer never wins', {timeout:3000}, async t => {
  // Force stale delivery after removal without racing a five-ms wall clock.
  let now=100;
  const timers=[];
  t.mock.method(performance,'now',()=>now);
  t.mock.method(globalThis,'setTimeout',(fire,delay)=>{
    const timer={fire,delay,cancelled:false};
    timers.push(timer);
    return timer;
  });
  t.mock.method(globalThis,'clearTimeout',timer=>{ timer.cancelled=true; });
  const p = new Dynamic(), f = new SelectableI64Future();
  p.putFuture('io',f);
  const x = p.selectLive();
  p.putDeadline('late',BigInt(Math.floor(performance.now()))+5n);
  p.remove('late');
  p.putDeadline('now',BigInt(Math.floor(performance.now()))+15n);
  assert.deepEqual(timers.map(t=>[t.delay,t.cancelled]),[[5,true],[15,false]]);
  now=105;
  timers[0].fire();
  await Promise.resolve();
  assert.equal(p.pending,1);
  now=115;
  timers[1].fire();
  timers[1].fire();
  assert.deepEqual(await x.future,{kind:'timeout',index:1,key:'now',version:4});
  assert.equal(f.pendingWaiters,0);
  assert.equal(p.pending,0);
  assert.equal(x.cancel(),false);
  assert.equal(p.trySelect().kind,'timeout');
});

test('lane reserves before commit, queues once, and fences stop/restart', async () => {
  const lane = new SelectLane(1), p = new Dynamic(), a = new Channel(2), seen = [];
  const cancel = lane.park(p,r => seen.push(r.value),true);
  p.put('a',a);
  assert(a.tryWrite(7n));
  assert(a.tryWrite(8n));
  assert.equal(cancel(),false);
  assert.deepEqual(seen,[]);
  assert.throws(() => lane.park(p,()=>{}), /capacity/);
  assert.equal(a.size,1);
  assert(await lane.runOne());
  assert.equal(await lane.runOne(),false);
  assert.deepEqual(seen,[7n]);
  lane.park(p,()=>assert.fail());
  assert(lane.restart());
  assert.equal(await lane.runOne(),false);
  lane.park(p,()=>assert.fail(),true);
  assert(lane.close());
  assert(lane.retired);
  assert.equal(p.pending,0);
  empty(a);
});

test('lane retains async execution credit through failure; cancel queues exactly once', async () => {
  const lane = new SelectLane(1), p = new Dynamic();
  assert.throws(() => lane.park(p,()=>{}),/empty/);
  const cancel = lane.park(p,async r => {
    assert.equal(r.kind,'cancelled');
    assert.equal(lane.restart(),false);
    assert.equal(await lane.runOne(),false);
    throw Error('resume failed');
  },true);
  assert(cancel());
  assert.equal(cancel(),false);
  assert.equal(lane.ready,1);
  await assert.rejects(lane.runOne(),/resume failed/);
  assert(lane.restart());
});

import {Mailbox} from '../src/actor-adt-mailbox-v1.mjs';
import {encode} from '../src/actor-adt-data-wire-v1.mjs';

test('DATA reservations cannot win; losing mailbox retains exact FIFO and byte credit', async () => {
  const p = new Dynamic(), box = new Mailbox(2,30), stop = new SelectableI64Future();
  p.putFuture('stop',stop);
  p.putMailbox('data',box);
  const msg = {kind:'ok',value:-1n};
  const t = box.reserve(encode(msg));
  assert.equal(p.trySelect(),null);
  const x = p.selectLive();
  box.commit(t);
  stop.resolve(0n);
  assert.equal((await x.future).key,'stop');
  assert.equal(box.stats().bytes,15);
  assert.equal(box.pendingReaders,0);
  assert.deepEqual(p.trySelect(),{kind:'message',value:msg,key:'data',index:1,version:2});
  assert.equal(box.stats().bytes,0);
  p.remove('stop');
  const y = p.selectLive();
  box.commit(box.reserve(encode(msg)));
  assert.deepEqual((await y.future).value,msg);
  const z = p.selectLive();
  box.commit(box.reserve(encode(msg)));
  assert.equal(box.abort(),1);
  assert.equal((await z.future).kind,'closed_drained');
  assert.equal(box.pendingReaders,0);
  assert.equal(box.notificationFailure,null);
});

test('each of three continuously ready heterogeneous sources receives FAIR credit', () => {
  const p = new Dynamic(), f = new SelectableI64Future(), a = new Channel(1);
  f.resolve(0n);
  p.putFuture('io',f);
  p.put('work',a);
  p.putDeadline('timer',0n);
  for (let n=0;n<1000;n++) {
    assert(a.tryWrite(BigInt(n)));
    assert.equal(p.trySelect().key,'io');
    assert.equal(p.trySelect().value,BigInt(n));
    assert.equal(p.trySelect().key,'timer');
  }
  assert.equal(f.pendingWaiters,0);
  empty(a);
});

test('two completions coalesce scheduler wake and preserve credit across a suspended turn', async () => {
  let wakes = 0, release;
  const lane = new SelectLane(2, () => wakes++);
  const p = new Dynamic(), f = new SelectableI64Future();
  p.putFuture('done',f);
  const seen = [];
  lane.park(p,r => {
    seen.push(r.value);
    return new Promise(resolve => { release = resolve; });
  });
  lane.park(p,r => seen.push(r.value));
  f.resolve(42n);
  assert.equal(wakes,0);
  await Promise.resolve();
  assert.equal(wakes,1);
  assert.deepEqual(seen,[]);
  const turn = lane.runOne();
  assert.equal(await lane.runOne(),false);
  assert.equal(lane.restart(),false);
  release();
  assert(await turn);
  assert.equal(wakes,2);
  assert(await lane.runOne());
  assert.deepEqual(seen,[42n,42n]);
  assert.equal(lane.ready,0);
  assert.equal(f.pendingWaiters,0);
});

test('live edit churn keeps one physical slot and original cancellation authority', async () => {
  const p = new Dynamic(1), c = new Channel(1,{maxWaiters:1});
  p.put('a',c);
  const x = p.selectLive();
  for(let i=0;i<5000;i++) {
    p.put('a',c);
    assert.equal(c.pendingReaders,1);
    assert.equal(p.pending,1);
  }
  assert(x.cancel());
  assert.equal(x.cancel(),false);
  assert.deepEqual(await x.future,{kind:'cancelled'});
  empty(c);
});

test('notification during publication can replace a second live wait without reviving stale arms', async () => {
  const p = new Dynamic(2), a = new Channel(2), b = new Channel(1);
  const first = p.selectLive(), second = p.selectLive();
  assert(a.tryWrite(1n));
  assert(a.tryWrite(2n));
  assert(b.tryWrite(3n));
  const hook = a.subscribeWritable(() => {
    assert.equal(p.version,1);
    p.put('jobs',b);
  });
  p.put('jobs',a);
  assert.deepEqual(await first.future,{...hit(0,1),key:'jobs',version:1});
  assert.deepEqual(await second.future,{...hit(0,3),key:'jobs',version:2});
  assert.equal(a.notificationFailure,null);
  assert.equal(a.size,1);
  assert.equal(p.pending,0);
  hook.close();
  empty(a,b);
});
