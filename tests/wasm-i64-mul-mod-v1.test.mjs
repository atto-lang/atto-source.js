import test from 'node:test';
import assert from 'node:assert/strict';
import {lowerCheckedI64KernelV1 as lower} from '../src/wasm-i64-kernel-v1.mjs';
import {compileProgramV2,compileToProgramIRV2,compileProgramIRV2} from '../src/program-v2.mjs';
const min=-(1n<<63n),max=(1n<<63n)-1n;
const edges=[min,min+1n,-(1n<<62n),-3037000500n,-(1n<<53n),-2n,-1n,0n,1n,2n,1n<<53n,3037000499n,3037000500n,1n<<62n,max-1n,max];
const oracle=(op,a,b)=>op==='+'?a+b:op==='-'?a-b:op==='*'?a*b:op==='/'?a/b:op==='%'?a%b:((a%b)+(b<0n?-b:b))%(b<0n?-b:b);
test('actual Wasm six-operation matrix across full-width and small products',()=>{
 const results={};
 for(const op of ['+','-','/','*','%','mod']) {
  let cases=0,zeros=0,overflows=0;
  for(const left of [0,1])for(const right of [0,1]){
   const wasm=new WebAssembly.Module(Uint8Array.from(lower({kind:'fnc',module:null,pub:true,params:['a','b'],body:{kind:'binary',op,left:{kind:'param',index:left},right:{kind:'param',index:right}}})));
   assert.deepEqual(WebAssembly.Module.imports(wasm),[]);
   const run=new WebAssembly.Instance(wasm).exports.run;
   function check(x,y){const p=[x,y],a=p[left],b=p[right];let want;
    if(['/','%','mod'].includes(op)&&b===0n){want=[0n,2];zeros++;}
    else{const v=oracle(op,a,b),over=v<min||v>max;if(over)overflows++;want=[over&&['*','/'].includes(op)?0n:BigInt.asIntN(64,v),Number(over)];}
    assert.deepEqual(run(x,y),want);cases++;
   }
   for(const a of edges)for(const b of edges)check(a,b);
   let state=7n;const next=()=>{state=BigInt.asUintN(64,state*6364136223846793005n+1442695040888963407n);return BigInt.asIntN(64,state);};
   for(let i=0;i<4096;i++){const a=next(),b=next();check(a,b);check(BigInt.asIntN(32,a),BigInt.asIntN(32,b));}
  }
  results[op]={cases,zeros,overflows};
 }
 assert.deepEqual(results,{'+':{cases:33792,zeros:0,overflows:6400},'-':{cases:33792,zeros:0,overflows:2114},'/':{cases:33792,zeros:64,overflows:2},'*':{cases:33792,zeros:0,overflows:16980},'%':{cases:33792,zeros:64,overflows:0},mod:{cases:33792,zeros:64,overflows:0}});
});
test('source and serialized IR hybrid guest preserve numeric error identity and named remainder/modulus',async()=>{
 const source='pub fnc kmul(int a, int b): int {return a*b;}\npub fnc krem(int a, int b): int {return Integer.rem(a,b);}\npub fnc kmod(int a, int b): int {return Integer.mod(a,b);}\npub fnc main(): int {return kmul(6,7);}';
 const options={wasmKernels:['kmul','krem','kmod']};
 const plain=compileProgramV2(source),hybrid=compileProgramV2(source,options);
 assert.equal(hybrid,compileProgramIRV2(JSON.parse(JSON.stringify(compileToProgramIRV2(source))),options));
 const a=await import('data:text/javascript,'+encodeURIComponent(plain)),b=await import('data:text/javascript,'+encodeURIComponent(hybrid));
 assert.equal(b.main(),42n);
 const outcome=call=>{try{return {value:call()};}catch(e){return {code:e.code,name:e.name,message:e.message,abiCode:e.abiCode,frozen:Object.isFrozen(e)};}};
 let cases=0;
 for(const [name,op] of [['kmul','*'],['krem','%'],['kmod','mod']])for(const x of edges)for(const y of edges){
  const ordinary=outcome(()=>a[name](x,y)),actual=outcome(()=>b[name](x,y));assert.deepEqual(actual,ordinary);
  if(op!=='*'&&y===0n){assert.equal(actual.code,'division_by_zero');assert.match(actual.message,/remainder by zero/);}
  else {const v=oracle(op,x,y);if(v<min||v>max)assert.equal(actual.code,'integer_overflow');else assert.deepEqual(actual,{value:v});}
  cases++;
 }
 assert.equal(cases,768);
});
