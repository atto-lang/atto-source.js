import test from 'node:test';
import assert from 'node:assert/strict';
import {compileProgramV2,compileToProgramIRV2,compileProgramIRV2} from '../src/program-v2.mjs';
import {validateProgramIRV2} from '../src/program-ir-v2.mjs';
const min=-(1n<<63n),max=(1n<<63n)-1n;
const defs='define enum P as Below(int a) -> on < a Between(int lo,int hi) -> on lo..hi Above(int b) -> on > b end';
const orders=[[0,1,2],[0,2,1],[1,0,2],[1,2,0],[2,0,1],[2,1,0]];
// Independent direct scalar predicate oracle, not the compiler's frontier.
// Arbitrary source order and distinct outputs catch accidental final-arm
// substitution or sorting arm bodies along with their coverage metadata.
test('parameter ranges agree with pointwise oracle through emitted ESM',async()=>{
 const cuts=[min+1n,-4294967297n,-3n,-1n,0n,1n,3n,4294967297n,max-1n];
 let programs=0,checks=0;
 for(const a of cuts)for(const b of cuts){
   if(a>b)continue;
   const arms=['P.Below('+a+') -> 11','P.Between('+a+','+b+') -> 22','P.Above('+b+') -> 33'];
   const values=[min,max,a-1n,a,a+1n,b-1n,b,b+1n,...Array.from({length:17},(_,i)=>BigInt(i-8))];
   for(const order of orders){
     const source=defs+' pub fnc classify(int x): int { return match<int> x over '+order.map(i=>arms[i]).join(', ')+' end; }';
     const checked=validateProgramIRV2(JSON.parse(JSON.stringify(compileToProgramIRV2(source))));
     const esm=compileProgramIRV2(checked);
     assert.equal(esm,compileProgramV2(source));
     const ns=await import('data:text/javascript;charset=utf-8,'+encodeURIComponent(esm));
     for(const x of values){
       if(x<min||x>max)continue;
       const expected=x<a?11n:x>b?33n:22n;
       assert.equal(ns.classify(x),expected,'a='+a+' b='+b+' x='+x+' order='+order);
       checks++;
     }
     programs++;
   }
 }
 assert.equal(programs,270);
 assert.ok(checks>=6000);
 console.log('PARAMETER_RANGE_ORACLE programs='+programs+' guest_calls='+checks);
});
test('admission detects one-point gaps and overlaps under every source permutation',()=>{
 let checks=0;
 for(const a of [-3n,-1n,0n,1n,3n]){
  for(const [middle,diagnostic] of [['P.Between('+(a+1n)+','+(a+2n)+') -> 22',/uncovered value/],['P.Between('+(a-1n)+','+(a+2n)+') -> 22',/overlapping/]]){
   const arms=['P.Below('+a+') -> 11',middle,'P.Above('+(a+2n)+') -> 33'];
   for(const order of orders){
    const src=defs+' pub fnc classify(int x): int { return match<int> x over '+order.map(i=>arms[i]).join(', ')+' end; }';
    assert.throws(()=>compileProgramV2(src),diagnostic,src);
    checks++;
   }
  }
 }
 assert.equal(checks,60);
 console.log('PARAMETER_RANGE_ADMISSION_MUTATIONS '+checks);
});
