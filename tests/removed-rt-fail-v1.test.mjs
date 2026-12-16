// Exact public conformance corpus: atto-platform-conformance #2240.
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {compile,compileToIR,compileUntrusted,check} from '../src/compiler.mjs';
import {compileProgramV2,compileToProgramIRV2,checkProgramV2,compileVerifiedStrict,compileAttoScalarV1,compileToAttoScalarIRV1,checkAttoScalarV1,tokenizeCountedProfileSource,tokenizeScheduledUnwindSource,tokenizeClosedMetadataProfileSource} from '../src/program-v2.mjs';
const cases=[
  [
    "plain",
    "afa5db6ef442bc326d11c171c3f08f6d589a312d"
  ],
  [
    "tab",
    "8d3917c73f7b9bac6b259001525d5dae221425f9"
  ],
  [
    "newline",
    "a6a4953196b188b66b2033fe7bb6773cfacbdd8f"
  ],
  [
    "block-trivia",
    "aaace0cafe42dd26b868edb5c3526e7723070785"
  ],
  [
    "line-trivia",
    "1e1beb99ba5a3b253dbe5160119f348e67abbf54"
  ],
  [
    "unreachable",
    "d5b262732080d1cb4c800d9b8eb6421f6c3d8812"
  ],
  [
    "comment-control",
    "c1e7995bdc505f1e7d371d6a31798c0f1d7d90b3"
  ],
  [
    "line-comment-control",
    "122a9ec6c752210efdca40213bcd9100678c7395"
  ]
];
const read=(id,sha)=>{
  const b=readFileSync(new URL('./fixtures/removed-rt-fail-v1/'+id+'.atto',import.meta.url));
  assert.equal(createHash('sha1').update('blob '+b.length+'\0').update(b).digest('hex'),sha);
  return b.toString('utf8');
};
for(const [id,sha] of cases) {
  test(id,async()=>{
    const source=read(id,sha);
    if(!id.endsWith('control')){
      for(const entry of [compile,compileToIR,compileUntrusted,check])
        assert.throws(()=>entry(source),/E_REMOVED_RT_FAIL/,entry.name);
    }else{
      const emitted=compile(source);
      const guest=await import('data:text/javascript;base64,'+Buffer.from(emitted).toString('base64'));
      assert.equal(guest.main(),42n);
    }
  });
}
test('ordinary names and opaque text do not impersonate the removed operation',async()=>{
  for(const source of [
    'fnc fail(): int { return 42; } pub fnc main(): int { return fail(); }',
    'fnc rt_failure(): int { return 42; } pub fnc main(): int { return rt_failure(); }',
    'pub fnc main(): int { return 42; } // rt fail'
  ]){
    const guest=await import('data:text/javascript;base64,'+Buffer.from(compile(source)).toString('base64'));
    assert.equal(guest.main(),42n);
  }
});

const programEntries=[compileProgramV2,compileToProgramIRV2,checkProgramV2,compileVerifiedStrict,compileAttoScalarV1,compileToAttoScalarIRV1,checkAttoScalarV1,tokenizeCountedProfileSource,tokenizeScheduledUnwindSource,tokenizeClosedMetadataProfileSource];
for(const [id,sha] of cases) {
  test('program-v2 '+id,async()=>{
    const source=read(id,sha);
    if(!id.endsWith('control')){
      for(const entry of programEntries)
        assert.throws(()=>entry(source),/E_REMOVED_RT_FAIL/,entry.name);
    }else{
      for(const entry of [compileProgramV2,compileAttoScalarV1]){
        const guest=await import('data:text/javascript;base64,'+Buffer.from(entry(source)).toString('base64'));
        assert.equal(guest.main(),42n);
      }
    }
  });
}
test('program-v2 keeps identifiers, literals and symbols distinct',()=>{
  for(const source of ['rt_failure','fail','rt + fail','#"rt fail"','let string s = "rt fail";','rt /* fail */ other'])
    assert.doesNotThrow(()=>tokenizeCountedProfileSource(source),source);
});
