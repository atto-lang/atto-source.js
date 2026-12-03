import test from 'node:test';
import assert from 'node:assert/strict';
import {createPhysicalReservationLedger} from '../src/physical-reservation-ledger-v1.mjs';
test('exhaustive bounded ledger lifecycle and replay',()=>{
 let histories=0,steps=0,admissions=0,refunds=0,denials=0;
 for(let word=0;word<8**5;word++){
  const l=createPhysicalReservationLedger(7n),foreign=createPhysicalReservationLedger(7n);
  const outsider=foreign.reserve(1n),receipts=[null,null],stale=[null,null],charges=[0n,0n];
  let digits=word;
  for(let d=0;d<5;d++){
   const op=digits%8;digits=Math.floor(digits/8);const i=op%2;
   if(op<4){
    const size=op<2?3n:5n;
    // A logical owner cannot discard a still-live receipt.
    if(receipts[i]===null){
     const accepted=charges[0]+charges[1]+size<=7n;
     const r=l.reserve(size);assert.equal(r!==null,accepted);
     if(accepted){receipts[i]=r;charges[i]=size;admissions++;}else denials++;
    }
   }else if(op<6){
    const expected=receipts[i]!==null;
    assert.equal(l.acknowledgeReclaim(receipts[i]),expected);
    if(expected){stale[i]=receipts[i];receipts[i]=null;charges[i]=0n;refunds++;}else denials++;
   }else{
    assert.equal(l.acknowledgeReclaim(stale[i]??outsider),false);denials++;
   }
   assert.equal(l.used,charges[0]+charges[1]);assert.equal(foreign.used,1n);steps++;
  }
  for(const r of receipts)if(r!==null)assert.equal(l.acknowledgeReclaim(r),true);
  assert.equal(l.used,0n);histories++;
 }
 assert.equal(histories,32768);assert.equal(steps,163840);
 console.log(JSON.stringify({histories,steps,admissions,refunds,denials}));
});
test('full-width charge, capacity, forged and foreign receipts',()=>{
 const max=(1n<<64n)-1n,l=createPhysicalReservationLedger(max,1),peer=createPhysicalReservationLedger(max,1);
 const r=l.reserve(max);assert.ok(r);assert.equal(l.reserve(1n),null);
 assert.equal(peer.acknowledgeReclaim(r),false);assert.equal(l.acknowledgeReclaim(Object.freeze({})),false);
 assert.equal(l.used,max);assert.equal(l.acknowledgeReclaim(r),true);assert.equal(l.acknowledgeReclaim(r),false);
 const successor=l.reserve(1n);assert.ok(successor);assert.equal(l.acknowledgeReclaim(r),false);
 assert.equal(l.used,1n);assert.equal(l.acknowledgeReclaim(successor),true);
 assert.throws(()=>l.reserve(0n),RangeError);assert.throws(()=>l.reserve(max+1n),RangeError);
});
