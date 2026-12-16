// Candidate guest integration. Compiler-produced ESM only, not the host oracle.
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {compileProgramV2,compileToProgramIRV2,compileProgramIRV2} from '../src/program-v2.mjs';
const bytes=readFileSync(new URL('./fixtures/research-lazy-division-corpus-v1.json',import.meta.url));
assert.equal(createHash('sha1').update('blob '+bytes.length+'\0').update(bytes).digest('hex'),'327ce5e87e0dfee41702c7595cf422ecccd1ba40');
const corpus=JSON.parse(bytes);
test('checked division observes only the selected guest arm',async()=>{
 const ir=compileToProgramIRV2(corpus.source),esm=compileProgramV2(corpus.source);
 assert.equal(compileProgramIRV2(JSON.parse(JSON.stringify(ir))),esm);
 const guest=await import('data:text/javascript;charset=utf-8,'+encodeURIComponent(esm));
 const counts={value:0,division_by_zero:0,integer_overflow:0};
 for(const c of corpus.cases){
  const args=[c.flag,c.a,c.b].map(BigInt);
  if(c.fault!==null)assert.throws(()=>guest.choose(...args),e=>e instanceof RangeError&&e.code===c.fault,JSON.stringify(c));
  else assert.equal(guest.choose(...args),BigInt(c.expected),JSON.stringify(c));
  counts[c.fault??'value']++;
 }
 assert.deepEqual(counts,{value:65,division_by_zero:6,integer_overflow:1});
});
test('finite signed integer matches do not truncate nominal literal identities',async()=>{
 const source='pub fnc choose(int n):int {return match n over on 1 -> {10;} on 257 -> {20;} else -> {30;} end;}';
 const ir=compileToProgramIRV2(source),esm=compileProgramV2(source);
 assert.equal(compileProgramIRV2(JSON.parse(JSON.stringify(ir))),esm);
 const guest=await import('data:text/javascript;charset=utf-8,'+encodeURIComponent(esm));
 for(const [n,want] of [[1n,10n],[257n,20n],[513n,30n],[-255n,30n],[4294967297n,30n]])assert.equal(guest.choose(n),want);
 const duplicate='pub fnc choose(int n):int {return match n over on 1 -> {10;} on 1 -> {20;} else -> {30;} end;}';
 assert.throws(()=>compileProgramV2(duplicate),/error: program/);
});
