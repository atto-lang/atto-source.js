import test from 'node:test';
import assert from 'node:assert/strict';
import {compileProgramV2} from '../src/program-v2.mjs';

async function execute(body){
  const esm=compileProgramV2('pub fnc main(): int { '+body+' }');
  const ns=await import('data:text/javascript;charset=utf-8,'+encodeURIComponent(esm));
  return ns.main();
}

test('explicit mutable int and copied const are independent',async()=>{
  assert.equal(await execute('let mut int v = 21; const int y = v; set v <- 20; return v + y + 1;'),42n);
  await assert.rejects(execute('let mut int v = 21; const int y = v; set v = 20; return v + y + 1;'),{code:'E_EXPLICIT_SET_REQUIRED'});
  assert.equal(await execute('let int v = 21; const int y = v; set v <- 20; return v + y + 1;'),42n);
});
test('copy stays a fixed scalar and cannot become a writable alias',()=>{
  for(const update of ['set y = 20;','set y <- 20;']){
    assert.throws(()=>compileProgramV2('pub fnc main(): int { let mut int v = 21; const int y = v; '+update+' return y; }'),update.includes('=')?/E_EXPLICIT_SET_REQUIRED/:/E_OWNERSHIP/);
  }
});
test('explicit mutable int does not widen nominal, bool or string admission',()=>{
  for(const decl of ['let mut bool v = true;','let mut string v = "x";','let mut Foo v = new Foo();'])
    assert.throws(()=>compileProgramV2('pub fnc main(): int { '+decl+' return 42; }'));
});
