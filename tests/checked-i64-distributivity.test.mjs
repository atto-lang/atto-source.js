import test from 'node:test';
import assert from 'node:assert/strict';
import {compileAttoScalarV1,compileProgramIRV2,compileToProgramIRV2} from '../src/program-v2.mjs';
const lo=-(1n<<63n),hi=(1n<<63n)-1n;
const source=`pub fnc factored(int a,int b,int c): int { return a*(b+c); }
pub fnc expanded(int a,int b,int c): int { return a*b+a*c; }
pub fnc unused_sum(int a,int b,int c): int { val int x=b+c; return a; }
pub fnc unused_product(int a,int b,int c): int { val int x=a*b; return c; }
pub fnc left_error(int a,int b,int c): int { return (a*b)+Integer.div_trunc(1, c); }
pub fnc right_error(int a,int b,int c): int { return Integer.div_trunc(1, c)+(a*b); }
`;
const fit=x=>x>=lo&&x<=hi;
const checked=x=>fit(x)?['ok',x]:['OVERFLOW'];
function ref(name,a,b,c){
 const p=a*b,q=a*c,s=b+c;
 switch(name){
 case 'factored':return fit(s)?checked(a*s):['OVERFLOW'];
 case 'expanded':return fit(p)&&fit(q)?checked(p+q):['OVERFLOW'];
 case 'unused_sum':return fit(s)?['ok',a]:['OVERFLOW'];
 case 'unused_product':return fit(p)?['ok',c]:['OVERFLOW'];
 case 'left_error':return !fit(p)?['OVERFLOW']:c===0n?['DIVISION_BY_ZERO']:checked(p+1n/c);
 case 'right_error':return c===0n?['DIVISION_BY_ZERO']:!fit(p)?['OVERFLOW']:checked(1n/c+p);
 default:throw Error(name);
 }
}
test('actual emitted ESM preserves checked distributivity and eager error order',async()=>{
 const esm=compileAttoScalarV1(source);
 assert.equal(compileProgramIRV2(JSON.parse(JSON.stringify(compileToProgramIRV2(source)))),esm);
 const guest=await import('data:text/javascript;base64,'+Buffer.from(esm).toString('base64'));
 const edge=[lo,lo+1n,-3037000500n,-2n,-1n,0n,1n,2n,3037000500n,hi];
 const names=['factored','expanded','unused_sum','unused_product','left_error','right_error'];
 const counts={ok:0,OVERFLOW:0,DIVISION_BY_ZERO:0};
 let factoringErases=0,expansionErases=0,orderMatters=0;
 for(const a of edge)for(const b of edge)for(const c of edge){
   const f=ref('factored',a,b,c)[0],e=ref('expanded',a,b,c)[0];
   if(f==='ok'&&e!=='ok')factoringErases++;
   if(e==='ok'&&f!=='ok')expansionErases++;
   if(ref('left_error',a,b,c)[0]!==ref('right_error',a,b,c)[0])orderMatters++;
   for(const name of names){
     const expected=ref(name,a,b,c),label=name+' '+[a,b,c].join(',');
     if(expected[0]==='ok')assert.equal(guest[name](a,b,c),expected[1],label);
     else assert.throws(()=>guest[name](a,b,c),x=>x instanceof RangeError&&x.message.startsWith('ORES_I64_'+expected[0]+':'),label);
     counts[expected[0]]++;
   }
 }
 assert.equal(Object.values(counts).reduce((x,y)=>x+y,0),6000);
 assert(factoringErases>0&&expansionErases>0&&orderMatters>0);
 console.log('JS_DISTRIBUTIVITY_PASS '+JSON.stringify({total:6000,...counts,factoringErases,expansionErases,orderMatters}));
});
