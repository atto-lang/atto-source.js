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

const typed=body=>compile(`
  fnc positive(int x):bool{return x>0;}
  fnc score(bool b):int{if b {return 42;} return 0;}
  fnc choose(bool b,int n):int{return b?n:0;}
  fnc above(float x):bool{return x>1.0;}
  pub fnc main():int{${body}}`);
test('heterogeneous scalar stages preserve slot types and order',()=>{
  for(const [body,equivalent] of [
    ['const f=positive::and_then score;return f(7);','score(positive(7))'],
    ['const f=Fnc.compose(score,positive);return f(7);','score(positive(7))'],
    ['const f=choose::partial $,42;return f(true);','choose(true,42)'],
    ['const f=Fnc.partial(choose,false,$);return f(42);','choose(false,42)'],
    ['const f=choose::curry $, $;const g=f(true);return g(42);','choose(true,42)'],
    ['const f=above::and_then score;return f(2.5);','score(above(2.5))'],
    ['const op=Fnc.apply::ref;return op(choose,{n:42,b:true});','choose(true,42)'],
  ])assert.equal(typed(body),typed('return '+equivalent+';'),body);
});
test('invalid type edges fail even if the plan is only queried for arity',()=>{
  for(const statement of [
    'const f=positive::and_then positive;',
    'const f=score::compose score;',
    'const f=choose::partial 1,$;',
    'const c=choose::curry!;const f=c(1);',
  ])assert.throws(()=>typed(statement+'return f::arity!;'),/E_STATIC_CALLABLE/);
});
