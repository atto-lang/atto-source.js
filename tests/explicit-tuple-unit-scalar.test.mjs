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

test('all bounded Unit/int shapes retain arity and ordered slot identity',async()=>{
 const shapes=[];
 for(let n=0;n<=4;n++)for(let mask=0;mask<2**n;mask++)
  shapes.push(Array.from({length:n},(_,i)=>mask&(1<<i)?'.':'42'));
 let good=0,bad=0,projected=0;
 const run=async body=>{
  const js=compileIR(compileToIR(source(body)));
  const m=await import('data:text/javascript;base64,'+Buffer.from(js).toString('base64'));
  return m.main(40n);
 };
 for(const a of shapes)for(const b of shapes){
  const body='const Tuple<infer T> a=.('+a.join(',')+');const Tuple<T> b=(|'+b.join(',')+'|);return 42;';
  if(a.join(',')===b.join(',')){assert.equal(await run(body),42n);good++;}
  else{assert.throws(()=>compileToIR(source(body)),e=>e.name==='CompileError'&&e.message.includes('E_TYPE_MISMATCH'));bad++;}
 }
 for(const shape of shapes)for(let i=0;i<shape.length;i++){
  const body='const t=.('+shape.join(',')+');return t['+i+'];';
  if(shape[i]==='42')assert.equal(await run(body),42n);
  else assert.throws(()=>compileToIR(source(body)),e=>e.name==='CompileError');
  projected++;
 }
 assert.equal(good,31);assert.equal(bad,930);assert.equal(projected,98);
});
