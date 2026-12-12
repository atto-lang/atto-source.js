import test from 'node:test';
import assert from 'node:assert/strict';
import {compileProgramV2, compileToProgramIRV2, compileProgramIRV2} from '../src/program-v2.mjs';
import {validateProgramIRV2} from '../src/program-ir-v2.mjs';

const MIN = -(1n << 63n), MAX = (1n << 63n) - 1n;
const cuts = [MIN+1n,-4294967297n,-1n,0n,1n,4294967297n,MAX-1n];
const subjects = [MIN,MIN+1n,-4294967297n,-4294967296n,-1n,0n,1n,4294967296n,4294967297n,MAX-1n,MAX];
const orders = [[0,1,2],[0,2,1],[1,0,2],[1,2,0],[2,0,1],[2,1,0]];
const ops = ['Below','Exactly','Above'];
const decl = 'define enum P as Below(int limit) -> on < limit Exactly(int x) -> on x Above(int limit) -> on > limit end ';
const classify = (x, cut) => x < cut ? 0n : x === cut ? 1n : 2n;

test('all six named range arm orders agree with signed i64 comparison', async () => {
  let checks = 0;
  for (const cut of cuts) for (const order of orders) {
    const arms = order.map(i => `P.${ops[i]}(${cut}) -> ${i}`).join(', ');
    // Fixed-width ternary encoding is injective for eleven outputs in {0,1,2}.
    // The maximum encoded value is 3^11-1, far below i64 overflow.
    const terms = subjects.map((x,i) => `(classify(${x}) * ${3n**BigInt(i)})`);
    const source = decl + `fnc classify(int x): int { return match<int> x over ${arms} end; } pub fnc main(): int { return ${terms.join(' + ')}; }`;
    const expected = subjects.reduce((sum,x,i) => sum + classify(x,cut)*3n**BigInt(i),0n);
    const ir = validateProgramIRV2(JSON.parse(JSON.stringify(compileToProgramIRV2(source))));
    const esm = compileProgramIRV2(ir);
    assert.equal(esm, compileProgramV2(source));
    const mod = await import('data:text/javascript;charset=utf-8,' + encodeURIComponent(esm));
    assert.equal(mod.main(),expected,`cut=${cut}, order=${order.join(',')}`);
    checks += subjects.length;
  }
  assert.equal(checks,462);
});
