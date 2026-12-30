import test from 'node:test';
import assert from 'node:assert/strict';
import {compile} from '../src/compiler.mjs';

const source = (body, call) =>
  `pub fnc main(): int { const f = <int> |int x| -> ${body}; return ${call}; }`;
const run = async code => (await import('data:text/javascript,' + encodeURIComponent(code))).main();

test('nested unary calls retain a single outer worker and checked inner arithmetic', async () => {
  for (const [body, call, result] of [
    ['x + 1', 'f(f(40))', 42n],
    ['x - 3', 'f(f(-1))', -7n],
    ['x * -2', 'f(f(f(2 + 3)))', -40n],
    ['x', 'f(f(-9223372036854775808))', -(1n << 63n)],
  ]) {
    const code = compile(source(body, call));
    assert.equal(code.split('export function main()')[1].match(/_lambda\(/g)?.length, 1);
    assert.equal(await run(code), result);
  }
});

test('traps survive in an inner call, even when later arithmetic would cancel them', async () => {
  const code = compile(source('x + 1', 'f(f(9223372036854775807) - 2)'));
  await assert.rejects(run(code), /E_OVERFLOW/);
  await assert.rejects(run(compile(source('5', 'f(f(9223372036854775807 + 1))'))), /E_OVERFLOW/);
});

test('invalid nested argument type and arity fail before emission', () => {
  assert.throws(() => compile(source('x', 'f(f(true))')), /E_TYPE/);
  assert.throws(() => compile(source('x', 'f(f())')), /E_ARITY/);
});
