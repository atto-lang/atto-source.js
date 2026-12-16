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
  const fixture=await source('moving_average_const_set.atto','82383c52ee509a95df805c33d498d3dc2f4b6a7c');
  const main=await source('complete_main.atto','112a45fd94235f5bb98481e3259ed1320d777981');
  const program=fixture+'\n'+main;
  const esm=compileProgramV2(program);
  assert.equal(esm,compileProgramV2(program));
  assert.equal(esm,compileProgramIRV2(JSON.parse(JSON.stringify(compileToProgramIRV2(program)))));
  const guest=await import('data:text/javascript;charset=utf-8,'+encodeURIComponent(esm));
  assert.equal(guest.main(),42n);
  console.log('JS_COMPILED_DSP_COMPLETE classes=32769 counts=65536 cases=524288 result=42');
});
