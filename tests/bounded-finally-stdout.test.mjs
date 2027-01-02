import test from 'node:test';
import assert from 'node:assert/strict';
import {compileProgramV2,compileToProgramIRV2,compileProgramIRV2} from '../src/program-v2.mjs';
const opts={stdout:true}, MIN=-(1n<<63n), MAX=(1n<<63n)-1n;
const edges=[MIN,MIN+1n,-3037000500n,-3037000499n,-2n,-1n,0n,1n,2n,3037000499n,3037000500n,MAX-1n,MAX];
const source=`
fnc calculate(int a,int b,int d):int{
 try{stdio.out.write("P");return Integer.div_trunc(a*b, d);}
 catch(err){if err is type ArithmeticOverflowError{stdio.out.write("C");return 73;}else{throw err;}}
 finally{stdio.out.write("I");}
}
pub fnc main(int a,int b,int d):int{
 try{return calculate(a,b,d);}catch(err){stdio.out.write("O");throw err;}
 finally{process.stdout.write("F");}
}
`;
const load=async src=>{
 const ir=compileToProgramIRV2(src,opts),esm=compileProgramV2(src,opts);
 assert.equal(compileProgramIRV2(JSON.parse(JSON.stringify(ir)),opts),esm);
 return import('data:text/javascript;base64,'+Buffer.from(esm).toString('base64'));
};
test('nested finally executes once in inner-to-outer order on generated arithmetic guests',async()=>{
 const g=await load(source),counts=[0,0,0,0];
 for(const a of edges)for(const b of edges)for(const d of edges){
  let trace='';const sink=s=>{trace+=s;},p=a*b;
  if(p<MIN||p>MAX){counts[1]++;assert.equal(g.main(sink,a,b,d),73n);assert.equal(trace,'PCIF');}
  else if(d===0n){counts[2]++;assert.throws(()=>g.main(sink,a,b,d),e=>e.code==='division_by_zero');assert.equal(trace,'PIOF');}
  else if(p===MIN&&d===-1n){counts[3]++;assert.equal(g.main(sink,a,b,d),73n);assert.equal(trace,'PCIF');}
  else{counts[0]++;assert.equal(g.main(sink,a,b,d),p/d);assert.equal(trace,'PIF');}
 }
 assert.deepEqual(counts,[1186,910,99,2]);
 console.log('JS_FINALLY_ARITHMETIC_PASS calls=2197');
});
test('pending result, ordinary rethrow, handler failure, terminal effects, and capability failure',async()=>{
 for(const [body,expected,trace,kind] of [
  ['try{return 42;}catch(e){return 0;}finally{stdio.out.write("F");}',42n,'F',null],
  ['try{throw new Error("ordinary");}catch(e){throw e;}finally{stdio.out.write("F");}',null,'F','throw'],
  ['try{throw new Error("first");}catch(e){throw new Error("second");}finally{stdio.out.write("F");}',null,'F','throw'],
  ['try{raise! new Error("raised");}catch(e){stdio.out.write("X");return 0;}finally{stdio.out.write("F");}',null,'F','raise'],
  ['try{panic! new Error("panic");}catch(e){stdio.out.write("X");return 0;}finally{stdio.out.write("F");}',null,'F','panic'],
  ['if true{return 42;}else{try{return 0;}catch(e){return 0;}finally{stdio.out.write("X");}}',42n,'',null]
 ]){
  const g=await load('pub fnc main():int{'+body+'}');
  let out='';const sink=s=>{out+=s;};
  if(kind)assert.throws(()=>g.main(sink),e=>e.effect===kind&&(body.includes('"second"')?e.message==='second':true));
  else assert.equal(g.main(sink),expected);
  assert.equal(out,trace,body);
 }
 const g=await load(source);let out='';
 assert.throws(()=>g.main(s=>{out+=s;if(s==='I')throw new Error('host');},1n,2n,1n),/stdout capability failed/);
 assert.equal(out,'PIF'); // host fault bypasses guest catch; outer cleanup remains registered
 assert.throws(()=>g.main(1n,2n,1n),/explicit stdout capability/);
});
test('finally admission retains existing IR capability and bounded cleanup restrictions',()=>{
 assert.throws(()=>compileProgramV2(source),/E_STDOUT_PROFILE/);
 const ir=compileToProgramIRV2(source,opts);
 assert.throws(()=>compileProgramIRV2(ir),/E_STDOUT_PROFILE/);
 ir.functions[0].body.message=42;
 assert.throws(()=>compileProgramIRV2(ir,opts),/E_STDOUT_PROFILE/);
 for(const cleanup of ['return 7;','throw new Error("x");','stdio.out.write(7);','stdio.out.write("A");stdio.out.write("B");','stdio.out.write("x", "y");']){
  assert.throws(()=>compileProgramV2('pub fnc main():int{try{return 42;}catch(e){return 0;}finally{'+cleanup+'}}',opts),/error:/);
 }
 assert.throws(()=>compileProgramV2('pub fnc main(int stdio):int{try{return 42;}catch(e){return 0;}finally{stdio.out.write("F");}}',opts),/error:/);
});
