import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {compileAttoScalarV1,compileProgramIRV2,compileToProgramIRV2} from '../src/program-v2.mjs';
const source=readFileSync(new URL('../contracts/attoxp-delivery-v1/admission.atto',import.meta.url),'utf8');
const load=async s=>{const esm=compileAttoScalarV1(s);assert.equal(compileProgramIRV2(JSON.parse(JSON.stringify(compileToProgramIRV2(s)))),esm);return import('data:text/javascript;base64,'+Buffer.from(esm).toString('base64'));};
const cases=[];
for(let i=0;i<32;i++)cases.push(Array.from({length:5},(_,j)=>BigInt((i>>j)&1)));
for(let j=0;j<5;j++)for(const x of [-1n,2n]){const a=[1n,1n,1n,1n,1n];a[j]=x;cases.push(a);}
const ref=a=>a.every(x=>x===1n)?1n:0n;
test('real Atto compiler delivery scalar truth table and weakened gate controls',async()=>{
 const g=await load(source);assert.equal(g.main(),42n);for(const a of cases)assert.equal(g.admit(...a),ref(a));
 for(const flag of ["live","permitted","actor_matches","generation_matches","revision_matches"]){const needle='flag('+flag+')';assert.equal(source.split(needle).length,2);const mutant=await load(source.replace(needle,'1'));assert.equal(mutant.main(),1n);assert(cases.some(a=>mutant.admit(...a)!==ref(a)));}
 console.log('ATTOXP_DELIVERY_JS_PASS cases=42 mutants=5');
});
