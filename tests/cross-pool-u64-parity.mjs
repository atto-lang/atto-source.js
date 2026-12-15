import assert from 'node:assert/strict';
import { createMultiPoolReservationLedger as make } from '../src/multi-pool-reservation-ledger-v1.mjs';
const M=(1n<<64n)-1n, vals=[0n,1n,M-1n,M];
let cases=0,accepted=0,denied=0,zero=0;
for(const a of vals) for(const b of vals) for(const c of vals){
 const cap=[a,b,c];
 for(let mask=0;mask<8;mask++){
  const peer=cap.map((v,i)=>mask&(1<<i)?v:0n);
  for(let code=0;code<125;code++){
   const l=make(cap,2),p=l.reserve(peer);assert.notEqual(p,null);
   let x=code;const req=cap.map(()=>{const d=x%5;x=Math.floor(x/5);return d===0?null:vals[d-1];});
   const sums=peer.map((v,i)=>v+(req[i]??0n));
   const fit=req.some(v=>v!==null)&&sums.every((v,i)=>v<=cap[i]);
   const r=l.reserve(req);assert.equal(r!==null,fit);
   if(r!==null){
    accepted++;if(sums.every((v,i)=>v===peer[i]))zero++;
    assert.deepEqual(l.snapshot(),sums);assert.equal(l.reserve([0n,0n,0n]),null);
    assert.deepEqual(l.snapshot(),sums);assert.equal(l.acknowledgeReclaim(r),true);assert.equal(l.acknowledgeReclaim(r),false);
   }else{denied++;assert.deepEqual(l.snapshot(),peer);}
   assert.deepEqual(l.snapshot(),peer);assert.equal(l.acknowledgeReclaim(p),true);assert.deepEqual(l.snapshot(),[0n,0n,0n]);cases++;
  }
 }
}
assert.deepEqual([cases,accepted,denied,zero],[64000,10136,53864,3584]);
console.log(`JS_CROSS_POOL_PASS cases=${cases} accepted=${accepted} denied=${denied} zero_admissions=${zero}`);
