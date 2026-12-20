import test from 'node:test';
import assert from 'node:assert/strict';
import {ReusableI64ReadPlan as Plan, DynamicI64ReadPlan as Dynamic} from '../src/reusable-i64-read-plan.mjs';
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
