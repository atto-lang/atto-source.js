import test from 'node:test';
import assert from 'node:assert/strict';
import {compileToIR,compileIR} from '../src/compiler.mjs';
const source=b=>'pub fnc main():int { '+b+' }';
const positive=[
  "const age=42;const r={:,age};return r.age;",
  "const age=42;const r={:,:age};return r.age;",
  "const age=42;const r={:,age:age};return r.age;",
  "const age=42;const r={:,age=age};return r.age;",
  "const age=42;const r={:,age,};return r.age;",
  "const r={:};return 42;",
  "const Record r={:};return 42;",
  "const Record<infer T> r={:};const Record<T> s={};return 42;",
  "const r={:,\"first-name\"=42};return r[\"first-name\"];",
  "const k=\"first-name\";const r={:,[k]=42};return r[\"first-name\"];",
  "const r={:,`first-name`=42};return r[\"first-name\"];",
  "const age=42;const r={inner:{:,age}};return r.inner.age;",
  "const age=42;const r={:,inner:{:,:age}};return r.inner.age;",
  "const r={:,x:[{a:40},{b:2}]};return r.x[0].a+r.x[1].b;",
  "const r={:,inner:{:},x:42};return r.x;",
  "const p={a:42};const r={:,p};return r.p.a;"
];
const negative=[
  [
    "const r={:,};return 0;",
    "E_RECORD_FIELD"
  ],
  [
    "const r={:,42};return 0;",
    null
  ],
  [
    "const r={:,,};return 0;",
    null
  ],
  [
    "const age=42;const r={:,age,:age};return 0;",
    "E_DUPLICATE_FIELD"
  ],
  [
    "const age=42;const r={:age,age};return 0;",
    null
  ],
  [
    "const age=42;const r=.{:,age};return 0;",
    null
  ],
  [
    "const r={:,missing};return 0;",
    "E_TYPE_INFER_AMBIGUOUS"
  ],
  [
    "const r={:,\"x\":42};return 0;",
    "E_RECORD_FIELD"
  ],
  [
    "const r={:,\"x\"=>42};return 0;",
    "E_RECORD_FIELD"
  ],
  [
    "const r={:,\"x\"=1,x:2};return 0;",
    "E_DUPLICATE_FIELD"
  ],
  [
    "const k=\"x\";const r={:,[k]=1,x:2};return 0;",
    "E_DUPLICATE_FIELD"
  ],
  [
    "const Record<infer T> a={:};const Record<T> b={x:42};return 0;",
    "E_TYPE_MISMATCH"
  ],
  [
    "const Tuple t={:};return 0;",
    null
  ],
  [
    "const r={:,inner:{:,}};return 0;",
    "E_RECORD_FIELD"
  ],
  [
    "const p={a:42};const r={inner:{:,p}};return 0;",
    "E_TYPE_INFER_AMBIGUOUS"
  ],
  [
    "const r={x:[1]};const q={:,r};return 0;",
    "E_RECORD_CAPTURE"
  ],
  [
    "const r={:,x:[1]};return r.x[1];",
    "E_ARRAY_BOUNDS"
  ],
  [
    "const r={:,x:42};return r; ",
    null
  ]
];
const prior=[
  "const age=42;const r=(:,age);return r.age;",
  "const age=42;const r={:age};return r.age;",
  "const r=.{x:42};return r.x;",
  "const Tuple t=(42);return t[0];",
  "const r={x:[{a:40},{b:2}]};return r.x[0].a+r.x[1].b;",
  "const p={a:42};const r={:p};return r.p.a;"
];
test('explicit brace-colon Record scalar guest and existing tree regressions',async()=>{
 for(const b of [...positive,...prior]){
  const js=compileIR(compileToIR(source(b)));
  const m=await import('data:text/javascript;base64,'+Buffer.from(js).toString('base64'));
  assert.equal(m.main(),42n,b);
 }
});
test('marker commits locally, preserves key domain and rejects unsupported capture/escape',()=>{
 for(const [b,d] of negative)assert.throws(()=>compileToIR(source(b)),e=>e.name==='CompileError'&&(!d||e.message.includes(d)),b);
});
