import assert from 'node:assert/strict';
import {ErrorOccurrences as Arena} from '../runtime/error-occurrence-reclamation-v1.mjs';
const finish=(a,t)=>{assert(a.claim(t));assert(!a.discharge(t,false));assert(a.discharge(t,true));};
let configurations=0;
for(let mask=0;mask<8;mask++)for(let order=0;order<64;order++){
  const p=[0,1,2].map(i=>(order>>(2*i))&3);if(p.reduce((s,i)=>s|(1<<i),0)!==7)continue;
  const a=new Arena(),t=a.issue(0n),ls=[0,1,2].map(i=>mask&(1<<i)?a.pin(t):null);
  finish(a,t);assert(a.retire(t));assert.equal(a.pin(t),null);
  let remaining=mask;const check=()=>{assert.equal(a.occupied(),Number(remaining!==0));assert.equal(a.liveCells(),a.occupied());};check();
  for(const i of p)if(ls[i]){assert.equal(a.read(ls[i]),0n);assert(a.release(ls[i]));assert(!a.release(ls[i]));remaining&=~(1<<i);check();}
  const next=a.issue(99n);assert(next);assert(!a.claim(t));for(const l of ls)if(l)assert.equal(a.read(l),null);
  finish(a,next);assert(a.retire(next));configurations++;
}
const a=new Arena(),primary=a.issue(10n),child=a.issue(20n,primary),lease=a.pin(child);
finish(a,primary);finish(a,child);assert(!a.retire(primary));assert(a.retire(child));assert(!a.retire(primary));
assert.equal(a.read(lease),20n);assert(a.release(lease));assert(a.retire(primary));assert.equal(a.occupied(),0);assert.equal(a.liveCells(),0);
const b=new Arena(10000n),foreign=new Arena(),other=foreign.issue(1n),otherLease=foreign.pin(other);let stale=null;
for(let i=0;i<10000;i++){
  const t=b.issue(BigInt(i)),first=b.pin(t);assert(b.release(first));const second=b.pin(t);
  assert.equal(b.read(first),null);assert.equal(b.read(otherLease),null);assert.equal(b.pin(other),null);if(stale)assert.equal(b.read(stale),null);
  finish(b,t);assert(b.retire(t));assert.equal(b.occupied(),1);assert.equal(b.liveCells(),1);assert.equal(b.read(second),BigInt(i));
  assert(b.release(second));assert.equal(b.occupied(),0);assert.equal(b.liveCells(),0);stale=second;
}
const bounded=new Arena(1n);for(let i=0;i<4;i++){const t=bounded.issue(BigInt(i));assert(t);finish(bounded,t);assert(bounded.retire(t));}assert.equal(bounded.issue(0n),null);
console.log(`PASS configurations=${configurations} reuse=10000`);
