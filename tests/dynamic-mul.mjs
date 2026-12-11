import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
const MIN=-(1n<<63n), MAX=(1n<<63n)-1n;
const edges=[MIN,MIN+1n,-3037000500n,-3037000499n,-2n,-1n,0n,1n,2n,3037000499n,3037000500n,MAX-1n,MAX];
const hash=x=>createHash('sha256').update(x).digest('hex');
export const SOURCE='pub fnc product(int a,int b): int { return a*b; }\n'+
  'pub fnc direct(int a,int b): int { return a*b; }\n'+
  'pub fnc named(int a,int b): int { return product(a,b); }\n';
export const cases=edges.flatMap(a=>edges.map(b=>({a,b,p:a*b})));
assert.equal(cases.length,169);
assert.equal(new Set(cases.map(({a,b})=>`${a},${b}`)).size,169);
assert.equal(cases.filter(({p})=>p>=MIN&&p<=MAX).length,99);
export function verify(fn,{a,b,p}){
  if(p>=MIN&&p<=MAX)assert.equal(fn(a,b),p,`value ${a},${b}`);
  else assert.throws(()=>fn(a,b),e=>e instanceof RangeError&&e.message.startsWith('ORES_I64_OVERFLOW:'),`overflow ${a},${b}`);
}
export function qualify(guest){
  let calls=0;
  for(const name of ['direct','named']){
    assert.equal(typeof guest[name],'function');
    for(const row of cases){verify(guest[name],row);calls++;}
    assert.throws(()=>guest[name](1,2n),TypeError);
    assert.throws(()=>guest[name](MAX+1n,0n),e=>e instanceof RangeError&&e.message.startsWith('ORES_I64_OVERFLOW:'));
    assert.equal(guest[name](6n,7n),42n,'reuse after rejected foreign input');
  }
  return calls;
}
async function main(){
  if(process.argv.length===3&&process.argv[2]==='--inventory'){
    console.log('JS_DYNAMIC_MUL_INVENTORY cases=169 values=99 overflows=70 compiler=NOT_EXECUTED');return;
  }
  assert.equal(process.argv.length,2);
  const {compileAttoScalarV1,compileProgramV2,compileToProgramIRV2,compileProgramIRV2}=await import('../src/program-v2.mjs');
  const esm=compileAttoScalarV1(SOURCE);
  assert.equal(compileProgramV2(SOURCE),esm);
  assert.equal(compileProgramIRV2(JSON.parse(JSON.stringify(compileToProgramIRV2(SOURCE)))),esm);
  const guest=await import('data:text/javascript;base64,'+Buffer.from(esm).toString('base64'));
  assert.equal(qualify(guest),338);
  console.log(JSON.stringify({source_sha256:hash(SOURCE),esm_sha256:hash(esm),calls:338,foreign_controls:4,recovery_calls:2}));
  console.log('JS_DYNAMIC_MUL_PASS cases=338 variants=2 values=198 overflows=140');
}
if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url))await main();
