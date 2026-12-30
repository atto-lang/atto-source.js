import assert from 'node:assert/strict';
import test from 'node:test';
import {createPhysicalReservationLedger as create} from '../src/physical-reservation-ledger-v1.mjs';
const max=(1n<<64n)-1n;
function usage(l,c,p){assert.equal(l.used,c);assert.equal(l.reserved,p);assert.deepEqual(l.usage(),{charged:c,reserved:p});}
test('dual budgets, mixed object/token receipts and exactly-once refunds',()=>{
 let cases=0,admitted=0;
 for(let cap=1n;cap<=6n;cap++)for(let phys=1n;phys<=8n;phys++)
 for(let a=1n;a<=4n;a++)for(let p=a;p<=5n;p++)for(let b=1n;b<=4n;b++)for(let q=b;q<=5n;q++){
  const l=create(cap,2,phys),r=l.reserve(a,p),first=a<=cap&&p<=phys;
  assert.equal(r!==null,first);
  const t=l.reserveToken(b,q),second=b<=cap-(first?a:0n)&&q<=phys-(first?p:0n);
  assert.equal(t!==0n,second);usage(l,(first?a:0n)+(second?b:0n),(first?p:0n)+(second?q:0n));
  if(r!==null){assert.equal(l.acknowledgeReclaim(r),true);assert.equal(l.acknowledgeReclaim(r),false);admitted++;}
  if(t!==0n){assert.equal(l.acknowledgeReclaimToken(t),true);assert.equal(l.acknowledgeReclaimToken(t),false);admitted++;}
  usage(l,0n,0n);cases++;
 }
 assert.equal(cases,9408);assert.equal(admitted,7766);
 console.log(`JS_DUAL_LEDGER_PASS cases=${cases} admitted=${admitted}`);
});
test('u64 boundaries, foreign receipts, stale tokens and legacy defaults',()=>{
 const l=create(max,2,max),foreign=create(max,2,max);
 const r=l.reserve(max-1n,max);assert.ok(r);assert.equal(l.reserveToken(1n,1n),0n);usage(l,max-1n,max);
 assert.equal(foreign.acknowledgeReclaim(r),false);assert.equal(l.acknowledgeReclaim(r),true);usage(l,0n,0n);
 const t=l.reserveToken(max,max);assert.ok(t);assert.equal(foreign.acknowledgeReclaimToken(t),false);usage(l,max,max);
 assert.equal(l.acknowledgeReclaimToken(t),true);const next=l.reserveToken(max,max);assert.notEqual(next,t);assert.equal(l.acknowledgeReclaimToken(t),false);usage(l,max,max);
 assert.equal(l.acknowledgeReclaimToken(next),true);usage(l,0n,0n);
 for(const [charge,reserved] of [[0n,1n],[2n,1n],[1n,max+1n],[1n,1],[1n,-1n]]){
  assert.throws(()=>l.reserve(charge,reserved),RangeError);assert.throws(()=>l.reserveToken(charge,reserved),RangeError);usage(l,0n,0n);
 }
 for(const cap of [-1n,max+1n,1,null])assert.throws(()=>create(1n,2,cap),RangeError);
 const old=create(7n);const a=old.reserve(3n),b=old.reserveToken(4n);assert.ok(a&&b);usage(old,7n,7n);assert.equal(old.reserve(1n),null);assert.equal(old.acknowledgeReclaim(a),true);assert.equal(old.acknowledgeReclaimToken(b),true);usage(old,0n,0n);
});
