import test from 'node:test';
import assert from 'node:assert/strict';
import {ExecutionCreditBrokerV1 as B,CreditLane as L,CreditStatus as S} from '../src/execution-credit-broker-v1.mjs';
const lanes=[L.Shared,L.Private,L.Untrusted,L.Control];
test('376 admission truth table rows',()=>{
  let cases=0;
  for(let cap=1;cap<=4;cap++)for(let mask=0;mask<16;mask++){
    const used=lanes.filter(i=>mask&(1<<i)).length;if(used>cap)continue;
    for(const pending of [false,true])for(const lane of lanes){
      const b=new B(cap);
      for(const i of lanes)if(mask&(1<<i))assert.equal(b.tryAcquire(i).status,S.Ok);
      assert.equal(b.setControlPending(pending),S.Ok);
      const allow=!(mask&(1<<lane))&&used<cap&&(!pending||lane===L.Control||used+1<cap);
      const got=b.tryAcquire(lane);assert.equal(got.status,allow?S.Ok:S.Denied);
      assert.equal(got.lease!==null,allow);assert.equal(b.snapshot().used,used+Number(allow));cases++;
    }
  }
  assert.equal(cases,376);
});
test('identity, cancellation, generation and hostile inputs fail closed',()=>{
  const a=new B(1),b=new B(1);
  for(const bad of [0,5,NaN,'1',{}])assert.throws(()=>new B(bad));
  const old=a.tryAcquire(L.Shared).lease,foreign=b.tryAcquire(L.Shared).lease;
  const proxy=new Proxy({}, {get(){throw Error('must not inspect foreign receipt');}});
  for(const bad of [null,undefined,1,foreign,{...old},proxy]){
    assert.equal(a.cancel(bad),S.Denied);assert.equal(a.retire(bad,true),S.Denied);
  }
  assert.equal(a.tryAcquire(proxy).status,S.Denied);assert.equal(a.setControlPending(proxy),S.Denied);
  assert.equal(a.cancel(old),S.Ok);assert.equal(a.cancel(old),S.Denied);
  assert.equal(a.retire(old,1),S.Denied);assert.equal(a.retire(old,false),S.Denied);
  assert.equal(a.snapshot().used,1);
  assert.equal(a.setControlPending(true),S.Ok);
  assert.equal(a.tryAcquire(L.Control).status,S.Denied);
  assert.equal(a.retire(old,true),S.Ok);assert.equal(a.retire(old,true),S.Denied);
  assert.equal(a.tryAcquire(L.Private).status,S.Denied);
  assert.equal(a.retire(a.tryAcquire(L.Control).lease,true),S.Ok);
  assert.equal(a.setControlPending(false),S.Ok);
  const next=a.tryAcquire(L.Shared).lease;
  assert.equal(a.retire(old,true),S.Denied);assert.equal(a.snapshot().used,1);
  assert.equal(a.retire(next,true),S.Ok);assert.equal(b.retire(foreign,true),S.Ok);
  const lim=new B(1,2n);
  for(let i=1n;i<=2n;i++){const x=lim.tryAcquire(L.Shared).lease;assert.equal(x.epoch,i);assert.equal(lim.retire(x,true),S.Ok);}
  assert.equal(lim.tryAcquire(L.Shared).status,S.Denied);
});
function* permutations(xs){
  if(!xs.length){yield [];return;}
  for(let i=0;i<xs.length;i++)for(const tail of permutations(xs.filter((_,j)=>j!==i)))yield [xs[i],...tail];
}
test('all single-owner admission and retirement orderings',()=>{
  let admission=0,retirement=0;
  for(let cap=1;cap<=4;cap++)for(const order of permutations(lanes)){
    const b=new B(cap),leases=[];
    for(const lane of order){const got=b.tryAcquire(lane);if(got.lease)leases.push(got.lease);}
    assert.equal(leases.length,cap);assert.equal(b.snapshot().used,cap);
    for(const lease of leases)assert.equal(b.retire(lease,true),S.Ok);
    assert.equal(b.snapshot().used,0);admission++;
  }
  for(const order of permutations([0,1,2])){
    const b=new B(2),x=b.tryAcquire(L.Shared).lease,y=b.tryAcquire(L.Private).lease;
    const results=[];
    for(const op of order)if(op===2)b.cancel(x);else results.push(b.retire(x,true));
    assert.deepEqual(results.sort(),[S.Denied,S.Ok].sort());
    assert.equal(b.snapshot().used,1);assert.equal(b.retire(y,true),S.Ok);assert.equal(b.snapshot().used,0);retirement++;
  }
  assert.equal(admission,96);assert.equal(retirement,6);
  console.log('WASM_HOST_CREDIT_PASS cases=376 admission_orders=96 retirement_orders=6');
});
