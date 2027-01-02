import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {compileProgramV2,compileToProgramIRV2,compileProgramIRV2} from '../src/program-v2.mjs';
import {lowerCheckedI64KernelV1} from '../src/wasm-i64-kernel-v1.mjs';
const min=-(1n<<63n),max=(1n<<63n)-1n;
const boundary=[min,min+1n,-(1n<<53n),-2n,-1n,0n,1n,2n,1n<<53n,max-1n,max];
test('emitted Wasm add/sub/div all operand orders, boundary and deterministic full-width cases',()=>{
  let count=0,zero=0,overflow=0;
  for(const op of ['+','-','/'])for(const left of [0,1])for(const right of [0,1]){
    const m=new WebAssembly.Module(Uint8Array.from(lowerCheckedI64KernelV1({kind:'fnc',module:null,pub:true,params:['a','b'],body:{kind:'binary',op,left:{kind:'param',index:left},right:{kind:'param',index:right}}})));
    assert.deepEqual(WebAssembly.Module.imports(m),[]);
    const run=new WebAssembly.Instance(m).exports.run;
    function check(x,y){const p=[x,y],a=p[left],b=p[right];let want;
      if(op==='/'&&b===0n){want=[0n,2];zero++;}
      else {const v=op==='+'?a+b:op==='-'?a-b:a/b;const o=v<min||v>max;if(o)overflow++;want=[op==='/'&&o?0n:BigInt.asIntN(64,v),Number(o)];}
      assert.deepEqual(run(x,y),want);count++;
    }
    for(const a of boundary)for(const b of boundary)check(a,b);
    let state=1n;const next=()=>{state=BigInt.asUintN(64,state*6364136223846793005n+1442695040888963407n);return BigInt.asIntN(64,state);};
    for(let i=0;i<4096;i++)check(next(),next());
  }
  assert.deepEqual({count,zero,overflow},{count:50604,zero:44,overflow:8621});
});
test('shared Cranelift corpus through actual hybrid ESM and ordinary JS ESM',async()=>{
  const bytes=await readFile(new URL('./fixtures/research-lazy-division-corpus-v1.json',import.meta.url));
  assert.equal(createHash('sha1').update('blob '+bytes.length+'\0').update(bytes).digest('hex'),'605b683b1edaa46e2875fc2a53b9e5fd8447f2df');
  const corpus=JSON.parse(bytes);
  const source='pub fnc kernel_div(int a, int b): int {return Integer.div_trunc(a, b);}\n'+
    'pub fnc choose(int flag, int a, int b): int {if flag eq 0 then return 42; fi return kernel_div(a,b);}';
  const options={wasmKernels:['kernel_div']};
  const plain=compileProgramV2(source),hybrid=compileProgramV2(source,options);
  assert.equal(hybrid,compileProgramIRV2(JSON.parse(JSON.stringify(compileToProgramIRV2(source))),options));
  const a=await import('data:text/javascript,'+encodeURIComponent(plain)),b=await import('data:text/javascript,'+encodeURIComponent(hybrid));
  const outcome=call=>{try{return {value:String(call())};}catch(e){return {fault:e.code,name:e.name,message:e.message,abiCode:e.abiCode,frozen:Object.isFrozen(e)};}};
  let values=0,faults=0;
  for(const row of corpus.cases){
    const args=[row.flag,row.a,row.b].map(BigInt);
    const x=outcome(()=>a.choose(...args)),y=outcome(()=>b.choose(...args));
    assert.deepEqual(y,x);
    if(row.fault){assert.equal(y.fault,row.fault);assert.equal(y.frozen,true);faults++;}
    else {assert.deepEqual(y,{value:row.expected});values++;}
  }
  assert.deepEqual({values,faults},{values:65,faults:7});
});
