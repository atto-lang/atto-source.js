import test from 'node:test';
import assert from 'node:assert/strict';
import {compileAttoScalarV1,compileProgramV2} from '../src/program-v2.mjs';

let serial=0;
async function run(source, compile=compileAttoScalarV1) {
  const esm=compile(source);
  const guest=await import('data:text/javascript;base64,'+Buffer.from(esm).toString('base64')+'#'+(++serial));
  return guest.main();
}
const scalar=expr=>'pub fnc main(): int { return '+expr+'; }';

test('checked quotient is signed integer, truncates toward zero and associates left', async()=>{
  for (const compile of [compileAttoScalarV1,compileProgramV2]) {
    for (const [expr,expected] of [
      ['Integer.div_trunc(-7, 3)',-2n],['Integer.div_trunc(7, -3)',-2n],['Integer.div_trunc(-7, -3)',2n],
      ['Integer.div_trunc(7, 3) * 21',42n],['Integer.div_trunc(Integer.div_trunc(84, 2), 2)',21n],['1 + Integer.div_trunc(82, 2)',42n],
      ['Integer.div_trunc(9223372036854775807, 1)',9223372036854775807n],
      ['Integer.div_trunc(-9223372036854775808, 1)',-9223372036854775808n],
      ['Integer.div_trunc(9007199254740993, 1)',9007199254740993n]
    ]) assert.equal(await run(scalar(expr),compile),expected,expr);
  }
});
test('named remainder and modulus are distinct; raw percent remains rejected',async()=>{
  for(const [expr,expected] of [
    ['Integer.rem(-7,3)',-1n],['Integer.rem(7,-3)',1n],
    ['Integer.rem(-9223372036854775808,-1)',0n],['Integer.mod(-7,3)',2n],
    ['Integer.mod(-7,-3)',2n]
  ]) assert.equal(await run(scalar(expr)),expected,expr);
  assert.throws(()=>compileAttoScalarV1(scalar('7 % 3')), /reserved/);
});
test('checked dynamic division failures are distinct provisional root errors',async()=>{
  const source=(expr,arg)=>'pub fnc checked(int d): int { return '+expr+'; } pub fnc main(): int { return checked('+arg+'); }';
  await assert.rejects(run(source('Integer.div_trunc(7, d)','0')),e=>e instanceof RangeError&&e.message==='ORES_I64_DIVISION_BY_ZERO: checked signed 64-bit division by zero');
  await assert.rejects(run(source('Integer.div_trunc(-9223372036854775808, d)','-1')),e=>e instanceof RangeError&&e.message==='ORES_I64_OVERFLOW: checked signed 64-bit overflow');
  await assert.rejects(run(source('Integer.rem(7,d)','0')),e=>e instanceof RangeError&&e.message==='ORES_I64_DIVISION_BY_ZERO: checked signed 64-bit remainder by zero');
});
test('division does not admit noninteger operands',()=>{
  assert.throws(()=>compileProgramV2(scalar('Integer.div_trunc(true, 1)')));
  assert.throws(()=>compileProgramV2(scalar('Integer.div_trunc(1, false)')));
});
test('slash on two integers is refused wherever an expression may stand',()=>{
  const refused=/E_INT_DIVISION: '\/' on two integers gives a double.*Integer\.div_trunc\(a, b\).* at 1:\d+/;
  for(const compile of [compileAttoScalarV1,compileProgramV2])
    for(const expr of ['7 / 2','7/2','1 + 8 / 3 * 2','1 / 0','true ? 42 : 1 / 0','Integer.div_trunc(7 / 2, 1)','Integer.rem(7 / 2, 1)'])
      assert.throws(()=>compile(scalar(expr)),refused,expr);
  for(const source of [
    'pub fnc main(): int { val int n = 7 / 2; return n; }',
    'fnc half(int a): int { return a / 2; } pub fnc main(): int { return half(8); }',
    'fnc unused(int a): int { return a / 2; } pub fnc main(): int { return 1; }',
    'define class A as pub mtd half(int x): int { return x / 2; } end pub fnc main(): int { val a = new A(); return a.half(8); }'])
    assert.throws(()=>compileProgramV2(source),refused,source);
  for(const expr of ['Integer.div_trunc(7)','Integer.div_trunc(7, 2, 1)','Integer.div_floor(7, 2)'])
    assert.throws(()=>compileProgramV2(scalar(expr)),/error: program v2: Integer\./,expr);
});
test('slash on two floats still divides',async()=>{
  assert.equal(await run('pub fnc main(): float { return 7.0 / 2.0; }',compileProgramV2),3.5);
});
