import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {transpile_to_worker} from '../src/transpile-worker.mjs';
const bytes=readFileSync(new URL('./fixtures/hardware-mailbox-predicate-v1.json',import.meta.url));
test('compiled JS guest matches canonical mailbox predicate truth table',async()=>{
  assert.equal(createHash('sha1').update('blob '+bytes.length+'\0').update(bytes).digest('hex'),'97b232054b6c68675c1fe49a293754ff46f0a0b5');
  const corpus=JSON.parse(bytes);let cases=0;
  for(const row of corpus.rows)for(const [key,expr] of Object.entries(corpus.formulas)){
    const source='fnc main(): int { return '+expr.replace(/[a-z_]+/g,k=>{
      assert.ok(Object.hasOwn(row.inputs,k));return String(row.inputs[k]);
    })+'; }';
    const {module_source}=transpile_to_worker(source);
    const mod=await import('data:text/javascript;charset=utf-8,'+encodeURIComponent(module_source));
    const tenant=await mod.create_tenant({tenant:'parity',generation:1});
    assert.equal((await tenant.on_message()).value,String(row.expected[key]));
    cases++;
  }
  assert.equal(cases,96);
});
