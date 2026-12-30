import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { compile } from '../src/compiler.mjs';
import { signal, computed, effect, batch } from '../src/reactive-state-v1.mjs';

test('compiled Atto scalar functions in a host reactive diamond and cutoff', async () => {
  const source = await readFile(new URL('./fixtures/reactive-scalars.atto', import.meta.url), 'utf8');
  const guest = await import('data:text/javascript;base64,' + Buffer.from(compile(source)).toString('base64'));
  const x = signal(1n);
  const a = computed(() => guest.twice(x.get()));
  const b = computed(() => guest.triple(x.get()));
  const total = computed(() => guest.combine(a.get(), b.get()));
  const parity = computed(() => guest.parity(x.get()));
  const totals = [], bits = [];
  const stop = effect(() => { totals.push(total.get()); });
  const off = effect(() => { bits.push(parity.get()); });
  batch(() => { x.set(2n); x.set(3n); });
  x.set(4n);
  stop(); off();
  assert.deepEqual(totals, [5n, 15n, 20n]);
  assert.deepEqual(bits, [1n, 0n]);
});

test('a failed refresh retries transitively on the next write', () => {
  const x = signal(1), seen = [];
  const y = computed(() => {
    if (!x.get()) throw Error('zero');
    return 2 * x.get();
  });
  const z = computed(() => y.get() + 1);
  const stop = effect(() => { seen.push(z.get()); });
  assert.throws(() => x.set(0), /zero/);
  x.set(3);
  stop();
  assert.deepEqual(seen, [3, 7]);
});

test('a transform cannot publish a nested write or register effects', () => {
  const x = signal(1), y = signal(0);
  assert.throws(() => x.update(v => { y.set(1); return v; }), /WRITE_IN_COMPUTED/);
  assert.throws(() => computed(() => effect(() => {})).get(), /E_REACTIVE_EFFECT_IN_COMPUTED/);
  assert.equal(y.get(), 0);
});
