import test from 'node:test';
import assert from 'node:assert/strict';
import {compileAttoScalarV1,compileProgramV2,compileToProgramIRV2,compileProgramIRV2} from '../src/program-v2.mjs';
const lo=-(1n<<63n),hi=(1n<<63n)-1n;
const src=`pub fnc product(int a,int b): int { return a*b; }
pub fnc direct(int a,int b,int c): int { return a*b; }
pub fnc unused(int a,int b,int c): int { val int x=a*b; return 0; }
pub fnc nested(int a,int b,int c): int { val int x=product(a,b); return x*c; }
pub fnc selected(int a,int b,int c): int { if c eq 0 { return a*b; } return b*c; }
pub fnc quotient(int a,int b,int c): int { return Integer.div_trunc(a, b); }
pub fnc remainder(int a,int b,int c): int { return Integer.rem(a,b); }
pub fnc first(int a,int b,int c): int { val int x=a*b; return Integer.div_trunc(x, c); }
`;
function checked(x) { return x<lo||x>hi?['OVERFLOW']:['ok',x]; }
function quotient(a,b) { return b===0n?['DIVISION_BY_ZERO']:checked(a/b); }
function reference(name,a,b,c) {
  const x=checked(a*b);
  switch(name) {
    case 'direct': return x;
    case 'unused': return x[0]==='ok'?['ok',0n]:x;
    case 'nested': return x[0]==='ok'?checked(x[1]*c):x;
    case 'selected': return checked(c===0n?a*b:b*c);
    case 'quotient': return quotient(a,b);
    case 'remainder': return b===0n?['DIVISION_BY_ZERO']:['ok',a%b];
    case 'first': return x[0]==='ok'?quotient(x[1],c):x;
    default: throw new Error(name);
  }
}
test('actual source and validated IR ESM agree with ordered BigInt reference',async()=>{
  const esm=compileAttoScalarV1(src);
  assert.equal(compileProgramV2(src),esm);
  assert.equal(compileProgramIRV2(JSON.parse(JSON.stringify(compileToProgramIRV2(src)))),esm);
  const guest=await import('data:text/javascript;base64,'+Buffer.from(esm).toString('base64'));
  const edge=[lo,lo+1n,-3037000500n,-1n,0n,1n,3037000500n,hi];
  const names=['direct','unused','nested','selected','quotient','remainder','first'];
  const counts={ok:0,OVERFLOW:0,DIVISION_BY_ZERO:0};
  let unusedTraps=0,branchAvoided=0,firstOverflow=0;
  for(const a of edge) for(const b of edge) for(const c of edge) for(const name of names) {
    const expected=reference(name,a,b,c);
    const label=name+' '+[a,b,c].join(',');
    if(expected[0]==='ok') assert.equal(guest[name](a,b,c),expected[1],label);
    else assert.throws(()=>guest[name](a,b,c),e=>e instanceof RangeError&&e.message.startsWith('ORES_I64_'+expected[0]+':'),label);
    counts[expected[0]]++;
    if(name==='unused'&&expected[0]==='OVERFLOW') unusedTraps++;
    if(name==='selected'&&c!==0n&&expected[0]==='ok'&&checked(a*b)[0]==='OVERFLOW') branchAvoided++;
    if(name==='first'&&c===0n&&expected[0]==='OVERFLOW') firstOverflow++;
  }
  assert.equal(Object.values(counts).reduce((a,b)=>a+b,0),3584);
  assert(counts.ok>0&&counts.OVERFLOW>0&&counts.DIVISION_BY_ZERO>0);
  assert(unusedTraps>0&&branchAvoided>0&&firstOverflow>0);
  console.log('JS_CHECKED_COMPOSITION_PASS '+JSON.stringify({total:3584,...counts,unusedTraps,branchAvoided,firstOverflow}));
});
