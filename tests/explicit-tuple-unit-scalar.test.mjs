import test from 'node:test';
import assert from 'node:assert/strict';
import {compileToIR,compileIR} from '../src/compiler.mjs';
const source=b=>'pub fnc main(int n):int { '+b+' }';
const positive=[
  "const t=.();return 42;",
  "const t=(||);return 42;",
  "const t=.(42);return t[0];",
  "const t=(|42|);return t[0];",
  "const t=.(20,22);return t[0]+t[1];",
  "const t=(|20,22|);return t[0]+t[1];",
  "const t=.(.,42);return t[1];",
  "const t=(|(.),42|);return t[1];",
  "const t=.(.);return 42;",
  "const t=.((.));return 42;",
  "const t=(| . |);return 42;",
  "const t=(| (.) |);return 42;",
  "const u=(.);return 42;",
  "const Tuple t=.(n,2);return t[0]+t[1];",
  "const Tuple t=(|n,2|);return t[0]+t[1];",
  "const Tuple<infer T> a=.();const Tuple<T> b=(||);return 42;",
  "const Tuple<infer T> a=.(.);const Tuple<T> b=(| (.) |);return 42;",
  "const Tuple<infer T> a=.(.,1);const Tuple<T> b=(|.,42|);return b[1];",
  "const Tuple<infer T> a=(|.,1|);const Tuple<T> b=.(.,42);return b[1];",
  "const t=(|42,|);return t[0];"
];
const negative=[
  "const t=. (42);return 0;",
  "const t=. /*gap*/ (42);return 0;",
  "const t=.\n(42);return 0;",
  "const t=(|42);return 0;",
  "const t=(42|);return 0;",
  "const t=(|,|);return 0;",
  "const t=.(,);return 0;",
  "const t=.(.);return t[0];",
  "const u=(.);return u;",
  "const Tuple t=(.);return 0;",
  "const Record r=.();return 0;",
  "const Record r=(||);return 0;",
  "const Tuple<infer T> a=.();const Tuple<T> b=.(.);return 0;",
  "const Tuple<infer T> a=.(.);const Tuple<T> b=.();return 0;",
  "const Tuple<infer T> a=.(.);const Tuple<T> b=.(0);return 0;",
  "const Tuple<infer T> a=.(0);const Tuple<T> b=(|.|);return 0;",
  "const Tuple<infer T> a=.(.,.);const Tuple<T> b=.(.);return 0;",
  "const t=.(.,42);return t[2];",
  "const t=(||);return t[0];",
  "const t=.(foo:42);return 0;",
  "const r={x:.};return 0;",
  "const t=.(...);return 0;",
  "const t=(|42||);return 0;"
];
const prior=[
  "const t=(20,22);return t[0]+t[1];",
  "const t=(42);return t;",
  "const Tuple t=(42);return t[0];",
  "const age=42;const r={:,age};return r.age;",
  "const r={x:[{a:40},{b:2}]};return r.x[0].a+r.x[1].b;",
  "const r=.{x:42};return r.x;"
];
test('explicit tuple markers and logical zero-width slots execute scalar ESM',async()=>{
 for(const b of [...positive,...prior]){
  const js=compileIR(compileToIR(source(b)));
  const m=await import('data:text/javascript;base64,'+Buffer.from(js).toString('base64'));
  assert.equal(m.main(40n),42n,b);
 }
});
test('explicit kind, arity, adjacency and scalar-only boundaries reject before emission',()=>{
 for(const b of negative)assert.throws(()=>compileToIR(source(b)),e=>e.name==='CompileError',b);
});
