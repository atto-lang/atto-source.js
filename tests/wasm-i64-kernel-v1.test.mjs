import test from 'node:test';
import assert from 'node:assert/strict';
import {compileProgramV2,compileToProgramIRV2,compileProgramIRV2} from '../src/program-v2.mjs';
import {lowerCheckedI64KernelV1} from '../src/wasm-i64-kernel-v1.mjs';

const source=`
pub fnc kernel_add(int a, int b): int {return a + b;}
pub fnc kernel_sub(int a, int b): int {return b - a;}
pub fnc relay(int a, int b): int {return kernel_add(a,b);}
pub fnc main(): int {return kernel_sub(8,kernel_add(20,30));}
`;
const options={wasmKernels:['kernel_add','kernel_sub']};
const load=esm=>import('data:text/javascript;charset=utf-8,'+encodeURIComponent(esm));
const min=-(1n<<63n),max=(1n<<63n)-1n;
const boundary=[min,min+1n,-(1n<<53n),-2n,-1n,0n,1n,2n,1n<<53n,max-1n,max];
function outcome(call) {
  try{return {value:call()};}
  catch(e){return {error:e.name,message:e.message,code:e.code,abiCode:e.abiCode,frozen:Object.isFrozen(e)};}
}
function expected(value) {
  if(value<min||value>max)return {
    error:'ArithmeticOverflowError',message:'ORES_I64_OVERFLOW: checked signed 64-bit overflow',
    code:'integer_overflow',abiCode:65537,frozen:true};
  return {value};
}
test('actual import-free Wasm lowering implements checked signed add/sub for every parameter ordering',()=>{
  let cases=0;
  for(const op of ['+','-'])for(const left of [0,1])for(const right of [0,1]){
    const bytes=lowerCheckedI64KernelV1({kind:'fnc',module:null,pub:true,params:['a','b'],
      body:{kind:'binary',op,left:{kind:'param',index:left},right:{kind:'param',index:right}}});
    const m=new WebAssembly.Module(Uint8Array.from(bytes));
    assert.deepEqual(WebAssembly.Module.imports(m),[]);
    assert.deepEqual(WebAssembly.Module.exports(m),[{name:'run',kind:'function'}]);
    const run=new WebAssembly.Instance(m).exports.run;
    for(const a of boundary)for(const b of boundary){
      const p=[a,b],x=op==='+'?p[left]+p[right]:p[left]-p[right];
      assert.deepEqual(run(a,b),[BigInt.asIntN(64,x),Number(x<min||x>max)]);
      cases++;
    }
  }
  assert.equal(cases,968);
});
test('real Atto source and serialized IR emit the same hybrid module and preserve guest calls',async()=>{
  const plain=compileProgramV2(source);
  const hybrid=compileProgramV2(source,options);
  assert.doesNotMatch(plain,/new WebAssembly\.Module/);
  assert.match(hybrid,/new WebAssembly\.Module/);
  assert.equal(hybrid,compileProgramV2(source,options));
  const ir=JSON.parse(JSON.stringify(compileToProgramIRV2(source)));
  assert.equal(hybrid,compileProgramIRV2(ir,options));
  const a=await load(plain),b=await load(hybrid);
  assert.equal(a.main(),42n);assert.equal(b.main(),42n);
  let count=0;
  function compare(x,y){
    for(const [name,value] of [['kernel_add',x+y],['kernel_sub',y-x],['relay',x+y]]){
      const want=expected(value);
      assert.deepEqual(outcome(()=>a[name](x,y)),want);
      assert.deepEqual(outcome(()=>b[name](x,y)),want);
      count++;
    }
  }
  for(const x of boundary)for(const y of boundary)compare(x,y);
  let state=1n;
  const next=()=>{state=BigInt.asUintN(64,state*6364136223846793005n+1442695040888963407n);return BigInt.asIntN(64,state);};
  for(let i=0;i<4096;i++)compare(next(),next());
  assert.equal(count,12651);
  for(const args of [[max+1n,0n],[min-1n,1n],[1,2n],[1n,2],[1n],[1n,2n,3n]]){
    assert.deepEqual(outcome(()=>b.kernel_add(...args)),outcome(()=>a.kernel_add(...args)));
  }
});
test('explicit kernel selection fails closed for unsupported or ambiguous functions',()=>{
  for(const names of [[],null,'kernel_add',['missing'],['main'],['relay'],['kernel_add','kernel_add'],[1]]){
    assert.throws(()=>compileProgramV2(source,{wasmKernels:names}),/E_WASM_KERNEL_PROFILE/);
  }
  const compound='pub fnc kernel(int a, int b): int {return (a * b) + 1;}';
  assert.throws(()=>compileProgramV2(compound,{wasmKernels:['kernel']}),/E_WASM_KERNEL_PROFILE/);
  const mixed='pub fnc kernel(bool a, int b): int {if a then return b; fi return 0;}';
  assert.throws(()=>compileProgramV2(mixed,{wasmKernels:['kernel']}),/E_WASM_KERNEL_PROFILE/);
  const bad=JSON.parse(JSON.stringify(compileToProgramIRV2(source)));
  bad.functions.find(f=>f.name==='kernel_add').body.left.index=99;
  assert.throws(()=>compileProgramIRV2(bad,options));
});
