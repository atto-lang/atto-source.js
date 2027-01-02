import test from 'node:test';
import assert from 'node:assert/strict';
import {compileProgramV2 as compile,compileToProgramIRV2} from '../src/program-v2.mjs';
import {validateProgramIRV2} from '../src/program-ir-v2.mjs';

const base='fnc sub(int a,int b):int{return a-b;} fnc positive(int x):bool{return x>0;} fnc trap_target():int{return Integer.div_trunc(1, 0);} ';
const source=body=>base+'pub fnc describe():string{'+body+'}';
async function check(program,expected){
  const esm=compile(program);
  const mod=await import('data:text/javascript;base64,'+Buffer.from(esm).toString('base64'));
  assert.equal(mod.describe(),expected+';effects=undeclared');
}
test('fold ordered scalar signatures without evaluating functions or inspecting captures',async()=>{
  for(const [body,shape] of [
    ['return trap_target::signature!;','fnc()->int'],
    ['return sub::signature::call!;','fnc(value int,value int)->int'],
    ['const f=sub::partial $,987;return f::signature::do!;','fnc(value int)->int'],
    ['const f=sub::curry $, $;return f::signature!;','fnc(value int)->fnc(value int)->int'],
    ['const f=sub::curry!;const g=f(2);return g::signature!;','fnc(value int)->int'],
    ['const f=sub::partial $,5;const g=f::and_then positive;return g::signature!;','fnc(value int)->bool']
  ])await check(source(body),shape);
  await check('define class Ops as pub mtd arity(int x):int{return x+1;} end '+
    'pub fnc describe():string{const o=new Ops();const f=o.arity::ref;return f::signature!;}','fnc(value int)->int');
});
test('reject invalid metadata, unresolved targets and intrinsic references',()=>{
  for(const b of ['return sub::signature;','return sub::signature();','return sub::signature !;',
     'return sub ::signature!;','return sub:: signature!;','return sub::signature ::call!;',
     'return sub::signature 1;','return sub::signature::ref;','return missing::signature!;',
     'const f=sub::partial true,$;return f::signature!;','const x=Integer.div_trunc(1, 0);return sub::signature!;',
     'return "arbitrary";'])assert.throws(()=>compile(source(b)),b);
  assert.throws(()=>compile('fnc sub():int{return 1;}'+source('return sub::signature!;')));
});
test('portable IR restricts metadata results to canonical immutable descriptors',()=>{
  for(const value of ['captured private value','fnc(value string)->int;effects=undeclared','fnc()->fnc(value int)->int;effects=undeclared']){
    const ir=structuredClone(compileToProgramIRV2(source('return sub::signature!;')));
    ir.functions.at(-1).body.value=value;
    assert.throws(()=>validateProgramIRV2(ir));
  }
});
test('descriptor ABI does not widen ordinary method return types',()=>{
  const ir=structuredClone(compileToProgramIRV2('define class Ops as pub mtd read():int{return 1;} end pub fnc main():int{return 2;}'));
  ir.classes[0].methods[0].returnType='string';
  assert.throws(()=>validateProgramIRV2(ir),/unsupported method return type/);
});
