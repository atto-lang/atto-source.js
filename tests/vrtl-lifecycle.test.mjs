import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {compileToProgramIRV2,compileProgramIRV2,compileProgramV2} from '../src/program-v2.mjs';
const bytes=await readFile(new URL('./vrtl-lifecycle/lifecycle.atto',import.meta.url));
const blob=createHash('sha1').update('blob '+bytes.length+'\0').update(bytes).digest('hex');
assert.equal(blob,'b2e900250142f1d2b0a05d503427c1da5e1d5aec');
const source=new TextDecoder('utf-8',{fatal:true}).decode(bytes);
async function guest(){
  const ir=compileToProgramIRV2(source);
  const esm=compileProgramIRV2(JSON.parse(JSON.stringify(ir)));
  assert.equal(esm,compileProgramV2(source));
  assert.equal(esm,compileProgramV2(source));
  return import('data:text/javascript;charset=utf-8,'+encodeURIComponent(esm));
}
test('canonical lifecycle fixture executes in generated ESM',async()=>{
  const m=await guest();
  assert.equal(m.lifecycle_fixture(),42n);
  console.log('VRTL_JS_GUEST fixture=42 checks=13');
});
test('independent 36-case lifecycle matrix executes compiled ESM',async()=>{
  const m=await guest();
  const table=[[0,0,0,0,0,0],[0,0,0,0,0,0],[0,0,2,0,3,0],
               [0,0,0,3,3,0],[0,0,0,0,0,0],[0,0,0,0,0,0]];
  for(let i=0;i<6;i++)for(let j=0;j<6;j++)
    assert.equal(m.lifecycle_transition(BigInt(i-1),BigInt(j-1)),BigInt(table[i][j]),`state=${i-1} event=${j-1}`);
  assert.throws(()=>m.lifecycle_transition(1,1n),/BigInt/);
  console.log('VRTL_JS_GUEST matrix=36 failures=0');
});
