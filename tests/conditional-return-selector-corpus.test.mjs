import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {compileProgramV2} from '../src/program-v2.mjs';
import {selectorCases} from './fixtures/conditional-return-selector-corpus.mjs';

const raw = readFileSync(new URL('./fixtures/conditional-return-selector-corpus.mjs', import.meta.url));
assert.equal(createHash('sha1').update(Buffer.from('blob '+raw.length+'\0','ascii')).update(raw).digest('hex'),
  'f65c58970c2e23335c03660e8fe96a0bf2b94b58');
const cases = selectorCases();
assert.equal(cases.length, 318);
assert.equal(new Set(cases.map(c => c.id)).size, 318);
assert.equal(cases.filter(c=>c.expect==='accept').length, 314);
assert.equal(cases.filter(c=>c.expect==='reject').length, 4);

for (const c of cases) {
  test('shared signed selector: '+c.id, async () => {
    if (c.expect==='reject') {
      assert.throws(()=>compileProgramV2(c.source), /error:/, c.id);
      // A rejection may not poison the next compilation.
      const recovery = compileProgramV2('pub fnc main(): int { return 42; }');
      const guest = await import('data:text/javascript;charset=utf-8,'+encodeURIComponent(recovery));
      assert.equal(guest.main(),42n);
      return;
    }
    const output=compileProgramV2(c.source);
    assert.equal(typeof output,'string');
    assert.ok(output.length > 0);
    assert.equal(compileProgramV2(c.source),output,c.id+' deterministic emission');
    const guest=await import('data:text/javascript;charset=utf-8,'+encodeURIComponent(output));
    assert.equal(typeof guest.main,'function');
    assert.equal(guest.main(),BigInt(c.expectedReturn),c.id);
  });
}
