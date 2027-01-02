import test from 'node:test';
import assert from 'node:assert/strict';
import {compileProgramV2,compileProjectedWrapperV1,compileToProgramIRV2} from '../src/program-v2.mjs';
const prefix='fnc target(int a,int b):int{return a-b;} ';
const cases=[
  ['identity','int a,int b','a,b','44,2',42n],
  ['reverse','int a,int b','b,a','2,44',42n],
  ['duplicate','int a,int b','a,a','44,2',0n],
  ['different arity','int a,int b,int c','c,a','2,0,44',42n],
  ['maximum','int a,int b','a,b','9223372036854775807,0',9223372036854775807n],
  ['unused overflow','int a,int b','a,a','44,target(9223372036854775807,-1)',null],
  ['target overflow','int a,int b','a,b','9223372036854775807,-1',null],
];
for(const [name,params,projection,actuals,expected] of cases)test(name,async()=>{
  const source=prefix+'fnc wrap('+params+'):int{return target('+projection+');} pub fnc main():int{return wrap('+actuals+');}';
  const ir=compileToProgramIRV2(source);
  const wrapper=ir.functions.findIndex(f=>f.name==='wrap');
  const main=ir.functions.findIndex(f=>f.name==='main');
  const plain=compileProgramV2(source),optimized=compileProjectedWrapperV1(source);
  assert.equal(compileProgramV2(source),plain);
  const body=esm=>esm.slice(esm.indexOf('function _f'+main+'(')).split('\n}')[0];
  assert.ok(body(plain).includes('_f'+wrapper+'('));
  assert.ok(!body(optimized).includes('_f'+wrapper+'('));
  assert.ok(body(optimized).includes('const _wrap0='));
  for(const esm of [plain,optimized]){
    const {main}=await import('data:text/javascript,'+encodeURIComponent(esm));
    if(expected===null)assert.throws(()=>main(),e=>e.code==='integer_overflow'&&e.abiCode===65537);
    else assert.equal(main(),expected);
  }
});
test('public wrapper stays intact',()=>{
  const source=prefix+'pub fnc wrap(int a,int b):int{return target(b,a);} pub fnc main():int{return wrap(2,44);}';
  assert.equal(compileProjectedWrapperV1(source),compileProgramV2(source));
});
test('nonprofile and recursive programs do not publish optimized code',()=>{
  assert.throws(()=>compileProjectedWrapperV1('pub fnc main():int{return Integer.div_trunc(8, 2);}'),/E_PROJECTED_WRAPPER_PROFILE/);
  assert.throws(()=>compileProjectedWrapperV1('fnc recurse(int a):int{return recurse(a);} pub fnc main():int{return recurse(1);}'));
});
