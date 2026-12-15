// Trusted pinned descriptor history; not a membership transition protocol.
// Public fixture signing keys. Same signed-quorum wire as Rust reference.
import assert from 'node:assert/strict';
import {createHash,createPrivateKey,createPublicKey,sign,verify} from 'node:crypto';
const domain=Buffer.alloc(16,7),value=Buffer.alloc(32,9);
const key=i=>createPrivateKey({key:Buffer.concat([Buffer.from('302e020100300506032b657004220420','hex'),Buffer.alloc(32,i)]),format:'der',type:'pkcs8'});
const pub=i=>createPublicKey(key(i));
const raw=k=>k.export({format:'der',type:'spki'}).subarray(-32);
function descriptor(ids){
 const sorted=ids.slice().sort((a,b)=>a-b);
 assert(sorted.length>=3&&sorted.length<=31&&new Set(sorted).size===sorted.length);
 const keys=new Map(sorted.map(i=>[i,pub(i)]));
 const digest=createHash('sha256').update('atto-reference-roster-v1').update(domain).update(Buffer.of(sorted.length));
 for(const i of sorted)digest.update(Buffer.alloc(16,i)).update(raw(keys.get(i)));
 return {digest:digest.digest(),keys};
}
const old=descriptor([1,2,3,4,5]),next=descriptor([4,5,6,7,8]);
const pinned=new Map([[1n,old],[2n,next]]);
function message(d,i,b,v){
 const n=Buffer.alloc(8);n.writeBigUInt64BE(b);
 return Buffer.concat([Buffer.from('atto-reference-vote-v1'),Buffer.of(2),domain,d,Buffer.alloc(16,i),n,v]);
}
function certify(version,digest,ballot,v,votes){
 const r=pinned.get(version);
 if(!r||!Buffer.isBuffer(digest)||!r.digest.equals(digest)||typeof ballot!=='bigint'||ballot<=0n||ballot>0xffffffffffffffffn||!Buffer.isBuffer(v)||v.length!==32||!Array.isArray(votes)||votes.length<3||votes.length>5)return false;
 const seen=new Set();
 for(const p of votes){
  if(!p||!r.keys.has(p.id)||seen.has(p.id)||!Buffer.isBuffer(p.sig)||p.sig.length!==64)return false;
  if(!verify(null,message(r.digest,p.id,ballot,v),r.keys.get(p.id),p.sig))return false;
  seen.add(p.id);
 }return true;
}
const ballot=0xffffffffffffffffn;
const votes=r=>[...r.keys.keys()].map(id=>({id,sig:sign(null,message(r.digest,id,ballot,value),key(id))}));
const a=votes(old),b=votes(next);
for(const [version,r,all] of [[1n,old,a],[2n,next,b]]){
 for(let mask=0;mask<32;mask++){const p=all.filter((_,i)=>mask&(1<<i));assert.equal(certify(version,r.digest,ballot,value,p),p.length>=3)}
}
assert(!certify(2n,old.digest,ballot,value,a));assert(!certify(2n,next.digest,ballot,value,a));
assert(!certify(1n,old.digest,ballot,value,[a[0],b[0],b[1]]));
assert(!certify(3n,next.digest,ballot,value,b));assert(!certify(0n,old.digest,ballot,value,a));
assert(!certify(1n,old.digest,0n,value,a));assert(!certify(1n,old.digest,ballot,Buffer.alloc(32,8),a));
assert(!certify(1n,old.digest,ballot,value,[a[0],a[0],a[2]]));
assert(certify(1n,old.digest,ballot,value,a));assert(certify(2n,next.digest,ballot,value,b));
console.log('JS_HISTORICAL_ROSTER_PASS subsets=64 negatives=8 guest_atto=0');
