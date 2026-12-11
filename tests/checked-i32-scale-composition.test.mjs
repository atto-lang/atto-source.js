import test from 'node:test';
import assert from 'node:assert/strict';
import {compileCheckedI32GuardedV1 as compile} from '../src/checked-i32-guarded-v1.mjs';
const MIN=-2147483648n,MAX=2147483647n;
const normal={staticAdmission:true},optimized={...normal,optimizeStrengthReduction:true};
const load=async c=>(await import('data:text/javascript,'+encodeURIComponent(c))).main;
const source=(lo,hi,expr)=>`pub fnc main(i32 x): i32 { do if x >= ${lo} && x <= ${hi} then return ${expr}; else return 0; fi }`;
test('scale then add or subtract: preserve each intermediate boundary',async()=>{
 let builds=0,values=0,denials=0,traps=0;
 for(let k=1n;k<=30n;k++){
  const m=1n<<k,lo=MIN/m,hi=MAX/m;
  for(const [op,delta] of [['+',1n],['-',1n]]){
   const l=op==='-'?lo+1n:lo,h=hi;
   const s=source(l,h,`(x * ${m}) ${op} ${delta}`);
   const a=compile(s,normal),b=compile(s,optimized);
   assert.ok(b.includes(`check(v0<<${k}n)`));assert.ok(!a.includes('<<'));
   const f=await load(a),g=await load(b);builds+=2;
   for(const x of new Set([MIN,MAX,l-1n,l,l+1n,h-1n,h,h+1n,-1n,0n,1n])){
    const expected=x>=l&&x<=h?x*m+(op==='+'?delta:-delta):0n;
    assert.equal(f(x),expected);assert.equal(g(x),expected);values++;
   }
  }
  for(const [x,expr] of [[hi+1n,`(x * ${m}) - 1`],[lo-1n,`(x * ${m}) + ${m}`]]){
   const s=source(x,x,expr);
   for(const mode of [normal,optimized]){assert.throws(()=>compile(s,mode),/E_CHECKED_I32_UNPROVEN/);denials++;}
   const f=await load(compile(s));assert.throws(()=>f(x),/E_I32_OVERFLOW/);traps++;
  }
 }
 // A known constant stored in a local is not a literal source operand.
 const named='pub fnc main(i32 x): i32 { const i32 m = 8; do if x >= -10 && x <= 10 then return x * m; else return 0; fi }';
 assert.equal(compile(named,normal),compile(named,optimized));
 const f=await load(compile(named,optimized));for(let x=-11n;x<=11n;x++){assert.equal(f(x),x>=-10n&&x<=10n?x*8n:0n);values++;}
 assert.deepEqual([builds,denials,traps],[120,120,60]);
 console.log(`JS_SCALE_COMPOSITION_PASS builds=${builds} values=${values} static_denials=${denials} runtime_traps=${traps} named_literal_control=1`);
});
