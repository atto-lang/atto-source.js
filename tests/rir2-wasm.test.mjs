// Runtime checks require Node WebAssembly enabled. Run separately from --jitless.
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {emitWasm2} from '../src/rir2-wasm.mjs';

const wasm={skip:typeof WebAssembly==='undefined' && 'requires WebAssembly-enabled Node'};
const digits=n=>String(n).padStart(2,'0');
const bytes=text=>new TextEncoder().encode(text);

function compile(width,count,rows) {
  const input=bytes('RIR2 '+digits(width)+' '+digits(count)+'\n'+rows);
  const binary=emitWasm2(input);
  assert.deepEqual(binary,emitWasm2(Buffer.from(input)));
  const mod=new WebAssembly.Module(binary);
  assert.deepEqual(WebAssembly.Module.imports(mod),[]);
  assert.deepEqual(WebAssembly.Module.exports(mod),[
    {name:'forward',kind:'function'},{name:'inverse',kind:'function'}
  ]);
  const {forward,inverse}=new WebAssembly.Instance(mod).exports;
  // Reinterpret the full ABI word, never truncate to the guest width here.
  // A narrow result with leaked upper bits must fail the comparison.
  const run=fn=>state=>fn(...state).map(x=>BigInt.asUintN(64,x));
  return {forward:run(forward),inverse:run(inverse)};
}

test('60 width and arity profiles agree with modular arithmetic in both directions',wasm,()=>{
  for(const w of [8,16,32,64]) for(let n=2;n<=16;n++) {
    const last=digits(n-1), limit=1n<<BigInt(w);
    const {forward,inverse}=compile(w,n,'a00'+last+'\ns'+last+'00\nx00'+last+'\nw00'+last+'\n');
    for(const [a,b] of [[limit-1n,2n],[limit-1n,0n],[1n,limit-1n],[limit/2n,limit/2n]]) {
      const start=Array.from({length:n},(_,i)=>BigInt(i));
      start[0]=a; start[n-1]=b;
      const want=start.slice(), sum=(a+b)%limit, diff=(b+limit-sum)%limit;
      want[0]=diff; want[n-1]=sum^diff;
      assert.deepEqual(forward(start),want);
      assert.deepEqual(inverse(want),start);
      assert.deepEqual(forward(inverse(start)),start);
    }
  }
});

test('256-row modules preserve all sixteen indices across 10000 steps',wasm,()=>{
  const rows=Array.from({length:256},(_,i)=>'asxw'[i%4]+digits(i%16)+digits((i+1)%16)+'\n').join('');
  for(const width of [8,16,32,64]) {
    const {forward,inverse}=compile(width,16,rows);
    const start=Array.from({length:16},(_,i)=>(1n<<BigInt(width))-1n-BigInt(i));
    let r=start;
    for(let i=0;i<10000;i++) r=forward(r);
    for(let i=0;i<10000;i++) r=inverse(r);
    assert.deepEqual(r,start);
  }
});

test('reject malformed, oversized and aliased programs before emitting bytes',()=>{
  const h='RIR2 08 02\n';
  for(const s of [h,h+'x0000\n',h+'w0201\n',h+'x0001',h+'a0001\n'.repeat(257),
    'RIR2 24 02\na0001\n','RIR2 64 17\nx0001\n',h+'a0001\n\0'])
    assert.throws(()=>emitWasm2(bytes(s)),TypeError);
});
