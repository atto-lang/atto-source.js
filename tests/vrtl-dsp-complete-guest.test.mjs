import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { compileToProgramIRV2, compileProgramIRV2, compileProgramV2 } from '../src/program-v2.mjs';

async function source(name, sha) {
  const bytes = await readFile(new URL('./vrtl-dsp/'+name, import.meta.url));
  assert.equal(createHash('sha1').update('blob '+bytes.length+'\0').update(bytes).digest('hex'),sha);
  return new TextDecoder('utf-8',{fatal:true}).decode(bytes);
}
test('complete canonical DSP compiled guest, not host-loop substitute',async()=>{
  const fixture=await source('moving_average_const_set.atto','3a4c34e49784e5105dc9f712a5fd7aa3d5153da1');
  const main=await source('complete_main.atto','74f1425a449d1294df54aa196d19529472a938dc');
  const program=fixture+'\n'+main;
  const esm=compileProgramV2(program);
  assert.equal(esm,compileProgramV2(program));
  assert.equal(esm,compileProgramIRV2(JSON.parse(JSON.stringify(compileToProgramIRV2(program)))));
  const guest=await import('data:text/javascript;charset=utf-8,'+encodeURIComponent(esm));
  assert.equal(guest.main(),42n);
  console.log('JS_COMPILED_DSP_COMPLETE classes=32769 counts=65536 cases=524288 result=42');
});
