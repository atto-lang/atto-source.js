// Build-time emitter. Two (i64,i64,i64,i64) -> (i64,i64,i64,i64) exports.
// Slots live in parameters. No guest memory, imports, globals or extra locals.
import {lowerRir1} from './rir1.mjs';

const opcode={a:0x7c,s:0x7d,x:0x85};

// Canonical unsigned LEB128 lengths for bounded bodies and sections.
function sized(data) {
  const prefix=[];
  let n=data.length;
  while(n>=128) {
    prefix.push(128|(n&127));
    n>>>=7;
  }
  return [...prefix,n,...data];
}

function body(text) {
  const code=[0]; // no local declarations
  for(let i=5;i<text.length;i+=4) {
    const op=text[i], d=Number(text[i+1]), s=Number(text[i+2]);
    code.push(0x20,d,0x20,s);
    if(op==='w') code.push(0x21,d,0x21,s);
    else code.push(opcode[op],0x21,d);
  }
  for(let i=0;i<4;i++) code.push(0x20,i);
  code.push(0x0b);
  return sized(code);
}

export function emitWasm(bytes) {
  if(!(bytes instanceof Uint8Array) || bytes.length>1029)
    throw new TypeError('RIR1 bytes or budget');
  const snapshot=Buffer.from(bytes);
  const {certificate}=lowerRir1(snapshot);
  const signature=[4,0x7e,0x7e,0x7e,0x7e];
  return Uint8Array.from([
    0,0x61,0x73,0x6d,1,0,0,0,
    1,...sized([1,0x60,...signature,...signature]),
    3,...sized([2,0,0]),
    7,...sized([2,7,...Buffer.from('forward'),0,0,7,...Buffer.from('inverse'),0,1]),
    10,...sized([2,...body(snapshot.toString('latin1')),...body(certificate)])
  ]);
}
