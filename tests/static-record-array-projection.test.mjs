import test from 'node:test';
import assert from 'node:assert/strict';
import {compileToIR,compileIR} from '../src/compiler.mjs';
const source=body=>'pub fnc main(int n): int { '+body+' }';
const positive=[
  [
    "const Record r={x:[1,2,39]};return r.x[0]+r.x[1]+r.x[2];",
    "return 1+2+39;"
  ],
  [
    "const Record r={x:[[n,2],[3,4]]};return r.x[0][0]+r.x[0][1];",
    "return n+2;"
  ],
  [
    "const r={x:[20,22,]};return r.x[0]+r.x[1];",
    "return 20+22;"
  ],
  [
    "const Record<infer T> r={x:[1]};const Record<T> s={x:[n,2]};return s.x[0]+s.x[1];",
    "return n+2;"
  ],
  [
    "const Record<infer T> r={x:[[1]]};const Record<T> s={x:[[n,2]]};return s.x[0][0]+s.x[0][1];",
    "return n+2;"
  ],
  [
    "const Record r={x:[[[[[[[[[[[[[[[[[[[[[[[42]]]]]]]]]]]]]]]]]]]]]]]};return r.x[0][0][0][0][0][0][0][0][0][0][0][0][0][0][0][0][0][0][0][0][0][0][0];",
    "return 42;"
  ],
  [
    "const Record r={x:[-7,49]};return r.x[0]+r.x[1];",
    "return -7+49;"
  ]
];
const negative=[
  [
    "const Record r={x:[]};return 0;",
    "E_TYPE_INFER_AMBIGUOUS"
  ],
  [
    "const Record r={x:[1,true]};return 0;",
    "E_TYPE_MISMATCH"
  ],
  [
    "const Record r={x:[[1],[true]]};return 0;",
    "E_TYPE_MISMATCH"
  ],
  [
    "const Record r={x:[1,2]};return r.x[2];",
    "E_ARRAY_BOUNDS"
  ],
  [
    "const Record r={x:[1,2]};return r.x[999999999999999999999999];",
    "E_ARRAY_BOUNDS"
  ],
  [
    "const Record r={x:[1,2]};return r.x[-1];",
    "E_ARRAY_INDEX"
  ],
  [
    "const Record r={x:[1,2]};return r.x[n];",
    "E_ARRAY_INDEX"
  ],
  [
    "const Record r={x:[1,2]};return r.x;",
    null
  ],
  [
    "const Record r={x:[1,true]};return 42;",
    "E_TYPE_MISMATCH"
  ],
  [
    "const Record<infer T> r={x:[1]};const Record<T> s={x:[true]};return 0;",
    "E_TYPE_MISMATCH"
  ],
  [
    "const Record r={x:[1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,2]};return 0;",
    "E_SOURCE_LIMIT"
  ],
  [
    "const Record r={x:[[[[[[[[[[[[[[[[[[[[[[[[1]]]]]]]]]]]]]]]]]]]]]]]]};return 0;",
    "E_AGGREGATE_DEPTH"
  ],
  [
    "const Record r={x:[1]};const q={...r};return 0;",
    "E_RECORD_SPREAD"
  ],
  [
    "const Record r={x:[1]};const q={:r};return 0;",
    "E_RECORD_CAPTURE"
  ],
  [
    "const Record r={x:[1]};const q=r with {y:2};return 0;",
    "E_RECORD_SPREAD"
  ],
  [
    "const Record r={x:[1]};return r.x[0][0];",
    null
  ]
];
test('static Record arrays erase to scalar expressions and execute generated ESM',async()=>{
  for(const [body,direct] of positive){
    const emitted=compileIR(compileToIR(source(body)));
    const scalar=compileIR(compileToIR(source(direct)));
    if(body!==positive.at(-1)[0])assert.equal(emitted,scalar,body);
    const m=await import('data:text/javascript;base64,'+Buffer.from(emitted).toString('base64'));
    assert.equal(m.main(40n),42n,body);
  }
});
test('reject unsupported array shapes, indexes, escapes and resource overruns before IR',()=>{
  for(const [body,diagnostic] of negative)
    assert.throws(()=>compileToIR(source(body)),e=>e.name==='CompileError'&&(!diagnostic||e.message.includes(diagnostic)),body);
});

test('generated static projection refinement preserves emitted scalar code',async()=>{
  const corpus=[];
  for(let len=1;len<=8;len++)for(let idx=0;idx<len;idx++){
    const vals=Array.from({length:len},(_,j)=>j*37+len);
    corpus.push([JSON.stringify(vals),'['+idx+']',vals[idx]]);
  }
  for(let outer=1;outer<=5;outer++)for(let inner=1;inner<=5;inner++)
    for(let i=0;i<outer;i++)for(let j=0;j<inner;j++){
      const vals=Array.from({length:outer},(_,k)=>Array.from({length:inner},(_,l)=>k*101+l*7+inner));
      corpus.push([JSON.stringify(vals),'['+i+']['+j+']',vals[i][j]]);
    }
  assert.equal(corpus.length,261);
  for(const [literal,index,value] of corpus){
    const emitted=compileIR(compileToIR(source('const Record r={x:'+literal+'};return r.x'+index+';')));
    const direct=compileIR(compileToIR(source('return '+value+';')));
    assert.equal(emitted,direct,literal+index);
    const m=await import('data:text/javascript;base64,'+Buffer.from(emitted).toString('base64'));
    assert.equal(m.main(0n),BigInt(value),literal+index);
  }
});
test('all admitted array widths reject exclusive bounds and non-static indices',()=>{
  let checked=0;
  for(let len=1;len<=64;len++){
    const literal=JSON.stringify(Array(len).fill(1));
    for(const index of [String(len),String(len+1),'18446744073709551616','-1','n']){
      assert.throws(()=>compileToIR(source('const Record r={x:'+literal+'};return r.x['+index+'];')),
        e=>e.name==='CompileError'&&/E_ARRAY_BOUNDS|E_ARRAY_INDEX/.test(e.message));
      checked++;
    }
  }
  assert.equal(checked,320);
});
