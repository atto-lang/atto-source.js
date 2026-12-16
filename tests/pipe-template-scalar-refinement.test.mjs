import test from 'node:test';
import assert from 'node:assert/strict';
import {compileProgramV2,compileToProgramIRV2,compileProgramIRV2} from '../src/program-v2.mjs';
const min=-(1n<<63n),max=(1n<<63n)-1n;
const values=new Set([min,min+1n,max,max-1n,0n,1n,-1n]);
for(let p=1n;p<=max;p*=10n)for(const n of [p-1n,p,p+1n]){if(n<=max)values.add(n);if(-n>=min)values.add(-n);}
let state=1n;for(let i=0;i<256;i++){state=BigInt.asUintN(64,state*6364136223846793005n+1442695040888963407n);values.add(BigInt.asIntN(64,state));}
const src='pub fnc main(int x,bool b):int { val string s=@@Q|v=${x},b=${b},v=${x}Q|; return s == "v=-9223372036854775808,b=false,v=-9223372036854775808" ? 42 : 17; }';
const guest=async code=>import('data:text/javascript;base64,'+Buffer.from(code).toString('base64'));
test('compile independent expected decimal and boolean renderings, including all signed decimal width boundaries',async()=>{
  let cases=0;for(const n of values)for(const b of [true,false]){
    const expected='v='+n.toString(10)+',b='+(b?'true':'false')+',v='+n.toString(10);
    const program=src.replace(/"v=-9223372036854775808,b=false,v=-9223372036854775808"/,JSON.stringify(expected));
    const ir=compileToProgramIRV2(program),code=compileProgramV2(program);
    assert.equal(compileProgramIRV2(JSON.parse(JSON.stringify(ir))),code);
    const m=await guest(code);assert.equal(m.main(n,b),42n);assert.equal(m.main(n,!b),17n);cases+=2;
  }
  assert.ok(cases>=1000);console.log('PIPE_SCALAR_RUNTIME_REFINEMENT_PASS cases='+cases);
});
test('exact byte budget at 256, next byte rejected, and malformed arrays denied without getters',async()=>{
  const mk=n=>'pub fnc main(int x):int { val string s=@@Q|'+ 'é'.repeat(118)+'a'.repeat(n)+'${x}Q|; return 42; }';
  const program=mk(0);const m=await guest(compileProgramV2(program));assert.equal(m.main(min),42n);
  assert.throws(()=>compileProgramV2(mk(1)),/error:/);
  const find=n=>{if(!n||typeof n!=='object')return;if(n.kind==='pipeString')return n;for(const v of Object.values(n)){const p=find(v);if(p)return p;}};
  for(const mutate of [p=>{delete p.segments[0];},p=>{p.holes.extra=1;},p=>{Object.defineProperty(p.segments,'0',{get(){throw new Error('getter executed');}});},p=>{p.holes[0].type='bool';}]){
    const ir=JSON.parse(JSON.stringify(compileToProgramIRV2(src)));mutate(find(ir));assert.throws(()=>compileProgramIRV2(ir),/error:/);
  }
});
