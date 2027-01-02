// Build-time RIR2 binary emitter. Require canonical unsigned input bit
// patterns in every slot. The JS WebAssembly ABI exposes signed i64 results.
import {lowerRir2} from './rir2-core.mjs';

const opcode={a:0x7c,s:0x7d,x:0x85};
// i64.const immediates in canonical signed LEB128 for positive masks.
const mask={8:[0xff,1],16:[0xff,0xff,3],32:[0xff,0xff,0xff,0xff,15]};

function sized(bytes) {
  const length=[];
  let n=bytes.length;
  while(n>=128) {
    length.push(0x80|(n&127));
    n>>>=7;
  }
  return [...length,n,...bytes];
}

function body(text,width,count) {
  const code=[0]; // parameters hold all slots, no local declarations
  for(let i=11;i<text.length;i+=6) {
    const op=text[i], d=Number(text.slice(i+1,i+3)), s=Number(text.slice(i+3,i+5));
    code.push(0x20,d,0x20,s);
    if(op==='w') {
      code.push(0x21,d,0x21,s);
    } else {
      code.push(opcode[op]);
      if(width<64) code.push(0x42,...mask[width],0x83);
      code.push(0x21,d);
    }
  }
  for(let i=0;i<count;i++) code.push(0x20,i);
  code.push(0x0b);
  return sized(code);
}

export function emitWasm2(bytes) {
  if(!(bytes instanceof Uint8Array) || bytes.length>11+6*256)
    throw new TypeError('RIR2 bytes or budget');
  const snapshot=new Uint8Array(bytes);
  const {certificate}=lowerRir2(snapshot);
  const text=String.fromCharCode(...snapshot);
  const width=Number(text.slice(5,7)), count=Number(text.slice(8,10));
  const signature=[count,...Array(count).fill(0x7e)];
  const encoder=new TextEncoder();
  return Uint8Array.from([
    0,0x61,0x73,0x6d,1,0,0,0,
    1,...sized([1,0x60,...signature,...signature]),
    3,...sized([2,0,0]),
    7,...sized([2,7,...encoder.encode('forward'),0,0,7,...encoder.encode('inverse'),0,1]),
    10,...sized([2,...body(text,width,count),...body(certificate,width,count)])
  ]);
}
