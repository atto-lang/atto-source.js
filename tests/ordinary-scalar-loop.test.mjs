import test from 'node:test';
import assert from 'node:assert/strict';
import {compileProgramV2,compileToProgramIRV2,compileProgramIRV2} from '../src/program-v2.mjs';
const source=body=>'pub fnc main(int n): int { '+body+' }';
async function guest(src){
 const ir=compileToProgramIRV2(src), esm=compileProgramV2(src);
 assert.equal(compileProgramIRV2(JSON.parse(JSON.stringify(ir))),esm);
 assert.equal(compileProgramV2(src),esm);
 return import('data:text/javascript;base64,'+Buffer.from(esm).toString('base64'));
}
test('ordinary while sequential mutation, branch scope, zero iterations and early return',async()=>{
 const src='fnc twice(int x): int { return x*2; } '+source('let int i=0; let int sum=0; while i<n do const v=twice(i); if i eq 3 then return sum+100; else set sum=sum+v; fi set i=i+1; done return sum;');
 const m=await guest(src);
 for(let n=-2n;n<=10n;n++){
  let expected=0n;for(let i=0n;i<n;i++){if(i===3n){expected+=100n;break;}expected+=2n*i;}
  assert.equal(m.main(n),expected);
 }
 const second=await guest(source('let int i=0; let int sum=0; while i<n { set sum=sum+i; set i=i+1; } while i>0 do set i=i-1; set sum=sum+i; done return sum;'));
 for(let n=0n;n<=20n;n++)assert.equal(second.main(n),n*(n-1n));
});
test('loop evaluates selected return and checked arithmetic only on reached path',async()=>{
 const m=await guest(source('let int i=0; while i<n do if i eq 0 then return 42; fi set i=i+9223372036854775807; done return 7;'));
 assert.equal(m.main(0n),7n);assert.equal(m.main(1n),42n);
 const x=await guest(source('let int i=9223372036854775807; while n>0 do set i=i+1; return i; done return i;'));
 assert.equal(x.main(0n),9223372036854775807n);
 assert.throws(()=>x.main(1n),/overflow/i);
});
test('loop source denies nonmutable state, scope escape and unsupported statements',()=>{
 for(const body of ['const i=0; while i<n do set i=i+1; done return i;', 'while n>0 do set n=n-1; done return n;', 'let int i=0; while i<n do const v=i; set i=i+1; done return v;', 'let int i=0; while i<n do const v=i; set v=1; done return i;', 'let int i=0; while i do set i=1; done return i;', 'let int i=0; while i<n do return true; done return i;', 'while n>0 do defer stdio.out.write("x"); done return 0;', 'while n>0 do while n>1 do return 1; done done return 0;'])
   assert.throws(()=>compileProgramV2(source(body)),body);
});
test('ordinary loop IR rejects forged slot, type and unsupported step',()=>{
 const src=source('let int i=0; while i<n do const v=i+1; set i=v; done return i;');
 const ir=compileToProgramIRV2(src);
 const find=x=>{if(x?.kind==='ordinaryLoop')return x;if(x&&typeof x==='object')for(const v of Object.values(x)){const z=find(v);if(z)return z;}};
 for(const mutate of [x=>{x.steps[1].slot=x.steps[0].slot;},x=>{x.condition={kind:'int',value:'1'};},x=>{x.steps[0].kind='loopExit';},x=>{x.states[0].slot=x.states[0].init.slot;},x=>{x.body={kind:'capture',slot:x.steps[0].slot};}]){
  const copy=JSON.parse(JSON.stringify(ir));mutate(find(copy));assert.throws(()=>compileProgramIRV2(copy));
 }
});
