import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {compileProgramV2} from '../src/program-v2.mjs';

test('compiled scoped settlement guest: all 32 cases agree with the explicit oracle', async () => {
  const source = readFileSync(new URL('./fixtures/scoped-settlement-truth-table.atto', import.meta.url), 'utf8');
  const esm = compileProgramV2(source);
  const guest = await import('data:text/javascript;charset=utf-8,' + encodeURIComponent(esm));
  assert.equal(guest.main(), 42n);
});
