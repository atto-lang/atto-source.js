import test from 'node:test';
import assert from 'node:assert/strict';
import {compileProgramV2,compileToProgramIRV2,compileProgramIRV2} from '../src/program-v2.mjs';
import {validateProgramIRV2} from '../src/program-ir-v2.mjs';
const src=(defs,arms,x='5')=>defs+' fnc classify(int x): int { return match<int> x over '+arms+' end; } pub fnc main(): int { return classify('+x+'); }';
const defs='define enum P as Five -> on 5 Alias -> P.Five Exactly(int x) -> on x end';
test('named equality patterns lower through validated scalar IR and execute ESM',async()=>{
  for(const source of [
    src(defs,'P.Five -> 42, _ -> 0'),
    src(defs,'P.Alias -> 42, _ -> 0'),
    src(defs,'P.Exactly(5) -> 42, _ -> 0'),
    src(defs,'P.Exactly(-7) -> 42, _ -> 0','-7'),
    src(defs,'P.Exactly(1) -> 0, P.Exactly(4294967297) -> 42, _ -> 0','4294967297'),
    src(defs,'P.Exactly(5) -> 0, _ -> 42','6'),
    src(defs,'P.Exactly(-9223372036854775808) -> 42, _ -> 0','-9223372036854775808'),
    src(defs,'P.Exactly(9223372036854775807) -> 42, _ -> 0','9223372036854775807'),
    src(defs,'P.Five -> 0, in [6,7] -> 42, _ -> 0','6')
  ]){
    const checked=validateProgramIRV2(JSON.parse(JSON.stringify(compileToProgramIRV2(source))));
    const esm=compileProgramIRV2(checked);
    assert.equal(esm,compileProgramV2(source));
    assert.equal((await import('data:text/javascript;charset=utf-8,'+encodeURIComponent(esm))).main(),42n,source);
  }
});
test('named patterns reject overlap, gaps, cycles, arity, dynamic inputs and escapes',()=>{
  for(const source of [
    src(defs,'P.Five -> 42, P.Alias -> 0, _ -> 0'),
    src(defs,'P.Five -> 42, P.Exactly(5) -> 0, _ -> 0'),
    src(defs,'P.Five -> 42'),
    src(defs,'P.Five -> 42, in [5,7] -> 0, _ -> 0'),
    src(defs,'P.Five -> 42, is int -> 0'),
    src(defs,'in [1,5] -> 42, in [5,7] -> 1, P.Exactly(8) -> 2, _ -> 0'),
    src(defs,'in [1,5] -> 42, P.Exactly(5) -> 0, _ -> 0'),
    src(defs,'P.Exactly() -> 42, _ -> 0'),
    src(defs,'P.Exactly(true) -> 42, _ -> 0'),
    src(defs,'P.Exactly(x) -> 42, _ -> 0'),
    src(defs,'P.Exactly(5+0) -> 42, _ -> 0'),
    src(defs,'P.Five() -> 42, _ -> 0'),
    src(defs,'P.Missing -> 42, _ -> 0'),
    src(defs,'on P.Five -> 42, _ -> 0'),
    src('define enum P as A -> P.B B -> P.A end','P.A -> 42, _ -> 0'),
    src('define enum P as A -> P.A end','P.A -> 42, _ -> 0'),
    src('define enum P as A -> on 5 A -> on 7 end','P.A -> 42, _ -> 0'),
    src('define enum P as A -> on > x end','P.A -> 42, _ -> 0'),
    src('define enum P as A -> on _ end','P.A -> 42, _ -> 0'),
    src('define enum P as A -> on 9223372036854775808 end','P.A -> 42, _ -> 0'),
    defs+' pub fnc main(): int { return P.Five; }',
    defs+' fnc classify(int P): int { return match<int> P over P.Five -> 42, _ -> 0 end; } pub fnc main(): int { return classify(5); }'
  ])assert.throws(()=>compileProgramV2(source),/error:/i,source);
});
