import test from 'node:test';
import assert from 'node:assert/strict';
import {compileToIR,compileIR} from '../src/compiler.mjs';
const source=b=>'pub fnc main(int n):int { '+b+' }';
const positive=[
  "const r={||};return 42;",
  "const r={|x:42|};return r.x;",
  "const r={|x=42|};return r.x;",
  "const r={|\"first-name\"=42|};return r[\"first-name\"];",
  "const k=\"first-name\";const r={|[k]=42|};return r[\"first-name\"];",
  "const r={|x=42,|};return r.x;",
  "const r={|x=.{a:42}|};return r.x.a;",
  "const r={|x={|a:42|}|};return r.x.a;",
  "const r={|x=.(20,22)|};return r.x[0]+r.x[1];",
  "const r={|x=(|.,42|)|};return r.x[1];",
  "const r={|u=(.),empty=.(),one=.(.),record=.{},x=42|};return r.x;",
  "const Record r={|x=.(n,2)|};return r.x[0]+r.x[1];",
  "const Record<infer T> a={|x=.(),u=(.)|};const Record<T> b=.{x:(||),u:(.)};return 42;",
  "const Record<infer T> a={|x=.(.,1)|};const Record<T> b={|x=(|(.),42|)|};return b.x[1];",
  "const Record<infer T> a={|x=.{},t=.()|};const Record<T> b={|x={||},t=(||)|};return 42;",
  "const r={|x:[.(1,2),(|40,2|)]|};return r.x[1][0]+r.x[1][1];"
];
const negative=[
  "const r={|x=42};return 0;",
  "const r={x=42|};return 0;",
  "const r={|,|};return 0;",
  "const r={|: ,x=42|};return 0;",
  "const x=42;const r={|x|};return 0;",
  "const r={|\"x\":42|};return 0;",
  "const r={|\"x\"=>42|};return 0;",
  "const r={|x=1,\"x\"=2|};return 0;",
  "const k=\"x\";const r={|x=1,[k]=2|};return 0;",
  "const r={|x:=42|};return 0;",
  "const r={|x=.(.)|};return r.x[0];",
  "const r={|x=.()|};return r.x[0];",
  "const r={|x=.(42)|};return r.x[1];",
  "const r={|x=.(42)|};return r.x[n];",
  "const r={|x=.(42)|};return r.x;",
  "const r={|u=(.)|};return r.u;",
  "const Record<infer T> a={|x=.()|};const Record<T> b={|x=.(.)|};return 0;",
  "const Record<infer T> a={|x=.()|};const Record<T> b={|x=.{ }|};return 0;",
  "const Record<infer T> a={|x=(.)|};const Record<T> b={|x=.(.)|};return 0;",
  "const Record<infer T> a={|x=.(.,1)|};const Record<T> b={|x=.(1,.)|};return 0;",
  "const r={|x=. (42)|};return 0;",
  "const r={|x={}|};return 0;",
  "const Tuple t={||};return 0;",
  "const r={|x=.()|};const q={...r};return 0;"
];
const prior=[
  "const age=42;const r={:,age};return r.age;",
  "const t=.(.,42);return t[1];",
  "const t=(|42|);return t[0];",
  "const r={x:[{a:40},{b:2}]};return r.x[0].a+r.x[1].b;",
  "const r=.{x:42};return r.x;",
  "const p={a:42};const r={:p};return r.p.a;"
];
test('explicit nested products compile and execute scalar ESM',async()=>{
 for(const b of [...positive,...prior]){
  const js=compileIR(compileToIR(source(b)));
  const m=await import('data:text/javascript;base64,'+Buffer.from(js).toString('base64'));
  assert.equal(m.main(40n),42n,b);
 }
});
test('explicit product type and projection boundaries fail closed',()=>{
 for(const b of negative)assert.throws(()=>compileToIR(source(b)),e=>e.name==='CompileError',b);
});

test('nested static type identity preserves field order independence and zero-width kinds',async()=>{
 const kinds=[["(.)","(.)"],[".()","(||)"],[".(.)","(| (.) |)"],[".{}","{||}"],[".(42)","(|42|)"],["42","42"],["true","true"]];
 let good=0,bad=0;
 for(let i=0;i<kinds.length;i++)for(let j=0;j<kinds.length;j++)
  for(let k=0;k<kinds.length;k++)for(let l=0;l<kinds.length;l++){
   const body='const Record<infer T> a={|x='+kinds[i][0]+',y='+kinds[j][0]+'|};const Record<T> b=.{y:'+kinds[l][1]+',x:'+kinds[k][1]+'};return 42;';
   if(i===k&&j===l){
    const js=compileIR(compileToIR(source(body)));
    const m=await import('data:text/javascript;base64,'+Buffer.from(js).toString('base64'));
    assert.equal(m.main(40n),42n);good++;
   }else{
    assert.throws(()=>compileToIR(source(body)),e=>e.name==='CompileError'&&e.message.includes('E_TYPE_MISMATCH'));bad++;
   }
  }
 assert.equal(good,49);assert.equal(bad,2352);
});
