import assert from 'node:assert/strict';
import {build} from '../src/callable-metadata-plan-v1.mjs';
let checks=0;
function check(name,status){
  assert.deepEqual(build([{name,type:'i64',hasDefault:true}],[],[]),{status,supplied:0,defaults:status==='ok'?1:0,mapping:[]});
  checks++;
}
for(let c=0;c<256;c++){
  const alpha=(c>=65&&c<=90)||(c>=97&&c<=122)||c===95,digit=c>=48&&c<=57;
  check(String.fromCharCode(c),alpha?'ok':'schema');
  check('x'+String.fromCharCode(c),alpha||digit?'ok':'schema');
}
for(const n of [127,128,129])check('a'.repeat(n),n<=128?'ok':'schema');
for(const n of ['','self','this'])check(n,'schema');
for(const n of ['Self','This','self_','this1'])check(n,'ok');
assert.equal(checks,522);console.log('METADATA_SCHEMA_HOST_ONLY '+checks);
