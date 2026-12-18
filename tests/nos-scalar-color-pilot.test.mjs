import test from 'node:test';
import assert from 'node:assert/strict';
import {compile,compileToIR} from '../src/compiler.mjs';

test('negative aliases preserve ordinary scalar output and typed IR',async()=>{
  for(const kind of ['fnc','routine']){
    const baseline='pub '+kind+' main(): int { return 42; }';
    const expected=compile(baseline);
    for(const marker of ['nos','nosusp']){
      const source='pub '+marker+' '+kind+' main(): int { return 42; }';
      assert.equal(compile(source),expected);
      assert.deepEqual(compileToIR(source),compileToIR(baseline));
      const guest=await import('data:text/javascript,'+encodeURIComponent(compile(source)));
      assert.equal(guest.main(),42n);
    }
  }
});

test('duplicate/conflicting colors fail before scalar emission',()=>{
  for(const a of ['nos','nosusp','susp','suspends','⧖','∂'])
    for(const b of ['nos','nosusp','susp','suspends','⧖','∂']){
      if(!['nos','nosusp'].includes(a)&&!['nos','nosusp'].includes(b))continue;
      const source='pub '+a+' '+b+' fnc main(): int { return 42; }';
      for(const compiler of [compile,compileToIR])
        assert.throws(()=>compiler(source),/E_DUPLICATE_EFFECT/,source);
    }
});

test('ordinary identifier spellings remain valid and positive suspension is still unsupported',async()=>{
  const source='pub fnc main(int nos,int nosusp): int { return nos+nosusp; }';
  const guest=await import('data:text/javascript,'+encodeURIComponent(compile(source)));
  assert.equal(guest.main(20n,22n),42n);
  for(const marker of ['nos','nosusp']){
    assert.throws(()=>compile('pub '+marker+' fnc main(): int { return await 42; }'));
    assert.throws(()=>compileToIR('pub '+marker+' fnc main(): int { return await 42; }'));
  }
  for(const marker of ['susp','suspends','⧖','∂'])
    assert.throws(()=>compile('pub '+marker+' fnc main(): int { return 42; }'),/E_SUSPENDS_UNSUPPORTED/);
});

test('all positive duplicate aliases and negative pipeline/dead-branch controls',()=>{
  for(const a of ['susp','suspends','⧖','∂'])
    for(const b of ['susp','suspends','⧖','∂'])
      for(const compiler of [compile,compileToIR])
        assert.throws(()=>compiler('pub '+a+' '+b+' fnc main(): int { return 42; }'),/E_DUPLICATE_EFFECT/);
  for(const marker of ['nos','nosusp'])
    for(const body of ['return 42 |> await;','if false { return await 42; } return 42;'])
      for(const compiler of [compile,compileToIR])
        assert.throws(()=>compiler('pub '+marker+' fnc main(): int { '+body+' }'));
});
