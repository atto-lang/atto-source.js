import {test} from 'node:test';
import assert from 'node:assert/strict';
import {compileProgramV2 as compile} from '../src/program-v2.mjs';
const src=body=>'fnc sub(int a,int b):int{return a-b;} fnc inc(int a):int{return a+1;} fnc twice(int a):int{return a*2;} pub fnc main():int{'+body+'}';
for(const suffix of ['','::ref']){
  for(const [name,body,ordinary] of [
    ['partial','const f=op(sub,$,5);return f(9);','sub(9,5)'],
    ['compose','const f=op(inc,twice);return f(5);','inc(twice(5))'],
    ['and_then','const f=op(inc,twice);return f(5);','twice(inc(5))'],
    ['arity','return op(sub);','2'],
    ['apply','return op(sub,(9,5));','sub(9,5)'],
    ['apply','return op(sub,{b:5,a:9});','sub(9,5)'],
    ['call','return op(sub,9,5);','sub(9,5)'],
    ['curry','const f=op(sub);const g=f(9);return g(5);','sub(9,5)']
  ])test(name+' library reference '+suffix,()=>{
    const expected=compile(src('return '+ordinary+';'));
    assert.equal(compile(src('const alias=Fnc.'+name+suffix+';const op=alias;'+body)),expected);
    assert.equal(compile(src(body.replace('op(','Fnc.'+name+'('))),expected);
  });
}
test('only proven aliases get library slot semantics',()=>{
  for(const body of [
    "return Fnc.apply(sub,9,5);",
    "return Fnc.apply((sub,5));",
    "return Fnc.apply(sub,(9,));",
    "return Fnc.apply(sub,{a:9,a:5});",
    "return Fnc.apply(sub,{b:5,c:9});",
    "return Fnc.apply(sub,{a:inc(8),b:5});",
    "return Fnc.apply(sub,($,5));",
    "return Fnc.call(sub,(9,5));",
    "return sub(9,(9,5));",
    'return sub($,5);','const op=Fnc.call;return op(sub,$,5);',
    'const op=Fnc.arity;return op(sub,5);','const op=Fnc.partial;const f=op(sub,$,$);return f(9);',
    'const Fnc=3;const op=Fnc.arity;return op(sub);','const op=sub::partial::ref;return op(5);'])
    assert.throws(()=>compile(src(body)),e=>e.name==='ProgramCompileError',body);
});
test('binary library composition accepts partial and curry',()=>{
  const expected=compile(src('return inc(twice(5));'));
  for(const body of [
    'const op=Fnc.compose::partial inc,$;const f=op(twice);',
    'const op=Fnc.compose::partial $,twice;const f=op(inc);',
    'const c=Fnc.compose::curry!;const op=c(inc);const f=op(twice);',
    'const c=Fnc.compose::ref;const op=c::partial inc,$;const f=op(twice);'
  ])assert.equal(compile(src(body+'return f(5);')),expected);
  assert.equal(compile(src('return Fnc.compose::arity!;')),compile(src('return 2;')));
});
