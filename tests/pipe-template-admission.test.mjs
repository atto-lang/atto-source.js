import test from 'node:test';
import assert from 'node:assert/strict';
import {compileToIR} from '../src/compiler.mjs';
import {tokenizeCountedProfileSource} from '../src/program-v2.mjs';
import {scanStringLiteral} from '../src/string-literal-syntax.mjs';
test('actual scalar lexers fail closed before typed IR',()=>{
  for(const compile of [compileToIR,tokenizeCountedProfileSource]){
    for(const literal of ['@|x|','@@333|A | B333|','@@<<EOF|a\n<<EOF|','sql<>@@SQL|SELECT 1SQL|','@@EOF|${x}EOF|'])
      assert.throws(()=>compile('fnc f() -> int { return '+literal+'; }'),/E_PIPE_TEMPLATE_BACKEND_UNSUPPORTED/);
    for(const [literal,code] of [['@@|x|','EMPTY_TAG'],['@@bad tag|x|','TAG_CHAR'],['@@EOF|missing','UNTERMINATED']])
      assert.throws(()=>compile('fnc f() -> int { return '+literal+'; }'),new RegExp('E_PIPE_TEMPLATE_'+code));
    assert.doesNotThrow(()=>compile('fnc f() -> int { /* @@bad tag| */ return 7; }'));
  }
});
test('legacy string markers stay opaque; mixed backtick holes fail closed',()=>{
  assert.equal(scanStringLiteral('"@@EOF| @|"').end,11);
  assert.throws(()=>scanStringLiteral('`outer ${@@EOF|} EOF|}`'),/E_PIPE_TEMPLATE_MIXED_NESTING_UNSUPPORTED/);
});
