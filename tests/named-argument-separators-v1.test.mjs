import test from 'node:test';
import assert from 'node:assert/strict';
import {compileProgramV2,compileToProgramIRV2} from '../src/program-v2.mjs';

const prefix='fnc f(int a, int b): int { return a * 10 + b; } ';
const source=call=>prefix+'pub fnc main(): int { return '+call+'; }';
const execute=async(src)=>{
  const esm=compileProgramV2(src);
  const module=await import('data:text/javascript;charset=utf-8,'+encodeURIComponent(esm));
  return module.main();
};

test('colon, equals and mixed labels share one checked binding plan and execute',async()=>{
  for(const [call,want] of [
    ['f(b:2,a:4)',42n],['f(b=2,a=4)',42n],
    ['f(b:2,a=4)',42n],['f(b=2,a:4)',42n],
    ['f(4,b=2)',42n],['f(b=4,a=2)',24n],
    ['f(b=2,a=40+2)',422n],
  ])assert.equal(await execute(source(call)),want,call);
  assert.deepEqual(compileToProgramIRV2(source('f(b:2,a:4)')),
    compileToProgramIRV2(source('f(b=2,a=4)')));
});

test('duplicate, unknown, misplaced positional, Pair and malformed labels reject',()=>{
  for(const [call,diagnostic] of [
    ['f(a=4,a:2)',/duplicate argument binding/],
    ['f(4,a=2)',/duplicate argument binding/],
    ['f(z=4,b:2)',/unknown named argument/],
    ['f(a=4,2)',/positional argument cannot follow/],
    ['f(a:=4,b=2)',/Pair expressions are unsupported/],
    ['f(a : = 4,b=2)',/Pair expressions are unsupported/],
  ])assert.throws(()=>compileProgramV2(source(call)),diagnostic,call);
});

test('comparison remains positional rather than named binding',async()=>{
  const src='fnc select_value(bool x): int { return x ? 42 : 0; } pub fnc main(): int { val a = 4; return select_value(a == 4); }';
  assert.equal(await execute(src),42n);
});

test('colon puns use the same lexical reads, named slots and IR as explicit arguments',async()=>{
  const local=call=>prefix+'pub fnc main(): int { val a = 4; val b = 2; return '+call+'; }';
  for(const call of ['f(:a,:b)','f(:b,:a)','f(:b,a: a)','f(b=b,:a)','f(a,:b)'])
    assert.equal(await execute(local(call)),42n,call);
  assert.deepEqual(compileToProgramIRV2(local('f(:b,:a)')),
    compileToProgramIRV2(local('f(b:b,a:a)')));
  assert.equal(await execute(local('f(a:f(:b,:a),:b)')),422n);
});

test('colon puns reject duplicate, unknown, unbound and non-identifier arguments',()=>{
  const local=call=>prefix+'pub fnc main(): int { val a = 4; val b = 2; val z = 1; return '+call+'; }';
  for(const [call,diagnostic] of [
    ['f(:a,a:2)',/duplicate argument binding/],
    ['f(a,:a)',/duplicate argument binding/],
    ['f(:z,:b)',/unknown named argument/],
    ['f(:a,2)',/positional argument cannot follow/],
    ['f(:a+1,:b)',/named argument shorthand requires a single identifier/],
    ['f(:a.b,:b)',/named argument shorthand requires a single identifier/],
    ['f(:4,:b)',/named argument shorthand requires a single identifier/],
    ['f(:true,:b)',/named argument shorthand requires a lexical variable/],
    ['f(:,:b)',/named argument shorthand requires a single identifier/],
  ])assert.throws(()=>compileProgramV2(local(call)),diagnostic,call);
  assert.throws(()=>compileProgramV2(source('f(:a,b:2)')));
});

test('pun punctuation does not capture quoted Symbol contents',async()=>{
  const src='fnc f(Symbol x): int { return x == #":" ? 42 : 0; } pub fnc main(): int { return f(#":"); }';
  assert.equal(await execute(src),42n);
});
