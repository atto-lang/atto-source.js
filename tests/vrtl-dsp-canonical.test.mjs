import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {compileToProgramIRV2,compileProgramIRV2,compileProgramV2} from '../src/program-v2.mjs';
test('canonical DSP generated ESM agrees with independent signed quotient',async()=>{
 const bytes=await readFile(new URL('./vrtl-dsp-canonical/moving_average.atto',import.meta.url));
 assert.equal(createHash('sha1').update('blob '+bytes.length+'\0').update(bytes).digest('hex'),'3a4c34e49784e5105dc9f712a5fd7aa3d5153da1');
 const source=new TextDecoder('utf-8',{fatal:true}).decode(bytes);
 const esm=compileProgramIRV2(JSON.parse(JSON.stringify(compileToProgramIRV2(source))));
 assert.equal(esm,compileProgramV2(source));
 const m=await import('data:text/javascript;charset=utf-8,'+encodeURIComponent(esm));
 assert.equal(m.vrtl_dsp_fixture(),42n);
 let cases=0;
 for(const c of [1n,2n,3n,7n,127n,32768n,65535n,65536n])for(const q of [-32768n,-1n,0n,1n,32767n])for(const d of [-1n,0n,1n]){
  const sum=q*c+d;if(sum<c*(-32768n)||sum>c*32767n)continue;
  assert.equal(m.vrtl_dsp_average(sum,c),sum/c);cases++;
 }
 assert.equal(cases,104);
 console.log('VRTL_JS_CANONICAL_DSP source=3a4c34e49784e5105dc9f712a5fd7aa3d5153da1 cases='+cases);
});
