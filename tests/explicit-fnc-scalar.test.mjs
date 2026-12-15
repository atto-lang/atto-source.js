import {test} from 'node:test';
import assert from 'node:assert/strict';
import {compile, check} from '../src/compiler.mjs';
const src=(decl,call='f(41)')=>`pub fnc main(): int { ${decl} return ${call}; }`;
async function guest(source){
  const js=compile(source);
  assert.equal(check(source),true);
  assert.equal(js,compile(source));
  return (await import('data:text/javascript;charset=utf-8,'+encodeURIComponent(js))).main();
}
test('explicit fnc scalar spellings execute and emit identical ESM',async()=>{
  const base=src('const fnc f = |int x|: int -> x + 1;');
  for(const decl of [
    'fnc f = |int x|: int -> x + 1;',
    'fnc f = (int x): int -> x + 1;',
    'const f = fnc(int x): int -> x + 1;',
    'const fnc f = (int x): int -> x + 1;',
  ]){
    const source=src(decl);
    assert.equal(compile(source),compile(base),source);
    assert.equal(await guest(source),42n);
  }
  assert.equal(await guest(src('fnc f = (): int -> 42;','f()')),42n);
  assert.equal(await guest('fnc f = (int x): int -> x + 1; pub fnc main(): int { return f(41); }'),42n);
});
test('unmarked heads and malformed marked heads remain rejected',()=>{
  for(const decl of [
    'const f = (int x): int -> x;',
    'fnc f = (int x) -> x;',
    'fnc f = (int x): int -> x',
    'fnc f = (int x, int x): int -> x;',
    'fnc f = (x): int -> x;',
    'const f = fnc(int x): bool -> x;',
    'const f = fnc(int x): int -> { return x; };',
  ]) assert.throws(()=>compile(src(decl)),undefined,decl);
  assert.throws(()=>compile(src('fnc f = (int x): int -> x;','f(true)')),{code:'E_TYPE'});
});
test('checked overflow and comments are preserved',async()=>{
  const source=src('fnc f = (int x): int -> x + 1;','f(9223372036854775807)');
  const mod=await import('data:text/javascript;charset=utf-8,'+encodeURIComponent(compile(source)));
  assert.throws(()=>mod.main(),/E_OVERFLOW/);
  assert.equal(await guest('/* fnc f = (int x): int -> x; */ pub fnc main(): int { return 40 + 2; }'),42n);
});
