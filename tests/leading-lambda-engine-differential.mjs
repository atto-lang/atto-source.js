// Production ESM, test-only observer of the nested callable. No arithmetic
// or checks are rewritten. V8 optimization is distinct from Atto compilation.
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {compile} from '../src/compiler.mjs';
const mode=process.argv[2];
assert(['default','jitless','forced'].includes(mode));
const digest=s=>createHash('sha256').update(s).digest('hex');
const load=code=>import('data:text/javascript;charset=utf-8,'+encodeURIComponent(code));
const lo=-(1n<<63n),hi=(1n<<63n)-1n,mask=(1n<<64n)-1n;
const edges=[lo,lo+1n,-3037000500n,-2n,-1n,0n,1n,2n,3037000500n,hi-1n,hi];
let force, status;
if(mode==='forced'){
  // Internal V8 testing hooks only; no native syntax in guest artifacts.
  const prepare=new Function('f','%PrepareFunctionForOptimization(f);');
  const optimize=new Function('f','%OptimizeFunctionOnNextCall(f);');
  status=new Function('f','return %GetOptimizationStatus(f);');
  force=(f,a,b,want)=>{
    prepare(f);for(let i=0;i<32;i++)assert.equal(f(a,b),want);
    optimize(f);assert.equal(f(a,b),want);
    const result=status(f);
    assert(result&16,'V8 did not report optimized function: '+result);
    return result;
  };
}
let comparisons=0,controls=0,optimized=0;
for(const [style,prefix] of [['angle','<int>'],['bullet','int •']]){
 for(const [op,a,b] of [['+',20n,22n],['-',64n,22n],['*',6n,7n]]){
   const source=`pub fnc main(): int { const f = ${prefix} |int x,int y| -> x ${op} y; return f(${a},${b}); }`;
   const code=compile(source);assert.equal(compile(source),code);
   assert.equal((await load(code)).main(),42n);controls++;
   const tail=`return _lambda(${a}n,${b}n);`;
   assert.equal(code.split(tail).length,2);
   const observed=code.replace(tail,'return _lambda;');
   const probe=(await load(observed)).main();assert.equal(typeof probe,'function');
   if(force){console.log('V8_OPTIMIZED',style,op,force(probe,a,b,42n));optimized++;}
   let count=0,traps=0;
   function check(x,y){
     const want=op==='+'?x+y:op==='-'?x-y:x*y;
     if(want<lo||want>hi){
       assert.throws(()=>probe(x,y),e=>e instanceof RangeError&&/^E_OVERFLOW:/.test(e.message));
       traps++;
     }else assert.equal(probe(x,y),want);
     count++;
   }
   for(let x=-128n;x<=127n;x++)for(let y=-128n;y<=127n;y++)check(x,y);
   for(const x of edges)for(const y of edges)check(x,y);
   let state=0x8ef0d5721a67c931n;
   function next(){state^=state<<13n;state&=mask;state^=state>>7n;state^=state<<17n;state&=mask;return BigInt.asIntN(64,state);}
   for(let i=0;i<4096;i++)check(next(),next());
   assert.equal(count,69753);assert(traps>0);
   // Reject malformed values even after warm-up, then prove a valid call
   // still works. These are observer ABI controls, not Atto source admission.
   for(const args of [[1,2n],[lo-1n,0n],[0n,hi+1n],[true,2n]]){
     assert.throws(()=>probe(...args),e=>e instanceof TypeError&&/^E_TYPE:/.test(e.message));controls++;
   }
   assert.equal(probe(a,b),42n);controls++;
   comparisons+=count;
   console.log(JSON.stringify({style,op,count,traps,originalSha256:digest(code),observerSha256:digest(observed)}));
 }
 for(const [kind,body,trap] of [
   ['unused',`const f = ${prefix} |int x,int y| -> x; return f(42,9223372036854775807+1);`,true],
   ['intermediate',`const f = ${prefix} |int x| -> x; return f(9223372036854775807)+f(1)-f(1);`,true],
   ['shadow',`const x = 99; const f = ${prefix} |int x| -> x+2; return f(40);`,false]
 ]){
   const guest=await load(compile(`pub fnc main(): int { ${body} }`));
   if(trap)assert.throws(()=>guest.main(),e=>e instanceof RangeError&&/^E_OVERFLOW:/.test(e.message));
   else assert.equal(guest.main(),42n);
   controls++;
 }
}
assert.equal(comparisons,418518);assert.equal(controls,42);assert.equal(optimized,mode==='forced'?6:0);
console.log('JS_ENGINE_DIFFERENTIAL_PASS mode='+mode+' comparisons='+comparisons+' controls='+controls+' optimized='+optimized);
