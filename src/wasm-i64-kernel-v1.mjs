// Opt-in pure checked-i64 kernel lowering. The caller supplies validated Program V2 IR.
// No imports, linear memory, suspension, or ownership transfer in this profile.
function fail(reason) { throw new TypeError('E_WASM_KERNEL_PROFILE: '+reason); }
const get = i => [0x20,i];
function section(id,bytes) {
  // All sections in this fixed two-parameter profile are shorter than 128 bytes.
  if(bytes.length>=128)fail('section limit');
  return [id,bytes.length,...bytes];
}
export function lowerCheckedI64KernelV1(fn) {
  if(fn.kind!=='fnc'||fn.module!==null||!fn.pub||fn.params.length!==2||
     (fn.returnType??'int')!=='int'||(fn.paramTypes??['int','int']).some(t=>t!=='int')||fn.throws)
    fail('public root two-int function required');
  const e=fn.body;
  if(e.kind!=='binary'||!['+','-','/','*','%','mod'].includes(e.op)||
     e.left.kind!=='param'||e.right.kind!=='param'||
     ![0,1].includes(e.left.index)||![0,1].includes(e.right.index))
    fail('only direct parameter checked arithmetic is supported');
  const a=get(e.left.index),b=get(e.right.index),r=get(2);
  // Wasm wraps i64; compute signed-overflow bit from original operands and wrapped result.
  // add: (a ^ r) & (b ^ r); subtract: (a ^ b) & (a ^ r).
  const overflow=e.op==='+'
    ? [...a,...r,0x85,...b,...r,0x85,0x83]
    : [...a,...b,0x85,...a,...r,0x85,0x83];
  const zeroGuard=[...b,0x50,0x04,0x40,0x42,0,0x41,2,0x0f,0x0b];
  const minBytes=[0x42,...Array(9).fill(0x80),0x7f];
  const overflowExit=[0x04,0x40,0x42,0,0x41,1,0x0f,0x0b];
  const body=e.op==='*' ? [1,1,0x7e,
    // A zero factor returns immediately; MIN * -1 is the only possible div_s
    // trap when checking the wrapped product by dividing by the right factor.
    ...b,0x50,0x04,0x40,0x42,0,0x41,0,0x0f,0x0b,
    ...a,...minBytes,0x51,...b,0x42,0x7f,0x51,0x71,...overflowExit,
    ...a,...b,0x7e,0x21,2,
    ...r,...b,0x7f,...a,0x52,...overflowExit,
    ...r,0x41,0,0x0b] : e.op==='%' ? [0,...zeroGuard,
    // rem_s(MIN,-1) is zero, not a signed division overflow.
    ...a,...b,0x81,0x41,0,0x0b] : e.op==='mod' ? [1,1,0x7e,...zeroGuard,
    ...a,...b,0x81,0x21,2,
    // Euclidean modulus: adjust only a negative remainder; avoid abs(MIN).
    ...r,0x42,0,0x53,0x04,0x7e,
      ...b,0x42,0,0x55,0x04,0x7e,...r,...b,0x7c,0x05,...r,...b,0x7d,0x0b,
    0x05,...r,0x0b,0x41,0,0x0b] : e.op==='/' ? [0,
    // Return an explicit guest status before either Wasm div_s trap condition.
    ...b,0x50,0x04,0x40,0x42,0,0x41,2,0x0f,0x0b,
    ...a,0x42,...Array(9).fill(0x80),0x7f,0x51,
    ...b,0x42,0x7f,0x51,0x71,0x04,0x40,0x42,0,0x41,1,0x0f,0x0b,
    ...a,...b,0x7f,0x41,0,0x0b] : [1,1,0x7e,...a,...b,e.op==='+'?0x7c:0x7d,0x21,2,
    ...r,...overflow,0x42,0,0x53,0x0b];
  return [0,97,115,109,1,0,0,0,
    ...section(1,[1,0x60,2,0x7e,0x7e,2,0x7e,0x7f]),
    ...section(3,[1,0]),...section(7,[1,3,114,117,110,0,0]),
    ...section(10,[1,body.length,...body])];
}
export function selectCheckedI64KernelsV1(program,names) {
  const result=new Map();
  if(names===undefined)return result;
  if(!Array.isArray(names)||names.length<1||names.length>32)fail('one to 32 explicit kernel names required');
  const seen=new Set();
  for(const name of names){
    if(typeof name!=='string'||seen.has(name))fail('invalid or duplicate kernel name');
    seen.add(name);
    const indices=program.functions.flatMap((f,i)=>f.module===null&&f.pub&&f.name===name?[i]:[]);
    if(indices.length!==1||(program.generators??[]).some(g=>g.module===null&&g.pub&&g.name===name))
      fail('unknown or overloaded kernel');
    const i=indices[0];result.set(i,lowerCheckedI64KernelV1(program.functions[i]));
  }
  return result;
}
