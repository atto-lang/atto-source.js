import test from 'node:test';
import assert from 'node:assert/strict';
import {compileProgramV2,compileToProgramIRV2,compileProgramIRV2} from '../src/program-v2.mjs';
import {validateProgramIRV2} from '../src/program-ir-v2.mjs';
test('literal parameter ranges execute checked ESM with exact i64 endpoints',async()=>{
 for(const source of [
  "define enum P as Exactly(int x) -> on x Between(int lo, int hi) -> on lo..hi Below(int limit) -> on < limit Above(int limit) -> on > limit AtMost(int limit) -> on <= limit AtLeast(int limit) -> on >= limit end fnc classify(int x): int { return match<int> x over P.Between(1,10) -> 42, _ -> 0 end; } pub fnc main(): int { return classify(10); }",
  "define enum P as Exactly(int x) -> on x Between(int lo, int hi) -> on lo..hi Below(int limit) -> on < limit Above(int limit) -> on > limit AtMost(int limit) -> on <= limit AtLeast(int limit) -> on >= limit end fnc classify(int x): int { return match<int> x over P.Between(1,10) -> 0, _ -> 42 end; } pub fnc main(): int { return classify(11); }",
  "define enum P as Exactly(int x) -> on x Between(int lo, int hi) -> on lo..hi Below(int limit) -> on < limit Above(int limit) -> on > limit AtMost(int limit) -> on <= limit AtLeast(int limit) -> on >= limit end fnc classify(int x): int { return match<int> x over P.Below(0) -> 42, P.Exactly(0) -> 0, P.Above(0) -> 1 end; } pub fnc main(): int { return classify(-9223372036854775808); }",
  "define enum P as Exactly(int x) -> on x Between(int lo, int hi) -> on lo..hi Below(int limit) -> on < limit Above(int limit) -> on > limit AtMost(int limit) -> on <= limit AtLeast(int limit) -> on >= limit end fnc classify(int x): int { return match<int> x over P.Below(0) -> 0, P.Exactly(0) -> 42, P.Above(0) -> 1 end; } pub fnc main(): int { return classify(0); }",
  "define enum P as Exactly(int x) -> on x Between(int lo, int hi) -> on lo..hi Below(int limit) -> on < limit Above(int limit) -> on > limit AtMost(int limit) -> on <= limit AtLeast(int limit) -> on >= limit end fnc classify(int x): int { return match<int> x over P.Below(0) -> 0, P.Exactly(0) -> 1, P.Above(0) -> 42 end; } pub fnc main(): int { return classify(9223372036854775807); }",
  "define enum P as Exactly(int x) -> on x Between(int lo, int hi) -> on lo..hi Below(int limit) -> on < limit Above(int limit) -> on > limit AtMost(int limit) -> on <= limit AtLeast(int limit) -> on >= limit end fnc classify(int x): int { return match<int> x over P.AtMost(4294967296) -> 0, P.AtLeast(4294967297) -> 42 end; } pub fnc main(): int { return classify(4294967297); }",
  "define enum P as Exactly(int x) -> on x Between(int lo, int hi) -> on lo..hi Below(int limit) -> on < limit Above(int limit) -> on > limit AtMost(int limit) -> on <= limit AtLeast(int limit) -> on >= limit end fnc classify(int x): int { return match<int> x over P.Between(-9223372036854775808,9223372036854775807) -> 42 end; } pub fnc main(): int { return classify(0); }",
  "define enum P as Exactly(int x) -> on x Between(int lo, int hi) -> on lo..hi Below(int limit) -> on < limit Above(int limit) -> on > limit AtMost(int limit) -> on <= limit AtLeast(int limit) -> on >= limit end fnc classify(int x): int { return match<int> x over P.Between(5,5) -> 42, _ -> 0 end; } pub fnc main(): int { return classify(5); }",
  "define enum P as Exactly(int x) -> on x Between(int lo, int hi) -> on lo..hi Below(int limit) -> on < limit Above(int limit) -> on > limit AtMost(int limit) -> on <= limit AtLeast(int limit) -> on >= limit end fnc classify(int x): int { return match<int> x over P.Above(0) -> Integer.div_trunc(1, 0), P.AtMost(0) -> 42 end; } pub fnc main(): int { return classify(0); }"
]) {
  const ir=validateProgramIRV2(JSON.parse(JSON.stringify(compileToProgramIRV2(source))));
  const esm=compileProgramIRV2(ir);assert.equal(esm,compileProgramV2(source));
  assert.equal((await import('data:text/javascript;charset=utf-8,'+encodeURIComponent(esm))).main(),42n,source);
 }
});
test('parameter range admission rejects semantic overlap, gap, bounds and invalid substitution',()=>{
 for(const [source,diagnostic] of [
  [
    "define enum P as Exactly(int x) -> on x Between(int lo, int hi) -> on lo..hi Below(int limit) -> on < limit Above(int limit) -> on > limit AtMost(int limit) -> on <= limit AtLeast(int limit) -> on >= limit end fnc classify(int x): int { return match<int> x over P.Between(10,1) -> 42, _ -> 0 end; } pub fnc main(): int { return classify(5); }",
    "empty"
  ],
  [
    "define enum P as Exactly(int x) -> on x Between(int lo, int hi) -> on lo..hi Below(int limit) -> on < limit Above(int limit) -> on > limit AtMost(int limit) -> on <= limit AtLeast(int limit) -> on >= limit end fnc classify(int x): int { return match<int> x over P.Below(-9223372036854775808) -> 42, _ -> 0 end; } pub fnc main(): int { return classify(5); }",
    "empty"
  ],
  [
    "define enum P as Exactly(int x) -> on x Between(int lo, int hi) -> on lo..hi Below(int limit) -> on < limit Above(int limit) -> on > limit AtMost(int limit) -> on <= limit AtLeast(int limit) -> on >= limit end fnc classify(int x): int { return match<int> x over P.Above(9223372036854775807) -> 42, _ -> 0 end; } pub fnc main(): int { return classify(5); }",
    "empty"
  ],
  [
    "define enum P as Exactly(int x) -> on x Between(int lo, int hi) -> on lo..hi Below(int limit) -> on < limit Above(int limit) -> on > limit AtMost(int limit) -> on <= limit AtLeast(int limit) -> on >= limit end fnc classify(int x): int { return match<int> x over P.AtMost(0) -> 42, P.AtLeast(0) -> 0 end; } pub fnc main(): int { return classify(5); }",
    "overlapping"
  ],
  [
    "define enum P as Exactly(int x) -> on x Between(int lo, int hi) -> on lo..hi Below(int limit) -> on < limit Above(int limit) -> on > limit AtMost(int limit) -> on <= limit AtLeast(int limit) -> on >= limit end fnc classify(int x): int { return match<int> x over P.Below(0) -> 42, P.Above(0) -> 0 end; } pub fnc main(): int { return classify(5); }",
    "uncovered value 0"
  ],
  [
    "define enum P as Exactly(int x) -> on x Between(int lo, int hi) -> on lo..hi Below(int limit) -> on < limit Above(int limit) -> on > limit AtMost(int limit) -> on <= limit AtLeast(int limit) -> on >= limit end fnc classify(int x): int { return match<int> x over P.Between(-9223372036854775808,9223372036854775807) -> 42, _ -> 0 end; } pub fnc main(): int { return classify(5); }",
    "unreachable wildcard"
  ],
  [
    "define enum P as Exactly(int x) -> on x Between(int lo, int hi) -> on lo..hi Below(int limit) -> on < limit Above(int limit) -> on > limit AtMost(int limit) -> on <= limit AtLeast(int limit) -> on >= limit end fnc classify(int x): int { return match<int> x over P.Between(1) -> 42, _ -> 0 end; } pub fnc main(): int { return classify(5); }",
    "error:"
  ],
  [
    "define enum P as Exactly(int x) -> on x Between(int lo, int hi) -> on lo..hi Below(int limit) -> on < limit Above(int limit) -> on > limit AtMost(int limit) -> on <= limit AtLeast(int limit) -> on >= limit end fnc classify(int x): int { return match<int> x over P.Between(1,2,3) -> 42, _ -> 0 end; } pub fnc main(): int { return classify(5); }",
    "error:"
  ],
  [
    "define enum P as Exactly(int x) -> on x Between(int lo, int hi) -> on lo..hi Below(int limit) -> on < limit Above(int limit) -> on > limit AtMost(int limit) -> on <= limit AtLeast(int limit) -> on >= limit end fnc classify(int x): int { return match<int> x over P.Between(x,5) -> 42, _ -> 0 end; } pub fnc main(): int { return classify(5); }",
    "error:"
  ],
  [
    "define enum P as Exactly(int x) -> on x Between(int lo, int hi) -> on lo..hi Below(int limit) -> on < limit Above(int limit) -> on > limit AtMost(int limit) -> on <= limit AtLeast(int limit) -> on >= limit end fnc classify(int x): int { return match<int> x over P.Between(true,5) -> 42, _ -> 0 end; } pub fnc main(): int { return classify(5); }",
    "error:"
  ],
  [
    "define enum P as Exactly(int x) -> on x Between(int lo, int hi) -> on lo..hi Below(int limit) -> on < limit Above(int limit) -> on > limit AtMost(int limit) -> on <= limit AtLeast(int limit) -> on >= limit end fnc classify(int x): int { return match<int> x over P.Between(1,9223372036854775808) -> 42, _ -> 0 end; } pub fnc main(): int { return classify(5); }",
    "error:"
  ],
  [
    "define enum P as A(int x,int x) -> on x..x end fnc classify(int x): int { return match<int> x over P.A(5,7) -> 42, _ -> 0 end; } pub fnc main(): int { return classify(5); }",
    "error:"
  ],
  [
    "define enum P as A(int x,int y) -> on y..x end fnc classify(int x): int { return match<int> x over P.A(5,7) -> 42, _ -> 0 end; } pub fnc main(): int { return classify(5); }",
    "error:"
  ],
  [
    "define enum P as A(int x) -> on x B -> P.A end fnc classify(int x): int { return match<int> x over P.A -> 42, _ -> 0 end; } pub fnc main(): int { return classify(5); }",
    "error:"
  ]
])assert.throws(()=>compileProgramV2(source),new RegExp(diagnostic),source);
});
