import test from 'node:test';
import assert from 'node:assert/strict';
import {compileProgramV2,compileToProgramIRV2,compileProgramIRV2} from '../src/program-v2.mjs';
import {validateProgramIRV2} from '../src/program-ir-v2.mjs';
const MIN=-(1n<<63n),MAX=(1n<<63n)-1n;
const cuts=[MIN,MIN+1n,-4294967297n,-1n,0n,4294967296n,MAX-1n];
function source(left,right,arms='P.Left -> 11, P.Right -> 29'){
 return 'define enum P as Left -> on <= '+left+' Right -> on >= '+right+' end pub fnc classify(int x): int { return match<int> x over '+arms+' end; }';
}
test('adjacent signed i64 partitions preserve disjoint dispatch in either source order',async()=>{
 for(const cut of cuts){
  const samples=[...new Set([MIN,MAX,0n,cut-1n,cut,cut+1n,cut+2n].filter(x=>x>=MIN&&x<=MAX))];
  for(const arms of ['P.Left -> 11, P.Right -> 29','P.Right -> 29, P.Left -> 11']){
   const src=source(cut,cut+1n,arms);
   const ir=validateProgramIRV2(JSON.parse(JSON.stringify(compileToProgramIRV2(src))));
   const esm=compileProgramIRV2(ir);
   assert.equal(esm,compileProgramV2(src));
   const ns=await import('data:text/javascript;charset=utf-8,'+encodeURIComponent(esm));
   for(const x of samples)assert.equal(ns.classify(x),x<=cut?11n:29n,src+' input='+x);
  }
 }
});
test('overlap, a one-value gap and redundant fallback fail closed at partition boundaries',()=>{
 for(const cut of cuts){
  assert.throws(()=>compileProgramV2(source(cut,cut)),/overlapping named range/);
  if(cut+2n<=MAX)assert.throws(()=>compileProgramV2(source(cut,cut+2n)),/uncovered value/);
  assert.throws(()=>compileProgramV2(source(cut,cut+1n,'P.Left -> 11, P.Right -> 29, _ -> 0')),/unreachable wildcard/);
 }
});
