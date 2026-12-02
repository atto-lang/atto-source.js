import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {compileProgramV2} from '../src/program-v2.mjs';
import {selectorCases} from './fixtures/conditional-return-selector-corpus.mjs';

const fixtures = [
  ['conditional-return-selector-corpus.mjs', 'f65c58970c2e23335c03660e8fe96a0bf2b94b58'],
  ['conditional-return-selector-corpus.test.mjs', 'e297d03f3c71e6ede5f64e1f1d69fe65dcaf1b70'],
];
for (const [name, sha] of fixtures) {
  const bytes = readFileSync(new URL('./fixtures/' + name, import.meta.url));
  const actual = createHash('sha1').update('blob ' + bytes.length + '\0').update(bytes).digest('hex');
  assert.equal(actual, sha, name);
}

test('exact shared selector corpus through compiled JavaScript ESM', async () => {
  const cases = selectorCases();
  assert.equal(cases.length, 318);
  assert.equal(new Set(cases.map(c => c.id)).size, 318);
  let accepted = 0, rejected = 0;
  for (const c of cases) {
    if (c.expect === 'reject') {
      assert.throws(() => compileProgramV2(c.source), /error:/, c.id);
      rejected++;
      continue;
    }
    assert.equal(c.expect, 'accept', c.id);
    const generated = compileProgramV2(c.source);
    assert.ok(generated.length > 0, c.id);
    assert.equal(compileProgramV2(c.source), generated, c.id + ' deterministic ESM');
    const module = await import('data:text/javascript;charset=utf-8,' + encodeURIComponent(generated));
    const actual = module.main();
    assert.equal(typeof actual, 'bigint', c.id);
    assert.equal(actual, BigInt(c.expectedReturn), c.id);
    accepted++;
  }
  assert.equal(accepted, 314);
  assert.equal(rejected, 4);
  console.log('JS_SHARED_SELECTOR_PASS accepted=' + accepted + ' rejected=' + rejected);
});
