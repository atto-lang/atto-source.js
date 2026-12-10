import test from 'node:test';
import assert from 'node:assert/strict';
import {compileCheckedI32GuardedV1 as compile} from '../src/checked-i32-guarded-v1.mjs';
const MIN=-2147483648n, MAX=2147483647n;
const original={staticAdmission:true};
const optimized={staticAdmission:true,optimizeStrengthReduction:true};
const load=async code=>(await import('data:text/javascript,'+encodeURIComponent(code))).main;
const guarded=(lo,hi,expr)=>`pub fnc main(i32 x): i32 { do if x >= ${lo} && x <= ${hi} then return ${expr}; else return 0; fi }`;

test('checked shift emission preserves generated guest behavior',async()=>{
  let programs=0,values=0,denials=0,controls=0;
  for(let k=1n;k<=30n;k++){
    const m=1n<<k,lo=MIN/m,hi=MAX/m;
    for(const expr of [`x * ${m}`,`${m} * x`]){
      const source=guarded(lo,hi,expr), a=compile(source,original), b=compile(source,optimized);
      assert.ok(!a.includes('<<'));assert.ok(b.includes(`check(v0<<${k}n)`));
      const f=await load(a),g=await load(b);programs+=2;
      for(const x of new Set([MIN,MAX,lo-1n,lo,lo+1n,hi-1n,hi,hi+1n,-1n,0n,1n])){
        assert.equal(g(x),f(x));assert.equal(g(x),x>=lo&&x<=hi?x*m:0n);values++;
      }
      for(const [l,h] of [[lo-1n,hi],[lo,hi+1n]]){
        assert.throws(()=>compile(guarded(l,h,expr),optimized),/E_CHECKED_I32_UNPROVEN/);denials++;
      }
      assert.throws(()=>g(MAX+1n),/E_I32_OVERFLOW/);
      assert.throws(()=>g(1),/E_I32_TYPE/);controls+=2;
    }
  }
  for(const expr of ['x * 0','x * 1','x * 3','x * -3','(x + 1) * 2']){
    const s=guarded(-10n,10n,expr), a=compile(s,original), b=compile(s,optimized);
    assert.equal(a,b);assert.ok(!b.includes('<<'));const f=await load(a),g=await load(b);programs+=2;
    for(let x=-11n;x<=11n;x++){assert.equal(g(x),f(x));values++;}controls++;
  }
  const dead='pub fnc main(i32 x): i32 { do if x < -2147483648 then return x * 2; else return 0; fi }';
  assert.equal(compile(dead,original),compile(dead,optimized));
  assert.equal((await load(compile(dead,optimized)))(MIN),0n);controls++;
  assert.throws(()=>compile(guarded(-1n,1n,'x * 2'),{optimizeStrengthReduction:true}),/requires static admission/);controls++;
  assert.throws(()=>compile(guarded(-1n,1n,'x * 2'),{staticAdmission:true,optimizeStrengthReduction:1}),/profile selector/);controls++;
  console.log(`JS_I32_SHIFT_EMISSION_PASS programs=${programs} values=${values} static_denials=${denials} controls=${controls}`);
});

test('negative power-of-two lowering preserves final-only overflow semantics',async()=>{
  let programs=0,values=0,denials=0,controls=0;
  for(let k=0n;k<=31n;k++){
    const m=1n<<k,factor=-m,lo=-(MAX/m),hi=(-MIN/m)>MAX?MAX:(-MIN/m);
    for(const expr of [`x * ${factor}`,`${factor} * x`]){
      const source=guarded(lo,hi,expr),a=compile(source,original),b=compile(source,optimized);
      assert.ok(!a.includes('<<'));assert.ok(b.includes(`check(-(v0<<${k}n))`));
      const f=await load(a),g=await load(b);programs+=2;
      for(const x of new Set([MIN,MAX,lo-1n,lo,lo+1n,hi-1n,hi,hi+1n,-1n,0n,1n])){
        if(x<MIN||x>MAX)continue;
        const expected=x>=lo&&x<=hi?x*factor:0n;
        assert.equal(f(x),expected);assert.equal(g(x),expected);values++;
      }
      for(const [l,h] of [[lo-1n,hi],[lo,hi+1n]]){
        if(l<MIN||h>MAX)continue;
        assert.throws(()=>compile(guarded(l,h,expr),original),/E_CHECKED_I32_UNPROVEN/);
        assert.throws(()=>compile(guarded(l,h,expr),optimized),/E_CHECKED_I32_UNPROVEN/);denials++;
      }
      assert.throws(()=>g(MAX+1n),/E_I32_OVERFLOW/);
      assert.throws(()=>g(1),/E_I32_TYPE/);controls+=2;
    }
  }
  const extreme=guarded(-1073741823n,1073741824n,'x * -2');
  const g=await load(compile(extreme,optimized));
  assert.equal(g(1073741824n),MIN);controls++;
  const dead='pub fnc main(i32 x): i32 { do if x < -2147483648 then return x * -2; else return 0; fi }';
  assert.equal(compile(dead,original),compile(dead,optimized));controls++;
  const compound=guarded(-10n,10n,'(x + 1) * -2');
  assert.equal(compile(compound,original),compile(compound,optimized));controls++;
  console.log(`JS_I32_NEGATIVE_SHIFT_PASS programs=${programs} values=${values} static_denials=${denials} controls=${controls}`);
});
