import assert from 'node:assert/strict';
import {BoundedArray} from './bounded-array.mjs';
let attempts=0,denials=0,checks=0;
for(let budget=-1;budget<=249;budget++)for(let history=0;history<32;history++){
  const a=new BoundedArray(budget),oracle=[];
  const valid=budget>=8&&budget<=248;let cap=Number(valid),used=cap;
  for(let i=0;i<20;i++){
    const value=i%3===0?-(1n<<63n):BigInt(history*100+i);
    let ok=valid;
    if(ok&&oracle.length===cap){
      if(cap===16||(used+2*cap)*8>budget)ok=false;
      else{used+=2*cap;cap*=2;}
    }
    assert.equal(a.add(value),ok?0:12);attempts++;
    if(ok)oracle.push(value);else denials++;
    assert.deepEqual([a.size,a.capacity,a.chargedBytes],[oracle.length,cap,used*8]);
    if(oracle.length){const k=(history+i)%oracle.length;assert.equal(a.set(BigInt(k),-42n),0);oracle[k]=-42n;}
    for(let k=0;k<oracle.length;k++){assert.equal(a.get(BigInt(k)),oracle[k]);checks++;}
    for(const k of [-1n,4294967296n,-(1n<<63n),(1n<<63n)-1n,BigInt(oracle.length)]){
      assert.equal(a.get(k),undefined);assert.equal(a.set(k,99n),10);checks+=2;
    }
    for(let k=0;k<oracle.length;k++){assert.equal(a.get(BigInt(k)),oracle[k]);checks++;}
  }
  a.reset();assert.deepEqual([a.size,a.capacity,a.chargedBytes],[0,Number(valid),Number(valid)*8]);
  assert.equal(a.add(42n),valid?0:12);if(valid)assert.equal(a.get(0n),42n);
}
assert.deepEqual([attempts,denials,checks],[160640,116608,3104000]);
const a=new BoundedArray(248);a.add(42n);
for(const v of [42,NaN,1n<<63n,-(1n<<63n)-1n,null]){
  assert.throws(()=>a.add(v),RangeError);assert.throws(()=>a.set(0n,v),RangeError);
  assert.equal(a.size,1);assert.equal(a.get(0n),42n);assert.equal(a.chargedBytes,8);
}
for(const v of [0,0.5,NaN,"0",null,2n**64n]){assert.equal(a.get(v),undefined);assert.equal(a.set(v,1n),10);}
console.log("NATIVE_BOUNDED_ARRAY_PASS attempts="+attempts+" denials="+denials+" checks="+checks);
