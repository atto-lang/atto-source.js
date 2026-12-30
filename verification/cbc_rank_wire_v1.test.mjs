import assert from 'node:assert/strict';
import {encodeRankWire as encode,decodeRankWire as decode} from './cbc_rank_wire_v1.mjs';
const id=Uint8Array.from({length:128},(_,i)=>(i*37+11)&255);
const emit=b=>process.stdout.write(b);
let cases=0,negative=0;
for(let n=0;n<=5;n++)for(let k=0;k<(n+1)**n;k++){
  let v=k;const r=Int32Array.from({length:n},()=>{const x=v%(n+1)-1;v=Math.floor(v/(n+1));return x;});
  const w=encode(id,r);assert.ok(w);assert.deepEqual(decode(id,n,w),r);emit(w);cases++;
}
const max=new Int32Array(4097).fill(4096),big=encode(id,max);
assert.deepEqual(decode(id,max.length,big),max);emit(big);
const wire=encode(id,Int32Array.of(-1,1,0));
for(let i=0;i<140;i++)for(let bit=0;bit<8;bit++){
  const b=wire.slice();b[i]^=1<<bit;assert.equal(decode(id,3,b),null);negative++;
}
for(let n=0;n<wire.length;n++){assert.equal(decode(id,3,wire.subarray(0,n)),null);negative++;}
const long=new Uint8Array(wire.length+1);long.set(wire);assert.equal(decode(id,3,long),null);negative++;
assert.equal(decode(id,4,wire),null);negative++;
const wrong=id.slice();wrong[127]^=1;assert.equal(decode(wrong,3,wire),null);negative++;
for(const v of [0x80000000,0xfffffffe,3,0x7fffffff]){
  const b=wire.slice();new DataView(b.buffer).setUint32(140,v,false);assert.equal(decode(id,3,b),null);negative++;
}
for(const r of [Int32Array.of(-2),Int32Array.of(1),new Int32Array(4098)]){assert.equal(encode(id,r),null);negative++;}
const decoded=decode(id,3,wire);decoded[0]=0;assert.equal(decode(id,3,wire)[0],-1);
assert.equal(decode(id,-1,wire),null);assert.equal(decode(id,NaN,wire),null);
assert.equal(encode(new Uint8Array(127),Int32Array.of(0)),null);
assert.equal(encode(id,[0]),null);
assert.equal(decode(id,3,Array.from(wire)),null);
assert.equal(decode(id,4098,wire),null);
assert.deepEqual([cases,negative,big.length],[8477,1282,16528]);
console.error(`CBC_JS_WIRE_PASS cases=${cases} max=1 negative=${negative} controls=7 bytes=${big.length}`);
