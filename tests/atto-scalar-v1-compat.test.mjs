import test from 'node:test';
import assert from 'node:assert/strict';
import {compileToAttoScalarIRV1,compileAttoScalarV1,checkAttoScalarV1} from '../src/atto-scalar-v1.mjs';
import {compileProgramV2,compileProgramIRV2} from '../src/program-v2.mjs';
const guest=source=>import('data:text/javascript;charset=utf-8,'+encodeURIComponent(compileAttoScalarV1(source)));
const main=expr=>'pub fnc main(): int { return '+expr+'; }';
test('portable Java/LLVM/JS scalar cases retain checked deterministic IR and ESM',async()=>{
 for(const [expr,want] of [['2+3*4',14n],['(2+3)*4',20n],['(8-3)*5+2',27n],['100-(3+2)-19',76n],['3*4-2*5-7',-5n],['9223372036854775807-1',9223372036854775806n],['-9223372036854775808',-9223372036854775808n]]){
  const s=main(expr);assert.equal(checkAttoScalarV1(s),true);assert.equal(compileAttoScalarV1(s),compileProgramV2(s));assert.equal(compileProgramIRV2(JSON.parse(JSON.stringify(compileToAttoScalarIRV1(s)))),compileAttoScalarV1(s));assert.equal((await guest(s)).main(),want);
 }
});
test('current lexical and scalar boundaries are authoritative',async()=>{
 for(const expr of ['7 % 3','7 ^ 3'])assert.throws(()=>compileAttoScalarV1(main(expr)),/error: program/,expr);
 for(const source of ['pub fnc main(bool x):int{return x?42:0;}','define module N as pub fnc f():int{return 42;} end','define actor W as end'])assert.throws(()=>compileAttoScalarV1(source),/error: program/,source);
 assert.equal((await guest('/* % /* ^ */ ^^ */ '+main('Integer.rem(7,3)+41'))).main(),42n);
 assert.equal((await guest('pub fnc main():int{^ 42;}')).main(),42n);
 assert.equal((await guest(main('7 ^^ 3'))).main(),4n);
});
test('checked arithmetic agrees with independent widened integer oracle at boundaries',async()=>{
 const values=[-(1n<<63n),-(1n<<63n)+1n,-3037000500n,-2n,-1n,0n,1n,2n,3037000500n,(1n<<63n)-2n,(1n<<63n)-1n];
 const min=values[0],max=values.at(-1);
 for(const [op,oracle] of [['+',(a,b)=>a+b],['-',(a,b)=>a-b],['*',(a,b)=>a*b],['div_trunc',(a,b)=>a/b],['^^',(a,b)=>a^b]]){
  const f=(await guest('pub fnc f(int a,int b):int{return '+(op==='div_trunc'?'Integer.div_trunc(a,b)':'a'+op+'b')+';}')).f;
  for(const a of values)for(const b of values){
   if(op==='div_trunc'&&b===0n){assert.throws(()=>f(a,b),/DIVISION_BY_ZERO/);continue;}
   const want=oracle(a,b);if(want<min||want>max)assert.throws(()=>f(a,b),/OVERFLOW/);else assert.equal(f(a,b),want);
  }
 }
});
