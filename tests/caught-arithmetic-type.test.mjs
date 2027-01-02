import test from 'node:test';
import assert from 'node:assert/strict';
import {compileProgramV2,compileToProgramIRV2,compileProgramIRV2} from '../src/program-v2.mjs';
const MIN=-(1n<<63n),MAX=(1n<<63n)-1n;
const edges=[MIN,MIN+1n,-3037000500n,-3037000499n,-2n,-1n,0n,1n,2n,3037000499n,3037000500n,MAX-1n,MAX];
const source=`
fnc multiply(int a,int b):int{return a*b;}
pub fnc selective(int a,int b,int d):int{try{return Integer.div_trunc(multiply(a,b), d);}catch(err){if err is type ArithmeticOverflowError {return 73;}else{throw err;}}finally{}}
pub fnc zero_only(int a,int b,int d):int{try{return Integer.div_trunc(multiply(a,b), d);}catch(err){if err is type DivisionByZeroError {return 99;}else{throw err;}}}
pub fnc ordinary():int{try{throw new Error("ordinary");}catch(err){if err is type ArithmeticOverflowError {return 73;}else{throw err;}}}
pub fnc terminal():int{try{panic! new Error("terminal");}catch(err){if err is type ArithmeticOverflowError {return 73;}else{throw err;}}}
`;
async function guest(src){const esm=compileProgramV2(src);assert.equal(compileProgramIRV2(JSON.parse(JSON.stringify(compileToProgramIRV2(src)))),esm);return import('data:text/javascript;base64,'+Buffer.from(esm).toString('base64'));}
const arithmetic=(name,code)=>e=>e instanceof RangeError&&e.name===name&&e.code===code&&Object.isFrozen(e);
const overflow=arithmetic('ArithmeticOverflowError','integer_overflow'),zero=arithmetic('DivisionByZeroError','division_by_zero');
test('generated selective recovery preserves category and first failure',async()=>{
  const g=await guest(source);const counts=[0,0,0,0];
  for(const a of edges)for(const b of edges)for(const d of edges){
    const p=a*b;
    if(p<MIN||p>MAX){counts[1]++;assert.equal(g.selective(a,b,d),73n);assert.throws(()=>g.zero_only(a,b,d),overflow);}
    else if(d===0n){counts[2]++;assert.throws(()=>g.selective(a,b,d),zero);assert.equal(g.zero_only(a,b,d),99n);}
    else if(p===MIN&&d===-1n){counts[3]++;assert.equal(g.selective(a,b,d),73n);assert.throws(()=>g.zero_only(a,b,d),overflow);}
    else{counts[0]++;assert.equal(g.selective(a,b,d),p/d);assert.equal(g.zero_only(a,b,d),p/d);}
  }
  assert.deepEqual(counts,[1186,910,99,2]);
  assert.throws(()=>g.ordinary(),e=>e.effect==='throw'&&e.message==='ordinary');
  assert.throws(()=>g.terminal(),e=>e.effect==='panic'&&e.message==='terminal');
  assert.throws(()=>g.selective(1,2n,3n),TypeError);
  console.log('JS_SELECTIVE_RECOVERY_PASS calls=4394 triples=2197');
});
test('source and supplied IR cannot escape caught type scope',()=>{
  for(const src of [
    'pub fnc main(int x):bool{return x is type ArithmeticOverflowError;}',
    'pub fnc main():int{try{return 1;}catch(e){return 2;}finally{return 3;}}',
    'pub fnc main():int{try{return 1;}catch(e){if e is type UnknownError{return 2;}else{throw e;}}}',
    'fnc ArithmeticOverflowError():int{return 0;} pub fnc main():int{try{return 1;}catch(e){if e is type ArithmeticOverflowError{return 2;}else{throw e;}}}'
  ])assert.throws(()=>compileProgramV2(src),undefined,src);
  const src='pub fnc main():int{try{return 1;}catch(e){if e is type ArithmeticOverflowError{return 2;}else{throw e;}}}';
  for(const mutate of [
    b=>b.handler.condition.slot=9999,b=>b.handler.condition.slot=-0,
    b=>b.handler.condition.errorType='Error',b=>b.body=b.handler.condition,
    b=>b.handler.condition.extra=true,b=>b.handler=b.handler.condition
  ]){const ir=compileToProgramIRV2(src);mutate(ir.functions[0].body);assert.throws(()=>compileProgramIRV2(ir),/program IR/);}
});
