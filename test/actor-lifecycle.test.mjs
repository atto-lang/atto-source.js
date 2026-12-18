import test from 'node:test';
import assert from 'node:assert/strict';
import {inspectActorLifecycle as parse,compile,CompileError} from '../src/compiler.mjs';
import {missingBangKeywordSeparator as missing} from '../src/bang-keyword-separator.mjs';
test('preview parses exact statements and cannot grant runtime support',()=>{
  assert.deepEqual(parse('const replica = fork! snapshot;'),
    {binding:'replica',operation:'fork',operand:'snapshot',destination:null});
  assert.deepEqual(parse('migrate! actor, destination;'),
    {binding:null,operation:'migrate',operand:'actor',destination:'destination'});
  for(const s of ['const x = fork!(s);','restore ! x;','resume! x; resume! y;',
    'terminate! "x";','suspend! x, y;','migrate! a;','hibernate! x() ;'])
    assert.throws(()=>parse(s),CompileError);
  assert.throws(()=>compile('pub fnc main(): int { resume! actor; return 0; }'),CompileError);
});
test('comparison boundaries survive the separator guard',()=>{
  for(const op of ['checkpoint','fork','migrate','hibernate','restore','suspend','resume','terminate']){
    for(const tail of ['!=x','!eq x','! x']) assert.equal(missing(op,tail),false);
    for(const tail of ['!eqx','!(x)','!/*gap*/ x']) assert.equal(missing(op,tail),true);
  }
});
