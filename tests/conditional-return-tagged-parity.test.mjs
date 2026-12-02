import test from 'node:test';
import assert from 'node:assert/strict';
import {compileProgramV2,compileToProgramIRV2} from '../src/program-v2.mjs';
import {validateProgramIRV2} from '../src/program-ir-v2.mjs';

async function execute(source) {
  const js=compileProgramV2(source);
  return (await import('data:text/javascript;charset=utf-8,'+encodeURIComponent(js))).main();
}
for(const marker of ['^?','return?']){
  test(marker+' bool Option approves false, not payload truthiness',async()=>{
    assert.equal(await execute('pub fnc main(): bool { val Option<bool> x=Option.some(false); '+marker+' x; return true; }'),false);
    assert.equal(await execute('pub fnc main(): bool { val Option<bool> x=Option.none(); '+marker+' x; return true; }'),true);
    assert.equal(await execute('pub fnc main(): bool { val Option<bool> x=Option.some(true); '+marker+' x; return false; }'),true);
  });
  test(marker+' private text Result approves zero and rejects Err',async()=>{
    assert.equal(await execute('fnc get(): Result<int,String> { return Ok(0); } pub fnc main(): int { '+marker+' get(); return 42; }'),0n);
    assert.equal(await execute('fnc get(): Result<int,String> { return Err("no"); } pub fnc main(): int { '+marker+' get(); return 42; }'),42n);
  });
}
test('typed tagged approval rejects wrong return type and explicit tagged selector',()=>{
  for(const body of ['^? x; return 42;','^?=false x; return 42;']){
    assert.throws(()=>compileProgramV2('pub fnc main(): int { val Option<bool> x=Option.some(false); '+body+' }'),/error:/);
  }
  assert.throws(()=>compileProgramV2('pub fnc main(): bool { val Option<bool> x=Option.some(false); return?=false x; return true; }'),/error:/);
});
test('verified IR prevents bool payload being read as integer or on wrong edge',()=>{
  const src='pub fnc main(): bool { val Option<bool> x=Option.some(false); ^? x; return true; }';
  const ir=compileToProgramIRV2(src);
  const body=ir.functions.find(f=>f.name==='main').body.body;
  assert.equal(body.kind,'adtMatch');
  assert.equal(body.adt,'option<bool>');
  const some=body.arms.find(a=>a.tag==='Some');
  assert.equal(some.body.kind,'boolCapture');
  const wrong=structuredClone(ir);
  wrong.functions.find(f=>f.name==='main').body.body.arms[0].body.kind='capture';
  assert.throws(()=>validateProgramIRV2(wrong),/error:/);
  const escaped=structuredClone(ir);
  const match=escaped.functions.find(f=>f.name==='main').body.body;
  match.arms.find(a=>a.tag==='None').body={kind:'boolCapture',slot:some.slot};
  assert.throws(()=>validateProgramIRV2(escaped),/error:/);
});
