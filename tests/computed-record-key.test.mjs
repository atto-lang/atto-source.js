import test from 'node:test';
import assert from 'node:assert/strict';
import {compileToIR,compileIR} from '../src/compiler.mjs';
const source=b=>'pub fnc main():int{'+b+'}';
test('computed closed Record keys execute exact static projections',async()=>{
for(const body of ["const foo=\"xyz\";const r=.{[foo]=42};return r.xyz;","const foo=\"xyz\";const r=.{`${foo}`=42};return r.xyz;","const prefix=\"user\";const id=42;const r=.{`${prefix}_${id}`=42};return r[\"user_42\"];","const prefix=\"a\";const r=.{[prefix+\" b\"]=42};return r[\"a b\"];","const foo=\"xyz\";const Record r=(:, [foo]=42);return r.xyz;","const foo=\"xyz\";const Record r=(:, `${foo}`=42);return r.xyz;","const foo=\"xyz\";const r={|[foo]=42|};return r.xyz;","const foo=\"xyz\";const r=.{outer:.{[foo]=42}};return r.outer.xyz;","const foo=\"xyz\";const r=.{[foo]=40,`XYZ`=2};return r.xyz+r.XYZ;","const foo=\"xyz\";const Record<infer R> a=.{[foo]=1};const Record<R> b=.{`xyz`=42};return b.xyz;","const a=\"a\";const b=\"b\";const r=.{[`${a}`+b]=42};return r.ab;","const x=true;const r=.{`flag_${x}`=42};return r.flag_true;"]){
 const js=compileIR(compileToIR(source(body)));
 const mod=await import('data:text/javascript;base64,'+Buffer.from(js).toString('base64'));
 assert.equal(mod.main(),42n,body);
}
});
test('computed keys reject dynamic operands, decoded collisions and wrong roles',()=>{
for(const body of ["const foo=\"xyz\";const r=.{[foo]=1,`xyz`=2};","const foo=\"xyz\";const r=.{`${foo}`=1,[foo]=2};","const foo=\"x-y\";const r=(:,[foo]=1);","const foo=\"x-y\";const r=(:,`${foo}`=1);","const foo=42;const r=.{[foo]=1};","const r=.{[missing]=1};","const r=.{`${missing}`=1};","const foo=\"x\";const r=.{[foo]:1};","const foo=\"x\";const r=.{[foo]:=1};","const foo=\"x\";const r=.{[foo]=>1};","const foo=\"x\";const r=.{`${foo+foo}`=1};","const foo=\"x\";const r=.{[foo*foo]=1};","const foo=\"x\";const r=.{[foo]=1,\"\\u0078\"=2};","const foo=\"x\";const r=.{[foo]=1,${foo}=2};"])assert.throws(()=>compileToIR(source(body+'return 0;')),undefined,body);
assert.throws(()=>compileToIR('pub fnc main(int foo):int{const r=.{[foo]=1};return 0;}'),/E_RECORD_LABEL/);
});

// Compiler metadata may allocate; these closed scalar Records must be erased
// before emitted guest code. Equality is stronger than a runtime result alone.
// This does not certify JS engine GC, BigInt allocation, or native AOT.
test('computed closed Record lowering erases keys and shape metadata',()=>{
 const baseline=compileToIR(source('return 42;'));
 const emitted=compileIR(baseline);
 for(const body of ["const foo=\"xyz\";const r=.{[foo]=42};return r.xyz;","const foo=\"xyz\";const r=.{`${foo}`=42};return r.xyz;","const r=.{`xyz`=42};return r.xyz;","const foo=\"xyz\";const r=(:,[foo]=42);return r.xyz;","const foo=\"xyz\";const r={|[foo]=42|};return r.xyz;","const foo=\"xyz\";const r=.{inner:.{[foo]=42}};return r.inner.xyz;"]){
  const ir=compileToIR(source(body));
  assert.deepEqual(ir,baseline,body);
  assert.equal(compileIR(ir),emitted,body);
 }
});
