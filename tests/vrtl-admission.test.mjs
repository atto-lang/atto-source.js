import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {compileToProgramIRV2,compileProgramIRV2,compileProgramV2} from '../src/program-v2.mjs';

const bytes=await readFile(new URL('./vrtl-lifecycle/admission.atto',import.meta.url));
const blob=createHash('sha1').update('blob '+bytes.length+'\0').update(bytes).digest('hex');
assert.equal(blob,'87cbbdcabc55fb25ffda29c54519769fd7f0a339');
const source=new TextDecoder('utf-8',{fatal:true}).decode(bytes);
async function guest(){
  const ir=compileToProgramIRV2(source);
  const esm=compileProgramIRV2(JSON.parse(JSON.stringify(ir)));
  assert.equal(esm,compileProgramV2(source));
  assert.equal(esm,compileProgramV2(source));
  return import('data:text/javascript;charset=utf-8,'+encodeURIComponent(esm));
}
test('byte-identical virtual device admission fixture executes in generated ESM',async()=>{
  const m=await guest();
  assert.equal(m.vrtl_fixture(),42n);
  console.log('VRTL_JS_ADMISSION fixture=42 checks=8');
});
test('independent widened reference admission oracle agrees with compiled guest',async()=>{
  const m=await guest();
  const max=(1n<<63n)-1n;
  const min=-(1n<<63n);
  const cases=[
    [1n,1n,0n,1n,1n,0n,1n,true],
    [1n,1n,0n,1n,1n,0n,1n,false],
    [1n,2n,0n,1n,1n,0n,1n,true],
    [0n,0n,0n,1n,1n,0n,1n,true],
    [-1n,-1n,0n,1n,1n,0n,1n,true],
    [max,max,max-1n,1n,max,0n,1n,true],
    [max,max,max,1n,max,0n,1n,true],
    [1n,1n,1n,max,max,0n,1n,true],
    [1n,1n,0n,max,max,0n,1n,true],
    [1n,1n,min,1n,max,0n,1n,true],
    [1n,1n,0n,0n,max,0n,1n,true],
    [1n,1n,0n,-1n,max,0n,1n,true],
    [1n,1n,0n,1n,-1n,0n,1n,true],
    [1n,1n,2n,1n,1n,0n,1n,true],
    [1n,1n,0n,1n,1n,-1n,1n,true],
    [1n,1n,0n,1n,1n,0n,0n,true],
    [1n,1n,0n,1n,1n,1n,1n,true],
    [1n,1n,0n,1n,1n,max-1n,max,true],
    [1n,1n,0n,1n,1n,max,max,true],
    [1n,1n,0n,1n,1n,0n,-1n,true],
  ];
  for(const [expected,current,offset,length,region,used,capacity,granted] of cases){
    // BigInt addition is widened, independent of the guest's subtraction guard.
    const want=granted && expected>0n && current===expected &&
      offset>=0n && length>0n && region>=0n && offset+length<=region &&
      capacity>0n && used>=0n && used<capacity;
    assert.equal(m.vrtl_admit(expected,current,offset,length,region,used,capacity,granted),want);
  }
  console.log('VRTL_JS_ADMISSION matrix='+cases.length+' failures=0');
});
