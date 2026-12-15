import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {compileAttoScalarV1, compileProgramV2} from '../src/program-v2.mjs';

// These shared guests have typed bool/Option signatures. The int-only scalar-v1
// contract deliberately rejects them; exercise the actual typed program-v2 compiler
// without editing either canonical guest or silently falling back between profiles.

test('actual emitted ESM executes the exact shared RNG map guest', async () => {
  const source = readFileSync(new URL('./fixtures/random-u32-map-guest-v1.atto', import.meta.url), 'utf8');
  assert.throws(() => compileAttoScalarV1(source), /scalar-v1 admits only int fnc signatures/);
  const esm = compileProgramV2(source);
  assert.equal(typeof esm, 'string');
  const guest = await import('data:text/javascript;base64,' + Buffer.from(esm).toString('base64'));
  assert.equal(typeof guest.main, 'function');
  assert.equal(guest.main(), 42n);
  console.log('RANDOM_U32_MAP_GUEST_PASS cases=14');
});

test('actual emitted ESM executes shared Philox candidate (26 cases)', async () => {
  const source = readFileSync(new URL('./fixtures/philox-word-at-v1.atto', import.meta.url), 'utf8');
  assert.throws(() => compileAttoScalarV1(source), /scalar-v1 admits only int fnc signatures/);
  const esm = compileProgramV2(source);
  assert.equal(typeof esm, 'string');
  const guest = await import('data:text/javascript;base64,' + Buffer.from(esm).toString('base64'));
  assert.equal(typeof guest.main, 'function');
  assert.equal(guest.main(), 42n);
  console.log('PHILOX_WORD_AT_GUEST_PASS cases=26');
});
