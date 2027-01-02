// Run separately with WebAssembly enabled: node --test tests/wasm-rir1.test.mjs
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {emitWasm} from '../src/rir1-wasm.mjs';

function compile(rows) {
  const bytes=Buffer.from('RIR1\n'+rows);
  const binary=emitWasm(bytes);
  assert.deepEqual(binary,emitWasm(Uint8Array.from(bytes)));
  const mod=new WebAssembly.Module(binary);
  assert.deepEqual(WebAssembly.Module.imports(mod),[]);
  assert.deepEqual(WebAssembly.Module.exports(mod),[
    {name:'forward',kind:'function'},{name:'inverse',kind:'function'}
  ]);
  return new WebAssembly.Instance(mod).exports;
}

test('all operand orders and modular boundaries use exact i64 operations',()=>{
  const hi=(1n<<63n)-1n, lo=-(1n<<63n);
  for(const op of 'asxw') for(let d=0;d<4;d++) for(let s=0;s<4;s++) {
    if(d===s) continue;
    const {forward,inverse}=compile(op+d+s+'\n');
    for(const start of [[hi,1n,lo,-1n],[lo,hi,1n,0n],[1n,lo,-1n,hi]]) {
      const want=start.slice();
      const a=start[d], b=start[s];
      if(op==='w') [want[d],want[s]]=[b,a];
      else want[d]=BigInt.asIntN(64,op==='a'?a+b:op==='s'?a-b:a^b);
      assert.deepEqual(forward(...start),want);
      assert.deepEqual(inverse(...want),start);
      assert.deepEqual(forward(...inverse(...start)),start);
    }
  }
});

test('multi-row inverse order and multi-byte body lengths',()=>{
  for(const rows of ['a01\ns20\nx32\nw03\n','w01\n'.repeat(256),'x01\na12\ns23\nw30\n'.repeat(64)]) {
    const {forward,inverse}=compile(rows);
    const start=[-1n,2n,0n,5n];
    if(rows.length===16) assert.deepEqual(forward(...start),[-6n,2n,-1n,1n]);
    let state=start;
    for(let i=0;i<10000;i++) state=forward(...state);
    for(let i=0;i<10000;i++) state=inverse(...state);
    assert.deepEqual(state,start);
  }
});

test('malformed or aliased RIR never produces a module',()=>{
  for(const text of ['','RIR1\nx00\n','RIR1\nw04\n','RIR1\na01','RIR1\na01\n\0',
                     'RIR1\n'+'x01\n'.repeat(257),'RIR1\nm01\n'])
    assert.throws(()=>emitWasm(Buffer.from(text)),TypeError);
});
