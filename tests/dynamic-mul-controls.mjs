import assert from 'node:assert/strict';
import {cases,verify,qualify} from './dynamic-mul.mjs';
// Handwritten reference control, never an Atto compiler receipt.
const MIN=-(1n<<63n), MAX=(1n<<63n)-1n;
function checked(v){
  if(typeof v!=='bigint')throw new TypeError('i64 required');
  if(v<MIN||v>MAX)throw new RangeError('ORES_I64_OVERFLOW: control');
  return v;
}
const good=(a,b)=>checked(checked(a)*checked(b));
assert.equal(qualify({direct:good,named:good}),338);
const value=cases.find(({p})=>p===42n)||{a:6n,b:7n,p:42n};
const overflow=cases.find(({p})=>p<MIN||p>MAX);
assert.throws(()=>verify(()=>0n,value));
assert.throws(()=>verify((a,b)=>BigInt.asIntN(64,a*b),overflow));
assert.throws(()=>verify(()=>{throw new RangeError('unrelated');},overflow));
assert.throws(()=>qualify({direct:(a,b)=>checked(BigInt(a)*BigInt(b)),named:good}));
assert.throws(()=>qualify({direct:good,named:(a,b)=>checked(a*b)}));
console.log('HOST_CONTROL_ONLY: 338 calls, 4 foreign input controls, 2 recovery calls, 5 defective controls rejected');
