import test from 'node:test';
import assert from 'node:assert/strict';
import {compile, check, compileToIR} from '../src/compiler.mjs';

const guest = (marker, slot='fnc', binding='const') => [
  'pub fnc main(): int {',
  '  '+binding+' inc: '+slot+'(int) -> int =',
  '    '+marker+' |int x| : int -> x + 1;',
  '  return inc(41);',
  '}',
].join('\n');

test('ordinary typed lambda executes with an int result', async () => {
  const esm = compile(guest(''));
  const mod = await import('data:text/javascript,'+encodeURIComponent(esm));
  assert.equal(mod.main(),42n);
});

for (const marker of ['suspends','susp','⧖','∂']) {
  test(marker+' keeps its declared effect without await', () => {
    for (const entry of [compile,check,compileToIR]) {
      for (const binding of ['const','val'])
        assert.throws(() => entry(guest(marker,'fnc',binding)),
          /E_CALLBACK_EFFECT: expected non-suspending fnc, received suspends lambda at 3:5$/);
    }
  });
}

test('matching effect is still outside the executable scalar profile', () => {
  assert.throws(() => compile(guest('suspends','suspends fnc')), /E_SUSPENDS_UNSUPPORTED/);
});
test('effect outside a typed slot keeps the existing diagnostic', () => {
  assert.throws(() => compile('pub suspends fnc main(): int { return 42; }'), /E_SUSPENDS_UNSUPPORTED/);
});
