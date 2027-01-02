import test from 'node:test';
import assert from 'node:assert/strict';
import {compileProgramV2} from '../src/program-v2.mjs';

async function execute(body) {
  const source='pub fnc main(): int { let int q = 0; '+body+' return q; }';
  const esm=compileProgramV2(source);
  const module=await import('data:text/javascript;charset=utf-8,'+encodeURIComponent(esm));
  return module.main();
}

test('legacy conditional int-let assignment lowers through checked scalar join',async()=>{
  assert.equal(await execute('if 1 eq 1 then q = 7; fi'),7n);
  assert.equal(await execute('if 1 eq 2 then q = 7; fi'),0n);
});

test('legacy conditional assignment cannot mutate immutable local',()=>{
  const source='pub fnc main(): int { val int q = 0; if 1 eq 1 then set q <- 7; fi return q; }';
  assert.throws(()=>compileProgramV2(source),/E_SCALAR_SET/);
});

test('legacy conditional assignment remains bounded to one branch level',()=>{
  const source='pub fnc main(): int { let int q = 0; if 1 eq 1 then if 1 eq 1 then set q <- 7; fi fi return q; }';
  assert.throws(()=>compileProgramV2(source),/E_SCALAR_SET_SCOPE/);
});
