import test from 'node:test';
import assert from 'node:assert/strict';
import {compileCheckedI32GuardedV1 as compile} from '../src/checked-i32-guarded-v1.mjs';
const MIN=-2147483648n, MAX=2147483647n;
const source=(lo,hi,m)=>`pub fnc main(i32 x): i32 { do if x >= ${lo} && x <= ${hi} then return x * ${m}; else return 0; fi }`;
const guest=async(s,staticAdmission)=>(await import('data:text/javascript,'+encodeURIComponent(compile(s,{staticAdmission})))).main;

test('all supported positive power-of-two factors: generated guest boundaries',async()=>{
  let values=0,traps=0,denials=0,shiftWitnesses=0,programs=0;
  for(let k=0n;k<=30n;k++){
    const m=1n<<k,lo=MIN/m,hi=MAX/m;
    for(const staticAdmission of [false,true]){
      const f=await guest(source(lo,hi,m),staticAdmission);programs++;
      for(const x of new Set([MIN,MAX,lo,lo+1n,hi-1n,hi,-1n,0n,1n,lo-1n,hi+1n])){
        if(x<MIN||x>MAX)continue;
        const inside=x>=lo&&x<=hi;
        assert.equal(f(x),inside?x*m:0n);values++;
        if(inside){assert.equal(f(x),BigInt.asIntN(32,x<<k));shiftWitnesses++;}
      }
    }
    if(k===0n)continue;
    for(const [l,h,x] of [[lo-1n,hi,lo-1n],[lo,hi+1n,hi+1n]]){
      const s=source(l,h,m);
      assert.throws(()=>compile(s,{staticAdmission:true}),/E_CHECKED_I32_UNPROVEN/);denials++;
      const f=await guest(s,false);programs++;
      assert.throws(()=>f(x),/E_I32_OVERFLOW/);traps++;
      assert.equal(f(0n),0n);values++;
    }
  }
  assert.deepEqual([programs,traps,denials],[122,60,60]);
  console.log(`JS_I32_SCALE_PASS programs=${programs} values=${values} shift_witnesses=${shiftWitnesses} traps=${traps} static_denials=${denials}`);
});
