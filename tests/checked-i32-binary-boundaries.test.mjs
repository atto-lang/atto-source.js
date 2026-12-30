import test from 'node:test';
import assert from 'node:assert/strict';
import {compileCheckedI32GuardedV1 as compile} from '../src/checked-i32-guarded-v1.mjs';

const min = -2147483648n, max = 2147483647n;
const operands = [min, min + 1n, -65536n, -1n, 0n, 1n, 2n, 65535n, max - 1n, max];
const operations = [['+', (a,b) => a+b], ['-', (a,b) => a-b], ['*', (a,b) => a*b]];
const inRange = v => min <= v && v <= max;
const load = async (source, staticAdmission) => (await import('data:text/javascript,' + encodeURIComponent(compile(source, {staticAdmission})))).main;

// One source program per (operation, right operand); left operand is dynamic.
// This closed profile does not claim division, remainder, or general compiler support.
test('checked i32 source-to-ESM binary boundary matrix', async () => {
  let values=0, traps=0, admitted=0, denied=0, staticValues=0;
  for (const [symbol, oracle] of operations) for (const b of operands) {
    const source = `pub fnc main(i32 x): i32 { return x ${symbol} (${b}); }`;
    const runtime = await load(source, false);
    for (const a of operands) {
      const expected=oracle(a,b), label=`${a} ${symbol} ${b}`;
      if (inRange(expected)) { assert.equal(runtime(a), expected, label); values++; }
      else { assert.throws(() => runtime(a), e => e instanceof RangeError && e.message === 'E_I32_OVERFLOW', label); traps++; }
    }
    // Each expression is affine in x, so endpoint checks establish full-domain
    // range safety, not merely safety on the sampled runtime inputs.
    if (inRange(oracle(min,b)) && inRange(oracle(max,b))) {
      const checked = await load(source, true); admitted++;
      for (const a of operands) { assert.equal(checked(a), oracle(a,b)); staticValues++; }
    } else {
      assert.throws(() => compile(source, {staticAdmission:true}), /E_CHECKED_I32_UNPROVEN/); denied++;
    }
  }
  assert.equal(values + traps, 300);
  assert.equal(admitted + denied, 30);
  assert.equal(admitted, 4);
  assert.equal(denied, 26);
  assert.equal(staticValues, 40);
  assert.ok(values > 0 && traps > 0);
  console.log(JSON.stringify({profile:'checked-i32-guarded-v1',values,traps,admitted,denied,staticValues,division_and_remainder:'NOT_IN_PROFILE'}));
});
