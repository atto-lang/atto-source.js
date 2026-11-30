import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {compileToProgramIRV2,compileProgramIRV2,compileProgramV2} from '../src/program-v2.mjs';
const bytes=await readFile(new URL('./vrtl-dsp/moving_average.atto',import.meta.url));
assert.equal(createHash('sha1').update('blob '+bytes.length+'\0').update(bytes).digest('hex'),'db4f9b451b28dfe5bfb3383febd05d37999dc0db');
const source=new TextDecoder('utf-8',{fatal:true}).decode(bytes);
async function guest(){
  const esm=compileProgramV2(source);
  assert.equal(esm,compileProgramIRV2(JSON.parse(JSON.stringify(compileToProgramIRV2(source)))));
  assert.equal(esm,compileProgramV2(source));
  return import('data:text/javascript;charset=utf-8,'+encodeURIComponent(esm));
}
test('exact portable DSP fixture',async()=>{
  const m=await guest();
  assert.equal(m.vrtl_dsp_fixture(),42n);
  console.log('VRTL_DSP_JS fixture=42 checks=12');
});
test('independent signed division and boundary differential',async()=>{
  const m=await guest();
  const invalid=-9223372036854775807n;
  let count=0;
  for(const n of [1n,2n,3n,7n,31n,255n,256n,1023n,32768n,65535n,65536n]){
    const sums=new Set([-32768n*n,-32768n*n+1n,-n-1n,-n,-1n,0n,1n,n-1n,n,n+1n,32767n*n-1n,32767n*n]);
    for(let i=0n;i<64n;i++)sums.add(-32768n*n+((i*104729n+13n)%(65535n*n+1n)));
    for(const s of sums){
      assert.equal(m.vrtl_dsp_average(s,n),s/n,`sum=${s} count=${n}`);
      count++;
    }
    assert.equal(m.vrtl_dsp_average(-32768n*n-1n,n),invalid);
    assert.equal(m.vrtl_dsp_average(32767n*n+1n,n),invalid);
    count+=2;
  }
  for(const n of [-1n,0n,65537n,9223372036854775807n]){
    assert.equal(m.vrtl_dsp_average(0n,n),invalid);
    count++;
  }
  assert.throws(()=>m.vrtl_dsp_average(1,1n),/BigInt/);
  console.log('VRTL_DSP_JS differential='+count+' failures=0');
});
