import test from 'node:test';
import assert from 'node:assert/strict';
import {compileProgramV2,compileToProgramIRV2,compileProgramIRV2} from '../src/program-v2.mjs';
const source='pub fnc mul(float x, float y): float { return x*y; } fnc neg(float x): float { return -x; } pub fnc main(): int { if neg(mul(2.0, 0.5)) neq -1.0 then return 7; fi return 42; }';
test('root float callable uses real generated ESM and exact typed IR',async()=>{
 const code=compileProgramV2(source);
 assert.equal(compileProgramIRV2(JSON.parse(JSON.stringify(compileToProgramIRV2(source)))),code);
 const g=await import('data:text/javascript;base64,'+Buffer.from(code).toString('base64'));
 assert.equal(g.main(),42n);
 assert.equal(g.mul(2.0,0.5),1.0);
 assert.ok(Object.is(g.mul(-0.0,1.0),-0.0));
 assert.ok(Number.isNaN(g.mul(0.0,Infinity)));
 for(const bad of [1n,'1',true,{},null])assert.throws(()=>g.mul(bad,1.0),TypeError);
});
test('float callable rejects implicit input/return narrowing and forged IR',()=>{
 for(const s of ['fnc f(float x): float { return x; } pub fnc main(): int { return f(1); }','pub fnc f(float x): int { return x; }','pub fnc f(int x): float { return x; }'])assert.throws(()=>compileProgramV2(s));
 const ir=compileToProgramIRV2(source);ir.functions[0].paramTypes[0]='int';
 assert.throws(()=>compileProgramIRV2(ir));
});
