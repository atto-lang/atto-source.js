import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {compileAttoScalarV1} from '../src/program-v2.mjs';

test('actual emitted ESM executes the exact shared RNG map guest', async () => {
  const source = readFileSync(new URL('./fixtures/random-u32-map-guest-v1.atto', import.meta.url), 'utf8');
  const esm = compileAttoScalarV1(source);
  assert.equal(typeof esm, 'string');
  const guest = await import('data:text/javascript;base64,' + Buffer.from(esm).toString('base64'));
  assert.equal(typeof guest.main, 'function');
  assert.equal(guest.main(), 42n);
  console.log('RANDOM_U32_MAP_GUEST_PASS cases=14');
});

test('actual emitted ESM executes shared Philox candidate (26 cases)', async () => {
  const source = readFileSync(new URL('./fixtures/philox-word-at-v1.atto', import.meta.url), 'utf8');
  const esm = compileAttoScalarV1(source);
  assert.equal(typeof esm, 'string');
  const guest = await import('data:text/javascript;base64,' + Buffer.from(esm).toString('base64'));
  assert.equal(typeof guest.main, 'function');
  assert.equal(guest.main(), 42n);
  console.log('PHILOX_WORD_AT_GUEST_PASS cases=26');
});
