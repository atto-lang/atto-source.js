import test from 'node:test';
import assert from 'node:assert/strict';
import {compileProgramV2,compileToProgramIRV2,ProgramCompileError} from '../src/program-v2.mjs';

// program-v2 does not implement marked callable continuations yet.
// These tests certify admission only; rejection of a marked positive is
// UNSUPPORTED, not passing the language's positive conformance fixture.
const main=body=>'pub fnc main(): int { '+body+' }';
const inputs=[
  'return await 42;',
  'return 42 |> await;',
  'return true ? 42 : await 41;',
  'return false ? await 41 : 42;',
  'return (await (40 + 2));'
];
for(const body of inputs){
  test('unmarked explicit await is rejected before IR/ESM: '+body,()=>{
    for(const compile of [compileToProgramIRV2,compileProgramV2]){
      assert.throws(()=>compile(main(body)),e=>e instanceof ProgramCompileError&&/E_SUSPEND:/.test(e.message));
    }
  });
}
for(const marker of ['susp','suspends','⧖','∂']){
  test('marked callable remains explicitly unsupported: '+marker,()=>{
    for(const body of ['return 42;','return await 42;']){
      assert.throws(()=>compileProgramV2('pub '+marker+' fnc main(): int { '+body+' }'),
        e=>e instanceof ProgramCompileError&&/E_SUSPENDS_UNSUPPORTED/.test(e.message));
    }
  });
}
test('ordinary scalar and comment lookalike still compile and execute',async()=>{
  const source='// await 41 and susp fnc\n'+main('return 40 + 2;');
  const output=compileProgramV2(source);
  const ns=await import('data:text/javascript;charset=utf-8,'+encodeURIComponent(output));
  assert.equal(ns.main(),42n);
});
