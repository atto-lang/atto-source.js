import {compile} from '../src/compiler.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
test('diagnostic bank codes at compiler entry',()=>{
  const body=x=>'fnc main() : int { '+x+' return 1; }';
  for(const word of ['throw!', 'raise!', 'panic!', 'copy!!', 'trap!?']){
    assert.throws(()=>compile(body(word+'x;')), {code:'E_BANG_KEYWORD_WHITESPACE'});
  }
  for(const gap of [' ',' /* gap */ ','\n']){
    assert.throws(()=>compile(body('rt'+gap+'fail;')), {code:'E_REMOVED_RT_FAIL'});
  }
  for(const ok of ['', '/* rt fail; throw!x; */','// rt fail;\n']) assert.ok(compile(body(ok)));
});
