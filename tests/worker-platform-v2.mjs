// From a trusted checkout of atto-platform-conformance, run with Node --jitless.
// Includes private unary integer helpers for runtime initializers.
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {resolve} from 'node:path';
import {transpile_to_worker} from '../src/transpile-worker.mjs';
const read=path=>readFileSync(resolve(process.argv[2],path));
const bindings=JSON.parse(read('contracts/local-binding-alias-v2.json'));
const bitwise=JSON.parse(read('contracts/bitwise-operators-v2.json'));
assert.equal(bindings.schema,'atto.local-binding-alias.v2');
assert.equal(bitwise.schema,'atto.bitwise-operators.v2');
const warnings=[];
const compile=source=>transpile_to_worker(source,{onWarning:w=>warnings.push(w)});
async function execute(source){
  const worker=compile(source);
  const esm=await import('data:text/javascript;base64,'+Buffer.from(worker.module_source).toString('base64'));
  const tenant=await esm.create_tenant({tenant:'test',generation:1});
  return (await tenant.on_message()).value;
}
let count=0;
for(const item of bindings.cases){
  warnings.length=0;
  if(item.kind==='guest')assert.equal(await execute(item.source),String(item.result),item.id);
  else {
    assert.equal(item.kind,'reject');
    const code={immutable_reassignment:'E_IMMUTABLE_ASSIGNMENT',duplicate_binding:'E_DUPLICATE_LOCAL'}[item.category];
    assert.ok(code);
    assert.throws(()=>compile(item.source),{code});
  }
  assert.equal(warnings.length,item.warnings);
  assert.ok(warnings.every(w=>w.severity==='warning'&&w.code==='redundant_mut'));
  assert.deepEqual(warnings.map(w=>[w.line,w.column]),item.warning_positions);
  ++count;
}
assert.equal(count,29);
assert.equal(bindings.cases.length,29);
for(const c of bitwise.cases){
  const bytes=read(c.path);
  assert.equal(createHash('sha1').update('blob '+bytes.length+'\0').update(bytes).digest('hex'),c.git_blob_sha);
  const source=bytes.toString('utf8');
  switch(c.outcome){
    case 'guest-42': assert.equal(await execute(source),'42');break;
    case 'invalid-shift-count': assert.throws(()=>compile(source),{code:'E_SHIFT_DISTANCE'});break;
    case 'runtime-shift-count': await assert.rejects(execute(source),/E_GUEST_SHIFT_DISTANCE/);break;
    case 'compile-type-reject': assert.throws(()=>compile(source),{code:'E_TASK_RETURN_TYPE'});break;
    default: assert.fail(c.outcome);
  }
}
assert.equal(bitwise.cases.length,5);
console.log('PASS 29 worker binding cases, 5 bitwise cases.');
