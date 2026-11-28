import test from 'node:test';
import assert from 'node:assert/strict';
import {CompileError,compileToIR,compileIR} from '../src/compiler.mjs';
const src=body=>'pub fnc main(): int { '+body+' }';
async function run(body){
  const js=compileIR(compileToIR(src(body)));
  const mod=await import('data:text/javascript;base64,'+Buffer.from(js).toString('base64'));
  return mod.main();
}
test('scalar captures, explicit marker and dot Record preserve field values',async()=>{
  for(const expr of ['{:v}','(:v)','(:, :v)','.{:v}','(:, v=42)','.{v:42}'])
    assert.equal(await run('const v=42; const r='+expr+'; return r.v;'),42n,expr);
  assert.equal(await run('const v=40; const r=2; const z=.{:r,:v}; return z.r+z.v;'),42n);
  assert.equal(await run('const Record r={}; const a=.{}; const b=(:); return 42;'),42n);
});
test('bare capture fragments and duplicate or reflective Pair fields reject',()=>{
  for(const [expr,diagnostic] of [
    [':v',/E_TYPE_INFER_AMBIGUOUS/],
    ['{v: :v}',/E_TYPE_INFER_AMBIGUOUS/],
    ['(:,)',/E_RECORD_FIELD/],
    ['(:, :v,v:1)',/E_DUPLICATE_FIELD/],
    ['.{:v,v:1}',/E_DUPLICATE_FIELD/],
    ['.{v:=1}',/E_LITERAL_KIND/],
    ['.{:missing}',/E_TYPE_INFER_AMBIGUOUS/],
    ['{:"v"}',/E_RECORD_CAPTURE/],
    ['.{:"v"}',/E_RECORD_CAPTURE/],
    ['(:, :"v")',/E_RECORD_CAPTURE/],
    ['(:"v")',/E_RECORD_CAPTURE/],
    ['. {:v}',/expected \(, found \./],
    ['.{:v,:v}',/E_DUPLICATE_FIELD/],
    ['(:, :v,:v)',/E_DUPLICATE_FIELD/],
  ]) assert.throws(()=>compileToIR(src('const v=42; const z='+expr+'; return 0;')),
    error=>error instanceof CompileError&&diagnostic.test(error.message),expr);
});

test('marked bare capture preserves lexical identity',async()=>{
  for(const expr of ['(:,v)','(:,v,:w)','(:, :v,w)'])
    assert.equal(await run('const v=42; const w=2; const r='+expr+'; return r.v;'),42n,expr);
  for(const expr of ['(:,v,:v)','(:,42)','(:,v.value)','(:,missing)'])
    assert.throws(()=>compileToIR(src('const v=42; const r='+expr+'; return 0;')),undefined,expr);
});
