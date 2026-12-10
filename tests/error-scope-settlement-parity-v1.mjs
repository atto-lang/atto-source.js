import assert from 'node:assert/strict';
import {ErrorRootArena} from '../runtime/error-root-arena-v1.mjs';
let admitted=0,rejected=0;
const attempt=fn=>{try{return {ok:true,value:fn()};}catch(e){return {ok:false,error:e.message};}};
const foreign=new ErrorRootArena(1,1).allocate(0,99n);
for(let layout=0;layout<4;layout++)for(let src=0;src<5;src++)
for(let dst=0;dst<5;dst++)for(let n=0;n<=4;n++)for(let code=0;code<7**n;code++){
  const a=new ErrorRootArena(4,4),t0=a.allocate(0,0n);
  const t1=layout&1?a.pin(t0,1):a.allocate(1,11n),t2=layout&2?a.pin(t0,2):a.allocate(2,22n);
  const stale=a.pin(t0,3);a.release(stale);
  const pool=[t0,t1,t2,stale,null,foreign,{}],ids=[0,layout&1?0:1,layout&2?0:2];
  const values=[0n,layout&1?0n:11n,layout&2?0n:22n];
  let digits=code;const indices=[];for(let j=0;j<n;j++){indices.push(digits%7);digits=Math.floor(digits/7);}
  const unique=new Set(indices),expected=src<3&&dst===3&&unique.size===n&&indices.every(i=>i<3&&i!==src);
  const result=attempt(()=>a.settleExit(pool[src],dst,...indices.map(i=>pool[i])));
  assert.equal(result.ok,expected);
  if(expected)admitted++;else rejected++;
  const survivors=[];
  for(let i=0;i<3;i++){
    const alive=!expected||(i!==src&&!unique.has(i)),r=attempt(()=>a.message(pool[i]));
    assert.equal(r.ok,alive);if(alive){assert.equal(r.value,values[i]);survivors.push([pool[i],ids[i]]);}
  }
  if(expected){assert.equal(a.message(result.value),values[src]);survivors.push([result.value,ids[src]]);}
  assert.equal(a.liveCells(),new Set(survivors.map(x=>x[1])).size);
  for(const [l,li] of survivors)for(const [r,ri] of survivors)assert.equal(a.sameIdentity(l,r),li===ri);
  a.releaseScope(...survivors.map(x=>x[0]));assert.equal(a.liveCells(),0);
}
const exhausted=new ErrorRootArena(2,4,1n),source=exhausted.allocate(0,9n),old=exhausted.pin(source,3);exhausted.release(old);
assert.equal(attempt(()=>exhausted.settleExit(source,3)).ok,false);assert.equal(exhausted.message(source),9n);assert.equal(exhausted.liveCells(),1);
console.log(`PASS admitted=${admitted} rejected=${rejected}`);
