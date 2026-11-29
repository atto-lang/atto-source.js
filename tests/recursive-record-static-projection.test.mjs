import test from 'node:test';
import assert from 'node:assert/strict';
import {compileToIR,compileIR} from '../src/compiler.mjs';
const source=body=>'pub fnc main(int n): int { '+body+' }';
const run=async body=>{
  const ir=compileToIR(source(body));
  const js=compileIR(ir);
  const mod=await import('data:text/javascript;base64,'+Buffer.from(js).toString('base64'));
  return mod.main(40n);
};
test('nested immutable Record array projections compile and execute generated scalar JS',async()=>{
  for(const body of [
    'const Record r={x:[1,2,39]};return r.x[0]+r.x[1]+r.x[2];',
    'const Record r={x:[{a:1},{b:2},{c:39}]};return r.x[0].a+r.x[1].b+r.x[2].c;',
    'const Record r=("x":[{a:n},("b":2),{c:3}]);return r["x"][0].a+r.x[1]["b"];',
    'const Record r={x:{y:[n,2]}};return r.x.y[0]+r.x.y[1];',
    'const Record<infer T> r={x:[{a:1},{b:2}]};const Record<T> s=("x":[("b":n),{a:2}]);return s.x[0].b+s.x[1].a;'
  ])assert.equal(await run(body),42n,body);
});
test('recursive projections fail before artifact for missing fields, bounds, unproven indexes and shape mismatch',()=>{
  for(const [body,diagnostic] of [
    ['const Record r={x:[{a:1},{b:2}]};return r.x[1].a;',/E_NO_FIELD/],
    ['const Record r={x:[1,2,3]};return r.x[3];',/E_ARRAY_BOUNDS/],
    ['const Record r={x:[1,2,3]};return r.x[n];',/static index/],
    ['const Record r={x:[1,true]};return 0;',/E_TYPE_MISMATCH/],
    ['const Record r={x:[]};return 0;',/E_TYPE_INFER_AMBIGUOUS/],
    ['const Record r={x:[("a":1,b:2)]};return 0;',/E_RECORD_LABEL/],
    ['const Record r={x:[{a:1,a:2}]};return 0;',/E_DUPLICATE_FIELD/],
    ['const Record<infer T> r={x:[1]};const Record<T> s={x:[true]};return 0;',/E_TYPE_MISMATCH/],
    ['const Record r={x:[n]};const v={...r};return 0;',/E_RECORD_SPREAD/],
    ['const Record r={x:[1,2,3]};return r.x;',/static|expected/],
    ['const Record r={x:'+ '['.repeat(40)+'1'+']'.repeat(40)+'};return 0;',/nesting limit/]
  ])assert.throws(()=>compileToIR(source(body)),diagnostic,body);
});

test('deep admitted Record array shapes do not amplify descriptor encoding',async()=>{
  const open='['.repeat(23),close=']'.repeat(23);
  assert.equal(await run('const Record r={x:'+open+'42'+close+'};return r.x'+'[0]'.repeat(23)+';'),42n);
});

test('captured and inline Records share structural shape without permitting runtime capture',async()=>{
  assert.equal(await run('const a={k:40};const Record<infer T> r={x:a};const Record<T> s={x:{k:2}};return r.x.k+s.x.k;'),42n);
  assert.throws(()=>compileToIR(source('const Record r={x:[n]};const s={a:r};return 0;')), /E_RECORD_CAPTURE/);
});
test('bounded nested static projections refine independent index-and-key selection',async()=>{
  let comparisons=0;
  for(let width=1;width<=8;width++) {
    const entries=Array.from({length:width},(_,i)=>'{a:'+i+',b:n}');
    for(let i=0;i<width;i++)for(const key of ['a','b']){
      const ir=compileToIR(source('const Record r={x:['+entries.join(',')+']};return r.x['+i+'].'+key+';'));
      const code=compileIR(ir);
      const mod=await import('data:text/javascript;base64,'+Buffer.from(code).toString('base64'));
      assert.equal(mod.main(40n),key==='a'?BigInt(i):40n);
      comparisons++;
    }
  }
  assert.equal(comparisons,72);
});

// Shared #350 subset: check artifact equality against direct scalar source.
test('static Record array erasure produces the direct scalar artifact',async()=>{
  for(const [body,direct] of [
    ['const Record r={x:[1,2,39]};return r.x[0]+r.x[1]+r.x[2];','return 1+2+39;'],
    ['const Record r={x:[[n,2],[3,4]]};return r.x[0][0]+r.x[0][1];','return n+2;'],
    ['const r={x:[20,22,]};return r.x[0]+r.x[1];','return 20+22;'],
    ['const Record<infer T> r={x:[1]};const Record<T> s={x:[n,2]};return s.x[0]+s.x[1];','return n+2;'],
    ['const Record<infer T> r={x:[[1]]};const Record<T> s={x:[[n,2]]};return s.x[0][0]+s.x[0][1];','return n+2;']
  ]) {
    assert.equal(compileIR(compileToIR(source(body))),compileIR(compileToIR(source(direct))),body);
    assert.equal(await run(body),42n,body);
  }
});

test('all 64 admitted array slots erase to exact scalar code without narrowing aliases',async()=>{
 const literal=Array.from({length:64},(_,i)=>String(i+1)).join(',');
 for(let i=0;i<64;i++){
  const body='const Record r={x:['+literal+']};return r.x['+i+'];';
  const code=compileIR(compileToIR(source(body)));
  assert.equal(code,compileIR(compileToIR(source('return '+(i+1)+';'))),body);
  const mod=await import('data:text/javascript;base64,'+Buffer.from(code).toString('base64'));
  assert.equal(mod.main(40n),BigInt(i+1),body);
 }
});
test('static array bounds are checked before host index conversion',()=>{
 const literal=Array.from({length:64},(_,i)=>String(i+1)).join(',');
 for(const index of ['64','65','9007199254740992','9007199254740993','9223372036854775807','18446744073709551616']){
  const body='const Record r={x:['+literal+']};return r.x['+index+'];';
  assert.throws(()=>compileToIR(source(body)),/E_ARRAY_BOUNDS/,body);
 }
 assert.throws(()=>compileToIR(source('const Record r={x:['+literal+',65]};return r.x[0];')),/Record array element limit/);
});
