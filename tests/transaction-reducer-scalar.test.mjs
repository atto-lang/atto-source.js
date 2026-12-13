import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {compile} from '../src/compiler.mjs';
const bytes=readFileSync(new URL('./fixtures/transaction-reducer-scalar-v1.json',import.meta.url));
assert.equal(createHash('sha1').update('blob '+bytes.length+'\0').update(bytes).digest('hex'),'5aa0a6c7b9c5ef2e308024e3b65d48f2722ecac8');
const corpus=JSON.parse(bytes);
test('canonical scalar reducer: real compiler and emitted ESM',async()=>{
  assert.equal(corpus.rows.length,16);
  let executed=0;
  for(const row of corpus.rows) for(const [name,formula] of Object.entries(corpus.formulas)){
    const expr=formula.replace(/[a-z_]+/g,k=>{assert.ok(Object.hasOwn(row.inputs,k));return String(row.inputs[k]);});
    const source='pub fnc main(): int { return '+expr+'; }';
    const guest=await import('data:text/javascript,'+encodeURIComponent(compile(source)));
    assert.equal(guest.main(),BigInt(row.expected[name]),name+' '+JSON.stringify(row.inputs));
    executed++;
  }
  assert.equal(executed,64);
  console.log('PASS SCALAR_REDUCER_JS executed=64');
});
