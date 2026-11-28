import test from 'node:test';
import assert from 'node:assert/strict';
import {compileProgramV2,compileToProgramIRV2} from '../src/program-v2.mjs';
async function guest(source){
  const js=compileProgramV2(source);
  return import('data:text/javascript;charset=utf-8,'+encodeURIComponent(js));
}
const cases=[
  ['pub fnc main(): int { ^? 0; ^? -42; return 1; }',-42n],
  ['pub fnc main(): int { return? 0; return? 40+2; return 1; }',42n],
  ['pub fnc main(): int { ^?=0 42; ^?=0 0; return 1; }',0n],
  ['pub fnc main(): int { ^?=[1,42] 7; return?=[1,42] 42; return 1; }',42n],
  ['pub fnc main(): int { ^?=[-9223372036854775808,42] -9223372036854775808; return 1; }',-(1n<<63n)],
  ['pub fnc main(): bool { ^? false; ^? true; return false; }',true],
  ['pub fnc main(): bool { ^?=false false; return true; }',false],
  ['fnc get(): Option<int> { return Some(0); } pub fnc main(): int { ^? get(); return 42; }',0n],
  ['fnc get(): Option<int> { return None; } pub fnc main(): int { ^? get(); return 42; }',42n],
  ['fnc get(): Result<int,int> { return Ok(0); } pub fnc main(): int { ^? get(); return 42; }',0n],
  ['fnc get(): Result<int,int> { return Err(7); } pub fnc main(): int { ^? get(); return 42; }',42n],
  ['pub fnc main(): int { ^? match 0 over on 0 -> 0, default -> 7 end; ^? 42; return 1; }',42n],
];
for(const [source,expected] of cases)test(source,async()=>{
  assert.equal((await guest(source)).main(),expected);
});
test('one operand in checked IR and no evaluation after successful return',async()=>{
  const source='fnc attempt(): int { return 42; } fnc fail_late(int n): int { return 1/n; } pub fnc main(): int { ^?=[1,42] attempt(); ^? fail_late(0); return 1; }';
  const ir=compileToProgramIRV2(source);
  const fn=ir.functions.find(f=>f.name==='main');
  assert.equal(fn.body.kind,'local');
  assert.equal(fn.body.init.kind,'call');
  assert.equal(fn.body.body.yes.kind,'capture');
  assert.equal((await guest(source)).main(),42n);
});
test('invalid conditional return programs fail closed',()=>{
  for(const body of ['^? true; return 42;', '^? 0;', '^? "yes"; return 42;', '^?=[true] 42; return 1;',
    '^?=[true,42] 42; return 1;', '^?=[] 42; return 1;', '^?=[42,] 42; return 1;', '^?=[42,42] 42; return 1;',
    '^ ? 42; return 1;', 'return ? 42; return 1;', '^? =42 42; return 1;', 'val x = ^? 42; return x;', '^?; return 42;']){
    assert.throws(()=>compileProgramV2('pub fnc main(): int { '+body+' }'),/error:/,body);
  }
});
