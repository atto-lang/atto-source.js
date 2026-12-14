import test from 'node:test';
import assert from 'node:assert/strict';
import {ReusableI64ReadPlan as Plan} from '../src/reusable-i64-read-plan.mjs';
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
