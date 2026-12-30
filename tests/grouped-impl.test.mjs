import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {transpile_to_worker as compile} from '../src/transpile-worker.mjs';
const source=id=>readFileSync(new URL('../fixtures/grouped-impl-v1/'+id+'.atto',import.meta.url),'utf8');
async function run(src){
  const {module_source}=compile(src);
  const mod=await import('data:text/javascript;base64,'+Buffer.from(module_source).toString('base64'));
  const guest=await mod.create_tenant({tenant:'impl',generation:1});
  return (await guest.on_message()).value;
}
test('class and struct getters',async()=>{
  for(const id of ['class-local','struct-grouped']){
    assert.equal(await run(source(id)),'42');
    assert.equal(await run(source(id).replace('42','73')),'73');
  }
  const src=source('class-local');
  assert.equal(await run(src.replace('impl Counter','impl Counter as pub mtd other(): int { return 8; } end impl Counter').replace('counter.reading','counter.other')),'8');
  assert.throws(()=>compile(src.replace('pub mtd','mtd')), {code:'E_IMPL_INACCESSIBLE'});
  assert.throws(()=>compile(source('duplicate-block')), {code:'E_IMPL_DUPLICATE'});
  assert.throws(()=>compile(source('missing-owner')), {code:'E_IMPL_OWNER'});
});
