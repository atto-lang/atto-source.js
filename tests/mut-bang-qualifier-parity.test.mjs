import test from 'node:test';
import assert from 'node:assert/strict';
import {compileToIR} from '../src/compiler.mjs';
import {compileToProgramIRV2,compileProgramV2,tokenizeCountedProfileSource} from '../src/program-v2.mjs';
const source = b => 'pub fnc main(): int { '+b+' }';
const kinds = s => tokenizeCountedProfileSource(s).map(t=>[t.kind,t.value]);
test('mut! aliases the existing token with exact separator and punctuation rules',()=>{
  for(const gap of [' ','\t','\n','\r\n','\v','\f'])
    assert.deepEqual(kinds('mut!'+gap+'x'),kinds('mut'+gap+'x'));
  for(const s of ['mut!x','mut!! x','mut!/*gap*/ x','mut!','mut!\u00a0x'])
    for(const compiler of [compileToIR,compileToProgramIRV2])
      assert.throws(()=>compiler(source('return '+s+';')), /E_BANG_KEYWORD_WHITESPACE/);
  for(const s of ['mut ! x','mut!=x','mut!eq x'])
    assert.ok(kinds(s).length>2);
});
test('mutable scalar spelling preserves checked IR, ESM and actual guest value',async()=>{
  const plain=source('let mut int n = 42; return n;');
  const bang=plain.replace('mut ','mut! ');
  assert.deepEqual(compileToProgramIRV2(bang),compileToProgramIRV2(plain));
  const expected=compileProgramV2(plain), actual=compileProgramV2(bang);
  assert.equal(actual,expected);
  for(const esm of [expected,actual]){
    const guest=await import('data:text/javascript;base64,'+Buffer.from(esm).toString('base64'));
    assert.equal(guest.main(),42n);
  }
});
test('alias does not enable unsupported ownership',()=>{
  for(const compiler of [compileToIR,compileToProgramIRV2])
    for(const q of ['borrow! mut','borrow! mut!'])
      assert.throws(()=>compiler(source('return '+q+' value;')), /OWNERSHIP_BANG_BACKEND_UNSUPPORTED/);
});
