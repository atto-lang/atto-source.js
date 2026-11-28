import test from 'node:test';
import assert from 'node:assert/strict';
import {compileToIR,compileIR} from '../src/compiler.mjs';

const source = body => 'pub fnc main():int{'+body+'}';
const prefix = 'const name="Alice";const age=30;';
const forms = [
  '(name:"Alice",age:30)', '(:,name:"Alice",age:30)',
  '(name="Alice",age=30)', '(:,name="Alice",age=30)',
  '(:,name,age)', '(:, :name,:age)', '(:,name:name,age=age)',
];
test('normalized Record marker is erased in typed IR and emitted guest',async()=>{
  const baseline=compileToIR(source(prefix+'const r='+forms[0]+';return r.age+12;'));
  for(const expr of forms){
    const ir=compileToIR(source(prefix+'const r='+expr+';return r.age+12;'));
    assert.deepEqual(ir,baseline,expr);
    const js=compileIR(ir);
    assert.equal(js,compileIR(baseline),expr);
    const mod=await import('data:text/javascript;base64,'+Buffer.from(js).toString('base64'));
    assert.equal(mod.main(),42n,expr);
  }
});
test('marked records compose with inferred shapes and nested records',async()=>{
  for(const body of [
    'const Record<infer R> a=(name:"Alice",age:30);const Record<R> b=(:,name="Alice",age=42);return b.age;',
    'const r=(:,inner:(:,x:42));return r.inner.x;',
    'const v=.{x:42};const r=(:,v);return r.v.x;',
    'const Record<infer R> a=(:);const Record<R> b={};const r=b with {x:42};return r.x;',
    'const r=(:,x:42,);return r.x;',
    'const x=42;const r=(:x);return r.x;',
  ]){
    const js=compileIR(compileToIR(source(body)));
    const mod=await import('data:text/javascript;base64,'+Buffer.from(js).toString('base64'));
    assert.equal(mod.main(),42n,body);
  }
});
test('marked Record rejects duplicates, unnamed expressions and wrong key domains',()=>{
  for(const body of [
    'const r=(:,);',
    'const r=(:,42);',
    'const x=1;const r=(:,x,x:2);',
    'const x=1;const r=(:,x,:x);',
    'const r=(:,x:1,x=2);',
    'const r=(:,missing);',
    'const r=(:, "first name"=1);',
    'const r=(:,x:1,2);',
    'const r=(:,x: :x);',
    'const Tuple r=(:,x:1);',
    'const r=(x:1,2);',
  ]) assert.throws(()=>compileToIR(source(body+'return 0;')),undefined,body);
});


// Closed constexpr Record subset: compare observable projections, not a general
// runtime Record ABI. Both explicit nesting and whole-value capture must retain
// the extra layer rather than flatten the source Record.
test('Record capture preserves complete nested values across delimiters',async()=>{
  const prefix='const v=.{x:42};';
  for(const [expr,projection] of [
    ['(:,v)','r.v.x'],['(:, :v)','r.v.x'],['(:v)','r.v.x'],
    ['{:v}','r.v.x'],['.{:v}','r.v.x'],['{|:v|}','r.v.x'],
    ['{v:(:v)}','r.v.v.x'],['{v:{:v}}','r.v.v.x'],
    ['{v:v}','r.v.x'],['{v:{x:42}}','r.v.x'],
  ]){
    const js=compileIR(compileToIR(source(prefix+'const r='+expr+';return '+projection+';')));
    const mod=await import('data:text/javascript;base64,'+Buffer.from(js).toString('base64'));
    assert.equal(mod.main(),42n,expr);
  }
});

test('Record capture rejects malformed operands and duplicate static labels with diagnostics',()=>{
  for(const [body,diagnostic] of [
    ['const v=42;const r={v: :v};','E_TYPE_INFER_AMBIGUOUS'],
    ['const v=42;const r=(:,v,:v);','E_DUPLICATE_FIELD'],
    ['const r=(:,missing);','E_TYPE_INFER_AMBIGUOUS'],
    ['const r=(:,);','E_LITERAL_KIND'],
    ['const r=(:, "first name"=42);','E_RECORD_LABEL'],
  ]){
    assert.throws(()=>compileToIR(source(body+'return 0;')),
      e=>e.name==='CompileError'&&e.message.startsWith('error: '+diagnostic+':'),body);
  }
});


test('whole constexpr Pair capture preserves outer field and nominal payload shape',async()=>{
  for(const expr of ['{:p}','(:p)','(:,p)','(:, :p)','.{:p}','{|:p|}','{p:p}','{p:other:=42}']){
    const js=compileIR(compileToIR(source('const p=other:=42;const r='+expr+';return r.p.value;')));
    const mod=await import('data:text/javascript;base64,'+Buffer.from(js).toString('base64'));
    assert.equal(mod.main(),42n,expr);
  }
  for(const body of [
    'const p=other:=42;const a={:p};const r={:a};return r.a.p.value;',
    'const p=other:=42;const Record<infer R> a={:p};const Record<R> b=(:,p);return b.p.value;',
    'const v=.{x:42};const r=(:,v);return r.v.x;',
  ]){
    const js=compileIR(compileToIR(source(body)));
    const mod=await import('data:text/javascript;base64,'+Buffer.from(js).toString('base64'));
    assert.equal(mod.main(),42n,body);
  }
  for(const [body,diagnostic] of [
    ['const p=other:=42;const r=(:,p);return r.other.value;','E_NO_FIELD: other'],
    ['const p=other:=42;const r=(:,p);return r.p;','expected ., found ;'],
    ['const p=other:=42;const Record<infer R> a={:p};const Record<R> b={p:42};return 0;','E_TYPE_MISMATCH: R'],
  ]) assert.throws(()=>compileToIR(source(body)),e=>e.name==='CompileError'&&e.message.startsWith('error: '+diagnostic),body);
});
