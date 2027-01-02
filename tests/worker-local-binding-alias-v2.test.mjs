import test from 'node:test';
import assert from 'node:assert/strict';
import {transpile_to_worker,extract_rir1,extract_rir2} from '../src/transpile-worker.mjs';

async function execute({module_source}){
  const mod=await import('data:text/javascript;base64,'+Buffer.from(module_source).toString('base64'));
  const tenant=await mod.create_tenant({tenant:'binding',generation:1});
  return (await tenant.on_message()).value;
}
const leaf='fnc bump(int n): int { let y = n; set y <- y + 1; return y; } ';
const main=expr=>'pub fnc main(): int { return '+expr+'; }';
test('calls use fresh slots and checked arithmetic',async()=>{
  assert.equal(await execute(transpile_to_worker(leaf+main('bump(bump(18)) + bump(21)'))),'42');
  await assert.rejects(execute(transpile_to_worker(leaf+main('bump(9223372036854775807)'))),/E_GUEST_PANIC_1/);
});
test('leaf admission and proof boundaries',()=>{
  for(const source of [leaf+leaf+main('1'),leaf+main('n'),leaf+main('y'),leaf+main('bump(true)'),
    leaf+main('bump()'),leaf+main('bump(1,2)'),leaf+main('missing(1)'),
    leaf+'pub fnc main(): int { const bump = 1; return bump(1); }',
    'fnc looped(int n): int { return looped(n); } '+main('1')])
    assert.throws(()=>transpile_to_worker(source),{name:'TranspileError'});
  for(const extract of [extract_rir1,extract_rir2])assert.throws(()=>extract(leaf+main('bump(1)')),{name:'TranspileError'});
});
test('signed i64 XOR round trips through calls',async()=>{
  const flip='fnc flip(int n): int { const mask = -43; return n ^^ mask; } ';
  for(const n of [-9223372036854775808n,-1n,0n,42n,9223372036854775807n]){
    for(const [expr,expected] of [['flip('+n+')',n ^ -43n],['flip(flip('+n+'))',n]])
      assert.equal(await execute(transpile_to_worker(flip+main(expr))),String(expected));
  }
});
