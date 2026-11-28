import test from 'node:test';
import assert from 'node:assert/strict';
import {compileToIR,compileIR} from '../src/compiler.mjs';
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
  for(const expr of [':v','{v: :v}','(:,)','(:, :v,v:1)','.{:v,v:1}','.{v:=1}'])
    assert.throws(()=>compileToIR(src('const v=42; const z='+expr+'; return 0;')),undefined,expr);
});
