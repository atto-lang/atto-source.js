import assert from 'node:assert/strict';
import {compileAttoScalarV1,compileProgramIRV2,compileToProgramIRV2} from '../src/program-v2.mjs';
const source=`pub fnc numerator(int a,int x,int b,int y,int c,int z): int { return a*x+b*y+c*z; }
pub fnc denominator(int a,int b,int c): int { return a+b+c; }`;
const esm=compileAttoScalarV1(source);
assert.equal(compileProgramIRV2(JSON.parse(JSON.stringify(compileToProgramIRV2(source)))),esm);
const guest=await import('data:text/javascript;base64,'+Buffer.from(esm).toString('base64'));
let cases=0,checks=0;
for(const a of [1n,8n,16n])for(const b of [1n,8n,16n])for(const c of [1n,8n,16n])
for(const x of [-32767n,-1n,0n,1n,32767n])for(const y of [-32767n,-1n,0n,1n,32767n])for(const z of [-32767n,-1n,0n,1n,32767n]){
 const expected=a*x+b*y+c*z;
 assert.equal(guest.numerator(a,x,b,y,c,z),expected);checks++;
 assert.equal(guest.numerator(c,z,a,x,b,y),expected);checks++;
 assert.equal(guest.denominator(a,b,c),a+b+c);checks++;
 cases++;
}
assert.equal(cases,3375);assert.equal(checks,10125);
console.log(JSON.stringify({backend:'js-emitted-esm',cases,checks}));
