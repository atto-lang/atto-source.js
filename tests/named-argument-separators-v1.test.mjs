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

const pairSource=(body,call)=>'fnc f(int a, int x): int { return a * 10 + x; } pub fnc main(): int { '+body+' return '+call+'; }';

test('Pair puns expand the proven Pair key, not the storage name',async()=>{
  for(const [body,call,want] of [
    ['const x := 2; const y = a := 4;','f(:y,:x)',42n],
    ['const x := 5; const y = a := 5;','f(:y,:x)',55n],
    ['const x := 2; const y = a := 4; const z = y;','f(:x,:z)',42n],
    ['val x := 2; val y = a := 4; val z = y;','f(:z,:x)',42n],
    ['const x := 2; val y = a := 2+2;','f(:y,:x)',42n],
    ['const x := 2; val a = 4;','f(:a,:x)',42n],
    ['const x := 2; const y = a := 4;','f(:x,a:4)',42n],
    ['const x := 2; const y = a := 4;','f(4,:x)',42n],
    ['const x := 2; const y = a := 4;','f(a:f(:y,:x),:x)',422n],
  ])assert.equal(await execute(pairSource(body,call)),want,body+' '+call);
});

test('stored Pair initializer is evaluated once; two named calls reuse its payload',async()=>{
  const src='fnc payload(): int { return 4; } '+pairSource('val y = a := payload(); const x := 2;','f(:y,:x)+f(:x,:y)');
  assert.equal(await execute(src),84n);
  const ir=compileToProgramIRV2(src);
  // The closed scalar ABI contains one original payload initializer call;
  // the repeated pun uses its already-evaluated local, never the initializer.
  let initializerCalls=0;
  const visit=n=>{
    if(!n||typeof n!=='object')return;
    if(n.kind==='call'&&n.target===0)initializerCalls++;
    for(const v of Object.values(n))visit(v);
  };
  visit(ir);
  assert.equal(initializerCalls,1);
});

test('Pair key collisions and unsupported whole-value or mutable paths fail closed',()=>{
  for(const [body,call,diagnostic] of [
    ['const x := 2; const y = a := 4;','f(:y,a:4)',/duplicate argument binding for a/],
    ['const x := 2; const y = a := 4;','f(:y,:y)',/duplicate argument binding for a/],
    ['const x := 2; const y = a := 4;','f(4,:y)',/duplicate argument binding for a/],
    ['const x := 2; const y = a := 4;','f(a:y,:x)',/whole Pair use requires/],
    ['const x := 2; const y = a := 4;','f(y,:x)',/whole Pair use requires/],
    ['const x := 2; const y = z := 4;','f(:y,:x)',/unknown named argument z/],
    ['const x := 2; val y = a := 4; const z = y;','f(:z,:x)',/valid const provenance/],
    ['const x := 2; val y = a := true;','f(:y,:x)',/only checked int payloads/],
    ['const x := 2; const y = a := 4;','f(:y,2)',/positional argument cannot follow/],
    ['const x := 2; const y = a := 4; val Pair = y;','f(:Pair,:x)',/Pair alias must/],
  ])assert.throws(()=>compileProgramV2(pairSource(body,call)),diagnostic,body+' '+call);
  assert.throws(()=>compileProgramV2(pairSource('const x := 2; const y = a : = 4;','f(:y,:x)')));
  assert.throws(()=>compileProgramV2(pairSource('const x := 2; let y = a := 4;','f(:y,:x)')));
});

test('Pair.of uses the decoded static string key, not the storage name',async()=>{
  for(const body of [
    'const x := 2; const y = Pair.of("a",4);',
    'const x := 2; val y = Pair.of("a",2+2);',
    'const x := 2; const y = Pair.of("\\u0061",4); const z = y;',
  ])assert.equal(await execute(pairSource(body,body.includes('const z')?'f(:z,:x)':'f(:y,:x)')),42n);
  for(const [body,diag] of [
    ['const x := 2; const y = Pair.of("bad-name",4);',/invalid or reserved Pair binding\/key/],
    ['const x := 2; const y = Pair.of("",4);',/invalid or reserved Pair binding\/key/],
    ['const x := 2; const y = Pair.of("z",4);',/unknown named argument z/],
    ['const x := 2; val string key = "a"; val y = Pair.of(key,4);',/statically proved string key/],
    ['const x := 2; val Pair = 7; val y = Pair.of("a",4);',/immutable unshadowed root Pair binding/],
  ])assert.throws(()=>compileProgramV2(pairSource(body,'f(:y,:x)')),diag,body);
});
