import test from 'node:test';
import assert from 'node:assert/strict';
import {compile, compileToIR, compileUntrusted} from '../src/compiler.mjs';

const prefix='fnc f(int a,int b): int { return a*10+b; } fnc four(): int { return 4; } ';
const source=args=>prefix+'pub fnc main(): int { return f('+args+'); }';
const execute=async s=>(await import('data:text/javascript,'+encodeURIComponent(compile(s)))).main();

test('both named label spellings bind the same checked scalar IR and run',async()=>{
  const baseline=compileToIR(source('4, 2'));
  for(const args of ['b:2,a:4','b=2,a=4','b:2,a=4','b=2,a:4','4,b=2','b /*gap*/ = 2,a:4']){
    const s=source(args);
    assert.deepEqual(compileToIR(s),baseline,args);
    assert.equal(await execute(s),42n,args);
    assert.equal(compile(s),compile(source('4, 2')),args);
  }
});

test('ordered nonliteral actuals retain existing evaluation schedule',async()=>{
  assert.deepEqual(compileToIR(source('a=four(),b:2')),compileToIR(source('four(),2')));
  assert.equal(await execute(source('a=four(),b:2')),42n);
});

test('invalid binding or unproved reorder cannot publish either JS mode',()=>{
  for(const [args,diagnostic] of [
    ['a:4,a=2',/duplicate argument/],['a=4,a:2',/duplicate argument/],
    ['z=4,b:2',/unknown named argument/],['4,a=2',/duplicate argument/],
    ['a=4,2',/positional argument after named/],['a=4',/arity mismatch/],
    ['b=2,a:four()',/E_EFFECT_ORDER/],['b:1+1,a=4',/E_EFFECT_ORDER/],
    ['a:=4,b:2',/expected/],['a==4,b:2',/expected/],
  ]) for(const compiler of [compileToIR,compile,compileUntrusted])
    assert.throws(()=>compiler(source(args)),diagnostic,args);
});
