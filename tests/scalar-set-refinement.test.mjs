import test from 'node:test';
import assert from 'node:assert/strict';
import {compileToProgramIRV2,compileProgramIRV2,compileProgramV2} from '../src/program-v2.mjs';

const MIN=-(1n<<63n), MAX=(1n<<63n)-1n;
const checked=v=>{if(v<MIN||v>MAX)throw Object.assign(new RangeError('overflow'),{code:'integer_overflow',abiCode:65537});return v;};
const divide=(a,b)=>{if(b===0n)throw Object.assign(new RangeError('division by zero'),{code:'division_by_zero',abiCode:65538});return checked(a/b);};
const steps=n=>Array.from({length:n},(_,i)=>({bit:1n<<BigInt(i),delta:BigInt(i%2?-(i+1):i+1)}));
function source(n){
 return 'pub fnc refine(int mask, int initial): int { let int q = initial;\n'+steps(n).map(({bit,delta})=>
  'if (mask & '+bit+') != 0 then set q <- q '+(delta<0n?'- '+(-delta):'+ '+delta)+'; fi').join('\n')+'\nreturn q; }';
}
// Independent bounded interpreter for only the emitted scalar subset.
// Unknown nodes are test failures, not inferred or silently accepted.
function evaluate(e,args,env=new Map()){
 const ev=x=>evaluate(x,args,env);
 switch(e.kind){
  case 'int':return checked(BigInt(e.value));
  case 'param':return args[e.index];
  case 'capture':assert.ok(env.has(e.slot));return env.get(e.slot);
  case 'local':{const next=new Map(env);assert.ok(!next.has(e.slot));next.set(e.slot,ev(e.init));return evaluate(e.body,args,next);}
  case 'if':{const c=ev(e.condition);assert.equal(typeof c,'boolean');return ev(c?e.yes:e.no);}
  case 'compare':{const a=ev(e.left),b=ev(e.right);switch(e.op){case '!=':return a!==b;case '>':return a>b;default:assert.fail('unexpected comparison '+e.op);}}
  case 'binary':{const a=ev(e.left),b=ev(e.right);switch(e.op){case '+':return checked(a+b);case '-':return checked(a-b);case '&':return checked(a&b);case '/':return divide(a,b);default:assert.fail('unexpected binary '+e.op);}}
  default:assert.fail('unexpected IR node '+e.kind);
 }
}
function reference(n,mask,initial){
 let v=initial;
 for(const {bit,delta} of steps(n))if((mask&bit)!==0n)v=checked(v+delta);
 return v;
}
function outcome(f){
 try{return {ok:true,value:f()};}
 catch(e){if(e instanceof RangeError){assert.ok(['integer_overflow','division_by_zero'].includes(e.code),'unclassified arithmetic failure: '+e);assert.equal(e.abiCode,e.code==='integer_overflow'?65537:65538);return {ok:false,code:e.code,abiCode:e.abiCode};}throw e;}
}
function chain(body,n){
 const slots=new Set();
 let last=null;
 for(let i=0;i<=n;i++){
  assert.equal(body.kind,'local');assert.ok(!slots.has(body.slot));slots.add(body.slot);
  if(i===0){assert.equal(body.init.kind,'param');assert.equal(body.init.index,1);}
  else{
   assert.equal(body.init.kind,'if');assert.equal(body.init.no.kind,'capture');
   assert.equal(body.init.no.slot,last);
   assert.equal(body.init.yes.kind,'binary');assert.equal(body.init.yes.left.kind,'capture');assert.equal(body.init.yes.left.slot,last);
  }
  last=body.slot;body=body.body;
 }
 assert.equal(body.kind,'capture');assert.equal(body.slot,last);
}
test('scalar join translation validation: all 8-step masks and signed boundary inputs',async()=>{
 const n=8, text=source(n), ir=compileToProgramIRV2(text);
 const f=ir.functions.find(x=>x.name==='refine');assert.ok(f);chain(f.body,n);
 const serialized=JSON.parse(JSON.stringify(ir));
 const js=compileProgramIRV2(serialized);assert.equal(js,compileProgramV2(text));
 const guest=await import('data:text/javascript;charset=utf-8,'+encodeURIComponent(js));
 let total=0,traps=0;
 for(let m=0n;m<256n;m++)for(const initial of [MIN,MIN+1n,-1n,0n,1n,MAX-1n,MAX]){
  const expected=outcome(()=>reference(n,m,initial));
  assert.deepEqual(outcome(()=>evaluate(f.body,[m,initial])),expected,'IR mask '+m+' initial '+initial);
  assert.deepEqual(outcome(()=>guest.refine(m,initial)),expected,'guest mask '+m+' initial '+initial);
  total++;if(!expected.ok)traps++;
 }
 assert.equal(total,1792);assert.ok(traps>0&&traps<total);
 console.log('SCALAR_SET_REFINEMENT cases='+total+' traps='+traps+' lanes=source-oracle,checked-ir,emitted-esm');
});
test('sixteen sequential joins retain one continuation and reject invalid scope in serialized IR',()=>{
 const ir=compileToProgramIRV2(source(16)),f=ir.functions.find(x=>x.name==='refine');
 assert.ok(f);chain(f.body,16);
 const bad=JSON.parse(JSON.stringify(ir)),g=bad.functions.find(x=>x.name==='refine');
 g.body.body.init.no.slot=g.body.body.slot; // use-before-definition of join slot
 assert.throws(()=>compileProgramIRV2(bad));
});


test('two-arm joins preserve exact arithmetic failure and lazy evaluation',async()=>{
 const text='pub fnc refine(int selector, int initial, int divisor): int { let int q = initial; if (Integer.div_trunc(selector, divisor)) > 0 then set q <- q + 1; else set q <- q - 1; fi return q; }';
 const ir=compileToProgramIRV2(text),f=ir.functions.find(x=>x.name==='refine');
 assert.ok(f);assert.equal(f.body.body.init.kind,'if');
 const js=compileProgramIRV2(JSON.parse(JSON.stringify(ir)));
 assert.equal(js,compileProgramV2(text));
 const guest=await import('data:text/javascript;charset=utf-8,'+encodeURIComponent(js));
 let cases=0,ok=0,overflow=0,zero=0;
 for(const selector of [MIN,-1n,0n,1n,MAX])for(const initial of [MIN,MIN+1n,0n,MAX-1n,MAX])for(const divisor of [-1n,0n,1n]){
  const expected=outcome(()=>checked(initial+(divide(selector,divisor)>0n?1n:-1n)));
  assert.deepEqual(outcome(()=>evaluate(f.body,[selector,initial,divisor])),expected);
  assert.deepEqual(outcome(()=>guest.refine(selector,initial,divisor)),expected);
  cases++;if(expected.ok)ok++;else if(expected.code==='integer_overflow')overflow++;else zero++;
 }
 assert.equal(cases,75);assert.deepEqual([ok,overflow,zero],[36,14,25]);
 console.log('SCALAR_SET_TWO_ARM cases='+cases+' ok='+ok+' overflow='+overflow+' zero='+zero);
});
test('scalar set joins reject noninteger else and nonboolean conditions',()=>{
 for(const text of [
  'pub fnc f(): int { let int q = 1; if true then set q <- 2; else set q <- false; fi return q; }',
  'pub fnc f(): int { let int q = 1; if 1 then set q <- 2; fi return q; }'
 ])assert.throws(()=>compileProgramV2(text),undefined,text);
});
