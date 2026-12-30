import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {compileProgramV2 as compile} from '../src/program-v2.mjs';

async function run(source,expected){
  const js=compile(source);
  const module=await import('data:text/javascript;base64,'+Buffer.from(js).toString('base64'));
  assert.equal(module.main(),BigInt(expected));
}

// Same guest sources as the Rust compiler. Keep the unsupported receiver
// explicit so a rejection cannot count as successful execution.
const vectors=JSON.parse(readFileSync(new URL('./callable-ownership-captures-v1.json',import.meta.url)));
assert.equal(vectors.cases.length,28);
for(const c of vectors.cases){
  if(c.id==='method'){
    test('mutable receiver remains unsupported',()=>assert.throws(()=>compile(c.source),/reserved callable name mut/));
    test('final receiver and moved operand',()=>run(c.source.replace('pub mut int count=0;','final int count;'),42));
  }else if(c.reject){
    const pattern=c.reject==='E_MOVED'?/E_MOVED/:/E_STATIC_CALLABLE|OWNERSHIP_BANG_BACKEND_UNSUPPORTED|reserved callable name/;
    test(c.id,()=>assert.throws(()=>compile(c.source),pattern));
  }else test(c.id,()=>run(c.source,c.expectedReturn));
}
test('three operands checked left to right even for arity queries',()=>{
  const ops=['a','b','copy! a','copy! b','take! a','take! b'];
  let accepted=0,rejected=0;
  for(const x of ops)for(const y of ops)for(const z of ops){
    const live=new Set(['a','b']);
    const slots=[x,y,z];
    const valid=slots.every(op=>live.has(op.at(-1))&&(!op.startsWith('take!')||live.delete(op.at(-1))));
    const source=`fnc sum(int a,int b,int c,int d):int{return a+b+c+d;}
      pub fnc main():int{val a=1;val b=2;const f=sum::partial ${slots.join(',')},$;return f::arity!;}`;
    if(valid){compile(source);accepted++;}
    else {assert.throws(()=>compile(source),/E_MOVED/);rejected++;}
  }
  assert.deepEqual([accepted,rejected],[132,84]);
});
for(const body of [
  'val n=8;return take! n;',
  'val n=8;const f=sub::partial $,take! n;return f(copy! n);',
  'val n=8;const f=sub::partial $,take! n;return f(n+42);',
  'val n=8;const f=sub::partial $,take! n;const k=n;return f(k);',
  'val n=8;const f=sub::partial $,take! n;return sub(50,copy! n);',
  'val n=true;const f=sub::partial $,take! n;return f::arity!;',
  'val n=8;const f=sub::partial $,take! n;return f::call take! n;',
  'let int n=8;const f=sub::partial $,take! n;return f(50);',
])test(body,()=>assert.throws(()=>compile('fnc sub(int a,int b):int{return a-b;}pub fnc main():int{'+body+'}'),/E_MOVED|E_STATIC_CALLABLE|OWNERSHIP_BANG_BACKEND_UNSUPPORTED/));
