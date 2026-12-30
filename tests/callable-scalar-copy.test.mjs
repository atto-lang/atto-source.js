import {test} from 'node:test';
import assert from 'node:assert/strict';
import {compileProgramV2 as compile} from '../src/program-v2.mjs';

const program=body=>`
fnc sub(int a,int b):int{return a-b;}
fnc choose(bool b,int x):int{if b{return x;}return 0;}
pub fnc main():int{${body}}`;

for(const [name,body] of [
  ['copy-read','val n=8;const f=sub::partial $,copy! n;return f(42+n);'],
  ['copy-curry','val n=50;const f=sub::curry $,$;const g=f(copy! n);return g(n-42);'],
  ['copy-bool','val flag=true;const f=choose::partial copy! flag,$;return f(42);'],
  ['copy-final','val n=50;const f=sub::ref;return f(copy! n,n-42);'],
  ['typed','val int n=8;const f=sub::partial $,copy! n;return f(50);'],
  ['param','const f=sub::partial $,copy! b;return f(a);'],
  ['reuse','val n=4;const f=sub::partial $,copy! n;const g=f::and_then f;return g(50);'],
  ['fixed root','const mut n=8;const f=sub::partial $,copy! n;return f(50);'],
]){
  test('scalar capture '+name,async()=>{
    const source=name==='param'?program('return helper(50,8);')+'fnc helper(int a,int b):int{'+body+'}':program(body);
    const js=compile(source);
    const module=await import('data:text/javascript;base64,'+Buffer.from(js).toString('base64'));
    assert.equal(module.main(),42n);
  });
}
for(const [name,body] of [
  ['mutable','let int n=8;const f=sub::partial $,copy! n;return f(50);'],
  ['missing','const f=sub::partial $,copy! n;return f(50);'],
  ['wrong type','val n=true;const f=sub::partial $,copy! n;return f::arity!;'],
  ['repeated name','val n=8;val n=9;const f=sub::partial $,copy! n;return f(50);'],
  ['plan','const f=sub::ref;const g=sub::partial $,copy! f;return g(50);'],
  ['escape','val n=8;const f=sub::partial $,copy! n;return f;'],
  ['effectful','const f=sub::partial $,copy! sub(9,1);return f::arity!;'],
])test('reject '+name,()=>assert.throws(()=>compile(program(body)),/E_STATIC_CALLABLE|OWNERSHIP_BANG_BACKEND_UNSUPPORTED/));
test('transfer invalidates the source',()=>{
  assert.throws(()=>compile(program('val n=8;const f=sub::partial $,take! n;return f(n);')),/E_MOVED/);
});
