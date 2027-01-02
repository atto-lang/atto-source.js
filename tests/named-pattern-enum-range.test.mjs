import test from 'node:test';
import assert from 'node:assert/strict';
import {compileProgramV2,compileToProgramIRV2,compileProgramIRV2} from '../src/program-v2.mjs';
import {validateProgramIRV2} from '../src/program-ir-v2.mjs';
const sign='define enum Sign as Negative -> on < 0 Zero -> on 0 Positive -> on > 0 end';
const src=(defs,arms,x='5',type='int')=>defs+' fnc classify('+type+' x): int { return match<int> x over '+arms+' end; } pub fnc main(): int { return classify('+x+'); }';
const complete='Sign.Negative -> 42, Sign.Zero -> 42, Sign.Positive -> 42';
test('signed i64 range partition, alias and fallback execute real emitted ESM',async()=>{
  for(const source of [
    ...['-9223372036854775808','-1','0','1','9223372036854775807'].map(x=>src(sign,complete,x)),
    src(sign,'Sign.Positive -> 42, Sign.Negative -> 0, Sign.Zero -> 1','1'),
    src('define enum P as Left -> on <= 0 Right -> on >= 1 end','P.Left -> 42, P.Right -> 0','0'),
    src('define enum P as Small -> on 1..10 Alias -> P.Small end','P.Alias -> 42, _ -> 0','10'),
    src('define enum P as Small -> on 1..10 end','P.Small -> 0, _ -> 42','11'),
    src('define enum P as All -> on -9223372036854775808..9223372036854775807 end','P.All -> 42','0'),
    src('define enum P as High -> on > 4294967296 end','P.High -> 42, _ -> 0','4294967297'),
    src(sign,'Sign.Negative -> Integer.div_trunc(1, 0), Sign.Zero -> 42, Sign.Positive -> Integer.div_trunc(1, 0)','0')
  ]){
    const ir=validateProgramIRV2(JSON.parse(JSON.stringify(compileToProgramIRV2(source))));
    const esm=compileProgramIRV2(ir);
    assert.equal(esm,compileProgramV2(source));
    assert.equal((await import('data:text/javascript;charset=utf-8,'+encodeURIComponent(esm))).main(),42n,source);
  }
});
test('coverage, overlap, empty domains, guards and wrong types reject before ESM',()=>{
  for(const [source,diagnostic] of [
    [src(sign,'Sign.Negative -> 42, Sign.Positive -> 0'),/uncovered value 0/],
    [src(sign,complete+', _ -> 0'),/unreachable wildcard/],
    [src('define enum P as A -> on <= 0 B -> on >= 0 end','P.A -> 42, P.B -> 0'),/overlapping named range/],
    [src('define enum P as A -> on 1..10 B -> on 5 end','P.A -> 42, P.B -> 0, _ -> 1'),/overlapping named range/],
    [src('define enum P as A -> on 10..1 end','P.A -> 42, _ -> 0'),/empty named range/],
    [src('define enum P as A -> on > 9223372036854775807 end','P.A -> 42, _ -> 0'),/empty named range/],
    [src('define enum P as A -> on < -9223372036854775808 end','P.A -> 42, _ -> 0'),/empty named range/],
    [src(sign,'Sign.Negative -> 42, is int -> 0'),/error:/],
    [src(sign,'Sign.Negative when false -> 42, _ -> 0'),/error:/],
    [src(sign,'Sign.Negative -> false, Sign.Zero -> 42, Sign.Positive -> 42'),/error:/],
    [src(sign,complete,'true','bool'),/error:/],
    [src(sign,'Sign.Negative -> 42, in [1,2] -> 0, _ -> 1'),/error:/],
    [src('define enum P as A -> on 1..9223372036854775808 end','P.A -> 42, _ -> 0'),/error:/]
  ])assert.throws(()=>compileProgramV2(source),diagnostic,source);
});
