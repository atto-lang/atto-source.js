import test from 'node:test';
import assert from 'node:assert/strict';
import {possible,restrict} from '../src/checked-i32-interval-v1.mjs';
const ops=['<','<=','>','>=','eq','neq'];
function holds(x,k,op){
  switch(op){case '<':return x<k;case '<=':return x<=k;case '>':return x>k;
    case '>=':return x>=k;case 'eq':return x===k;case 'neq':return x!==k;}
  throw new Error('oracle predicate');
}
test('composed interval restrictions preserve every feasible point',()=>{
  let configs=0,points=0,selected=0,bottom=0,conservative=0;
  for(let lo=-4n;lo<=4n;++lo)for(let hi=lo;hi<=4n;++hi)
    for(let k=-5n;k<=5n;++k)for(let j=-5n;j<=5n;++j)for(const p of ops)for(const q of ops){
      let r=restrict([lo,hi],p,k);if(r)r=restrict(r,q,j);
      let concrete=0;
      for(let x=lo;x<=hi;++x){
        ++points;const inside=r!==null&&r[0]<=x&&x<=r[1];
        if(holds(x,k,p)&&holds(x,j,q)){++selected;++concrete;assert.ok(inside);}
        else if(inside)++conservative;
      }
      if(r)assert.ok(lo<=r[0]&&r[0]<=r[1]&&r[1]<=hi);
      else{assert.equal(concrete,0);++bottom;}++configs;
    }
  assert.deepEqual([configs,points,selected,bottom,conservative],[196020,718740,179685,121735,5152]);
  console.log(`JS_I32_INTERVAL_COMPOSITION_PASS configurations=${configs} points=${points} selected=${selected} bottom=${bottom} conservative=${conservative}`);
});
test('Cartesian feasibility matches concrete witness search',()=>{
  const domains=[[-4n,-3n,-2n,-1n,0n,1n,2n,3n,4n],[-2147483648n,-2147483647n,-46341n,-1n,0n,1n,46341n,2147483646n,2147483647n]];
  let configs=0;
  for(const v of domains)for(let i=0;i<v.length;++i)for(let j=i;j<v.length;++j)
    for(let k=0;k<v.length;++k)for(let l=k;l<v.length;++l)for(const op of ops){
      const expected=v.slice(i,j+1).some(x=>v.slice(k,l+1).some(y=>holds(x,y,op)));
      assert.equal(possible(op,[v[i],v[j]],[v[k],v[l]]),expected);++configs;
    }
  assert.equal(configs,24300);
  console.log(`JS_I32_CARTESIAN_FEASIBILITY_PASS configurations=${configs}`);
});
