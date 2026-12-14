import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {compileAttoScalarV1,compileProgramIRV2,compileToProgramIRV2} from '../src/program-v2.mjs';
const source=readFileSync(new URL('../contracts/queue-delivery-v1/lease-guards.atto',import.meta.url),'utf8');
const load=async s=>{const esm=compileAttoScalarV1(s);assert.equal(compileProgramIRV2(JSON.parse(JSON.stringify(compileToProgramIRV2(s)))),esm);return import('data:text/javascript;base64,'+Buffer.from(esm).toString('base64'));};
const pairs=[["if now < watermark { return 0; }","if now < 0 - 1 { return 0; }"],["if deadline > now { return 0; }","if deadline > now + 1 { return 0; }"],["if now < deadline {","if now < deadline + 1 {"],["if token eq epoch {","if token > 0 {"],["if deadline < proposed { return 1; }","if deadline < proposed + 1 { return 1; }"]];
test('compiled queue lease predicates and weakened controls',async()=>{
 const g=await load(source);assert.equal(g.main(),42n);
 for(const [needle,replacement] of pairs){assert.equal(source.split(needle).length,2);const mutant=await load(source.replace(needle,replacement));assert.equal(mutant.main(),1n);}
 console.log('QUEUE_DELIVERY_SCALAR_PASS cases=27 mutants=5');
});
