import assert from 'node:assert/strict';
import {createPhysicalReservationLedger as create} from '../src/physical-reservation-ledger-v1.mjs';
const h=1n<<63n,m=(1n<<64n)-1n,v=[0n,1n,2n,h-1n,h,h+1n,m-1n,m];
const pairs=[[1n,1n],[1n,2n],[2n,h-1n],[h-1n,h],[h,h],[h,h+1n],[1n,m],[m,m],[h-1n,m-1n]];
let cases=0,admits=0,denies=0,physical=0,charged=0;
for(const cap of v)for(const backing of v)for(const a of pairs)for(const b of pairs)for(let order=0;order<2;order++){
 const l=create(cap,2,backing),peer=create(cap,2,backing),receipts=[null,null],sizes=[a,b];
 let u=0n,p=0n;
 for(let i=0;i<2;i++){
  const [x,y]=sizes[i],c=u+x<=cap,r=p+y<=backing,scalar=i===order;
  const t=scalar?l.reserveToken(x,y):l.reserve(x,y),ok=t!==(scalar?0n:null);
  assert.equal(ok,c&&r);
  if(ok){assert.equal(scalar?peer.acknowledgeReclaimToken(t):peer.acknowledgeReclaim(t),false);receipts[i]=[scalar,t];u+=x;p+=y;admits++;}
  else{denies++;if(c&&!r)physical++;if(!c&&r)charged++;}
  assert.deepEqual(l.usage(),{charged:u,reserved:p});assert.deepEqual(peer.usage(),{charged:0n,reserved:0n});
  assert.throws(()=>l.reserve(0n,1n),RangeError);assert.throws(()=>l.reserveToken(2n,1n),RangeError);
  assert.deepEqual(l.usage(),{charged:u,reserved:p});
 }
 for(const i of [order,1-order])if(receipts[i]){
  const [scalar,t]=receipts[i],refund=()=>scalar?l.acknowledgeReclaimToken(t):l.acknowledgeReclaim(t);
  assert.equal(refund(),true);assert.equal(refund(),false);u-=sizes[i][0];p-=sizes[i][1];
  assert.deepEqual(l.usage(),{charged:u,reserved:p});
 }
 assert.deepEqual(l.usage(),{charged:0n,reserved:0n});cases++;
}
assert.deepEqual([cases,admits,denies,physical,charged],[10368,5442,15294,6910,2710]);
console.log('DUAL_U64_PASS cases=10368 admits=5442 denies=15294 physical_only=6910 charge_only=2710');
