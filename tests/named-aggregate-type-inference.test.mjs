import test from 'node:test';
import assert from 'node:assert/strict';
import {compileToIR,compileIR} from '../src/compiler.mjs';
const run = async body => {
  const ir=compileToIR('pub fnc main(): int { '+body+' }');
  const js=compileIR(ir);
  const mod=await import('data:text/javascript;base64,'+Buffer.from(js).toString('base64'));
  return mod.main();
};
test('named literal scalar aggregates reuse types and compile integer projections',async()=>{
  assert.equal(await run(`
    const DynRecord<infer T1> r = ("a":true,"b":"xyz","c":5);
    const Tuple<infer T2> t = (true,"xyz",5);
    const struct<infer T3> s = {a:true,b:"xyz",c:5};
    const DynRecord<T1> r2 = ("c":10,"b":"abc","a":false);
    const Tuple<T2> t2 = (false,"abc",12);
    const struct<T3> s2 = {c:20,b:"abc",a:false};
    return r2.c + t2[2] + s2.c;
  `),42n);
});
test('bare annotation remains anonymous and does not create a type',async()=>{
  assert.equal(await run('const DynRecord r=("a":42); return r.a;'),42n);
  assert.throws(()=>compileToIR('pub fnc main(): int { const DynRecord r=("a":42); const DynRecord<T> s=("a":42); return 0; }'),/E_UNKNOWN_TYPE/);
});
test('reject bad named aggregate declarations before IR',()=>{
  for(const [body,error] of [
    ['const DynRecord<infer> r=("a":1);',/identifier/],
    ['const DynRecord<T> r=("a":1);',/E_UNKNOWN_TYPE/],
    ['const DynRecord<infer T> r=("a":1); const Tuple<infer T> t=(1,2);',/E_DUPLICATE_TYPE/],
    ['const DynRecord<infer T> r=("a":1,"a":2);',/E_DUPLICATE_FIELD/],
    ['const DynRecord<infer T> r=("a":1); const DynRecord<T> s=("a":true);',/E_TYPE_MISMATCH/],
    ['const DynRecord<infer T> r=("a":1); const DynRecord<T> s=("a":1,"b":2);',/E_TYPE_MISMATCH/],
    ['const DynRecord<infer T> r=("a":1,"b":2); const DynRecord<T> s=("a":1);',/E_TYPE_MISMATCH/],
    ['const Tuple<infer T> r=(1,true); const Tuple<T> s=(true,1);',/E_TYPE_MISMATCH/],
    ['const Tuple<infer T> r=(1,true); const Tuple<T> s=(1,);',/E_TYPE_MISMATCH/],
    ['const struct<infer T> r={a:1}; const DynRecord<T> s=("a":1);',/E_AGGREGATE_KIND/],
    ['const DynRecord<infer T> r=("a":unknown);',/E_TYPE_INFER_AMBIGUOUS/],
  ])assert.throws(()=>compileToIR('pub fnc main(): int { '+body+' return 0; }'),error);
  assert.throws(()=>compileToIR('fnc other(): int { const DynRecord<infer T> r=("a":1); return r.a; } pub fnc main(): int { const DynRecord<T> s=("a":42); return s.a; }'),/E_UNKNOWN_TYPE/);
  assert.throws(()=>compileToIR('pub fnc main(): int { const DynRecord<infer T> r=("a":1); return r.missing; }'),/E_NO_FIELD/);
});

test('lexically captured const Record and explicit Struct scalar projections execute',async()=>{
  for(const expression of ['{:name,:age}','(:name,:age)','{foo:5,:name,:age}','("foo":5,:name,:age)','struct{:name,:age}','(:age,)']){
    assert.equal(await run('const name="Alice"; const age=42; const z='+expression+'; return z.age;'),42n,expression);
  }
  assert.equal(await run('const age=37; const z={foo:5,:age}; return z.foo+z.age;'),42n);
  assert.equal(await run('const age=42; const DynRecord r=(:age); return r.age;'),42n);
  assert.equal(await run('const age=42; const z=("age":age); return z.age;'),42n);
});
test('capture resolves only initialized lexical scalar constants and preserves type boundaries',()=>{
  for(const body of [
    'const z=(:missing); return 0;',
    'const age=42; const z=(:age,age=5); return 0;',
    'const age=42; const z={age:5,:age}; return 0;',
    'const age=42; const z=(:age,5); return 0;',
    'const age=42; const z=(:age.value); return 0;',
    'const age=42; const z=struct{:age}; return z["age"];',
    'const age=42; const z={:age}; return z;',
    'const name="Alice"; const z={:name}; return z.name;',
    'const age=42; const age=5; return age;',
    'const z={:age}; const age=42; return 0;',
  ]) assert.throws(()=>compileToIR('pub fnc main():int{'+body+'}'),undefined,body);
  assert.throws(()=>compileToIR('pub fnc f(int age):int{const z=(:age);return z.age;}'));
  assert.throws(()=>compileToIR('fnc f():int{const age=42;return age;} pub fnc main():int{const z=(:age);return z.age;}'));
});

test('mixed colon and equals scalar Record fields preserve named shapes and execution',async()=>{
  for(const expression of ['{foo=40,bar:2}','("foo":40,"bar":2)','{foo=40,bar=2,}','("foo":40,"bar":2)']){
    assert.equal(await run('const r='+expression+'; return r.foo+r.bar;'),42n,expression);
  }
  assert.equal(await run('const Record<infer T> r={foo=40,bar:2}; const Record<T> s={bar:2,foo:40}; return s.foo+s.bar;'),42n);
});
test('mixed Record syntax retains duplicate, delimiter, and kind boundaries',()=>{
  for(const body of [
    'const r={foo=1,foo:2}; return 0;',
    'const r=("foo":1,"foo":2); return 0;',
    'const r={foo=1\nbar=2}; return 0;',
    'const r=("foo":1,2); return 0;',
    'const struct r={foo=1}; return 0;',
    'const r={foo:1;bar:2}; return 0;',
  ])assert.throws(()=>compileToIR('pub fnc main():int{'+body+'}'),undefined,body);
});

test('scalar Pair binding forms, mixed Record entries and newline separators execute',async()=>{
  for(const body of [
    'const x := 42; return x.value;',
    'const x = x := 42; return x.value;',
    'const r={foo := 40\nbar = 2,}; return r.foo+r.bar;',
    'const r={foo := 40\nbar := 2}; return r.foo+r.bar;',
    'const foo=7; const r={foo := 40,bar:2}; return r.foo+r.bar+foo-7;',
  ])assert.equal(await run(body),42n,body);
});
test('scalar Record with, spread, and inferred lexical aliases execute',async()=>{
  for(const body of [
    'const r={foo:40}; const v=r with {bar:true,foo:42}; return r.foo+v.foo-40;',
    'const r={foo:40}; const v={...r,bar:2}; return v.foo+v.bar;',
    'const r={foo:40}; const Record<T> v=infer {...r,bar:2}; const Record<T> w={bar:2,foo:40}; return w.foo+v.bar;',
    'const r={foo:40}; const Record<infer T> v={...r,bar:2}; const Record<T> w=r with {bar:2}; return w.foo+v.bar;',
    'const r={foo:40}; const s={foo:1}; const v={...r,...s,foo:42}; return v.foo;',
    'const r={foo:true}; const v=r with {foo:42}; return v.foo;',
  ])assert.equal(await run(body),42n,body);
});
test('bounded Pair/Record grammar rejects malformed, ambiguous and unsafe forms',()=>{
  for(const body of [
    'const r={foo := 1 bar := 2}; return 0;',
    'const r={foo = 1\nbar := 2}; return 0;',
    'const r={foo : 1\nbar := 2}; return 0;',
    'const r={foo := 1,foo:2}; return 0;',
    'const r={foo : = 1}; return 0;',
    'const r=(foo := 1,bar := 2); return 0;',
    'const r=(foo := 1); return 0;',
    'const r=(foo := 1\nbar = 2); return 0;',
    'const x := 1; const x = x := 2; return 0;',
    'const x := y := 1; return 0;',
    'const x := 42; return x;',
    'const x := 42; const r={...x}; return 0;',
    'const r={foo:1}; const s={foo:2}; const v={...r,...s}; return 0;',
    'const r={foo:1}; const v={foo:2,...r}; return 0;',
    'const r={foo:1}; const v=r with {foo:2,foo:=3}; return 0;',
    'const Record<T> v=infer {...v,foo:1}; return 0;',
    'const T=1; const Record<T> v=infer {foo:1}; return 0;',
    'const Record<T> v={foo:1}; return 0;',
    'const Record<infer T> v={foo:1}; const Record<T> w=infer {foo:true}; return 0;',
    'const struct r={foo:=1}; return 0;',
  ])assert.throws(()=>compileToIR('pub fnc main():int{'+body+'}'),undefined,body);
  assert.throws(()=>compileToIR('pub fnc main(int a):int{const Record r={x:a}; const v={...r}; return v.x;}'),/E_RECORD_SPREAD/);
});


test('contextual empty local products preserve exact kind and zero shape',async()=>{
  for(const body of [
    'const t=(); return 42;',
    'const Tuple t=(); const Record r=(); const Record s={}; return 42;',
    'const Record<infer R> r=(); const Record<R> s={}; return 42;',
    'const Tuple<infer T> t=(); const Tuple<T> u=(); return 42;',
    'const Record r=(); const s={...r,a:42}; return s.a;',
    'const Record r=(); const s=r with {a:42}; return s.a;'
  ])assert.equal(await run(body),42n,body);
});
test('empty product kind and exact shape cannot be silently changed',()=>{
  for(const [body,error] of [
    ['const Record<infer R> r=(); const Tuple<R> t=(); return 0;',/E_AGGREGATE_KIND/],
    ['const Tuple<infer T> t=(); const Record<T> r=(); return 0;',/E_AGGREGATE_KIND/],
    ['const Record<infer R> r={a:1}; const Record<R> s=(); return 0;',/E_TYPE_MISMATCH/],
    ['const Record<infer R> r=(); const Record<R> s={a:1}; return 0;',/E_TYPE_MISMATCH/],
    ['const Tuple<infer T> t=(1,2); const Tuple<T> u=(); return 0;',/E_TYPE_MISMATCH/],
    ['const t=(); const r={...t,a:42}; return r.a;',/E_RECORD_SPREAD/],
    ['const t=(); return t[0];',/E_NO_FIELD/],
    ['const Record r=(); return r.a;',/E_NO_FIELD/],
    ['const Record r=(); return r[0];',/E_RECORD_LABEL/],
    ['const t=(); return t.a;',/expected/],
    ['const r={}; return 0;',/E_LITERAL_KIND/],
    ['const struct s={}; return 0;',/E_LITERAL_KIND/],
    ['const t=(); const Record r=t; return 0;',/E_AGGREGATE_KIND/]
  ])assert.throws(()=>compileToIR('pub fnc main():int{'+body+'}'),error,body);
});

test('explicit Tuple context admits either singleton spelling',async()=>{
  assert.equal(await run('const Tuple t=(42,); return t[0];'),42n);
  assert.equal(await run('const Tuple t=(42); return t[0];'),42n);
  assert.equal(await run('const Tuple<infer T> t=(1); const Tuple<T> u=(42,); return u[0];'),42n);
  assert.throws(()=>compileToIR('pub fnc main():int{const Tuple<infer T> t=(1,2);const Tuple<T> u=(42);return 0;}'),/E_TYPE_MISMATCH/);
});

test('untyped grouped scalar remains scalar and is not implicitly wrapped',async()=>{
  assert.equal(await run('const x=(42); return x;'),42n);
  assert.equal(await run('const x=(-42); return 0-x;'),42n);
  assert.equal(await run('const x=42; const y=(x); return y;'),42n);
  assert.throws(()=>compileToIR('pub fnc main():int{const x=(42);return x[0];}'));
  assert.throws(()=>compileToIR('pub fnc main():int{const x=(42);const Tuple t=x;return 0;}'));
});

test('delimiter-local Record key domains and decoded projections execute',async()=>{
  for(const body of [
    'const Record r={"x":42}; return 0;', // explicitly rejected below, not a guest
  ]) assert.throws(()=>compileToIR('pub fnc main():int{'+body+'}'),/E_RECORD_LABEL/);
  for(const body of [
    'const Record r={x:42}; return r.x;',
    'const DynRecord r=("x":42); return r.x;',
    'const DynRecord r=("content-type":42); return r["content-type"];',
    'const DynRecord r=("first name":42); return r["first name"];',
    String.raw`const DynRecord r=("\u0078":42); return r.x;`,
    'const DynRecord r=("x":42); return r["x"];',
    'val person=("name"="Alice","age"=42); return person.age;',
    'val person=("first name"=42,"age":30); return person["first name"];',
    'const DynRecord r=("x"=42); return r.x;',
    'const Record<infer T> r={x:1}; const Record<T> s={x:42}; return s.x;'
  ]) assert.equal(await run(body),42n,body);
});
test('reject wrong key domains, mixed explicit keys and decoded duplicates',()=>{
  for(const body of [
    'const DynRecord r=(x:42); return 0;',
    'const Record r={x:1,"y":2}; return 0;',
    'const DynRecord r=("x":1,y:2); return 0;',
    'const DynRecord r=("x"=1,"x":2); return 0;',
    String.raw`const DynRecord r=("x":1,"\u0078":2); return 0;`,
    'const DynRecord r=("x":42); return r["missing"];',
    'const DynRecord r=(x=42); return 0;',
    'const DynRecord r=("x":=42); return 0;'
  ]) assert.throws(()=>compileToIR('pub fnc main():int{'+body+'}'),undefined,body);
});

test('DynRecord separators share shape but Record and DynRecord do not silently coerce',async()=>{
  for(const body of [
    'val person=("name"="Alice","age"=30); return person.age+12;',
    'const DynRecord<infer T> a=("x"=1,"y":true); const DynRecord<T> b=("y"=false,"x":42); return b.x;',
    'const DynRecord a=(); return 42;',
    'const Record a={x:("first name"=42)}; return a.x["first name"];',
    'const DynRecord a=("user profile"={age:42}); return a["user profile"].age;'
  ])assert.equal(await run(body),42n,body);
  for(const body of [
    'val person=(name="Alice",age=30); return 0;',
    'val person=("name"="Alice",age=30); return 0;',
    'val person=("age"=1,"age":2); return 0;',
    'const Record a=("x"=1); return 0;',
    'const DynRecord a={x:1}; return 0;',
    'const Record<infer T> a={x:1}; const DynRecord<T> b=("x"=42); return 0;',
    'const DynRecord<infer T> a=("x"=1); const Record<T> b={x:42}; return 0;',
    'const DynRecord a=("x":=1); return 0;'
  ])assert.throws(()=>compileToIR('pub fnc main():int{'+body+'}'),undefined,body);
});

test('Record capture preserves nested value and dot-brace kind',async()=>{
  for(const body of [
    'const v=.{x:5}; const Record r={:v}; return r.v.x;',
    'const v=.{x:5}; const Record r={v:v}; return r.v.x;',
    'const Record r={v:{x:5}}; return r.v.x;',
    'const v=.{x:5}; const Record r={v:{:v}}; return r.v.v.x;',
    'const v=.{x:5}; const Record r=.{:v}; return r.v.x;',
    'const v=.{x:5}; const DynRecord r=(:v); return r.v.x;',
    'const v=.{x:5}; const Record r={v:(:v)}; return r.v.v.x;',
    'const Record empty=.{}; const v=5; const Record r={:empty,:v}; return r.v;',
    'const v=.{x:5}; const Record r={:v}; const z={:r,:v}; return z.r.v.x;',
  ])assert.equal(await run(body),5n,body);
  for(const body of [
    'const v=.{x:5}; const Record r={v::v}; return 0;',
    'const v=.{x:5}; const Record r={:v,v:{x:5}}; return 0;',
    'const v=.{x:5}; const Record r={v:{:v,:v}}; return 0;',
    'const v=.{x:5}; const Record r={:missing}; return 0;',
    'const v=.{x:5}; const DynRecord r=(:v,"v":5); return 0;',
    'const v=.{x:5}; const Record r={:v}; return r.x;',
  ])assert.throws(()=>compileToIR('pub fnc main():int{'+body+'}'),undefined,body);
});
test('nested capture rejects retained runtime parameters and exponential expansion',()=>{
  assert.throws(()=>compileToIR('pub fnc main(int x):int { const Record r={x:x}; const s={:r}; return 0; }'),/capture cannot retain runtime parameter|parameter/);
  let body='const a0={x:1};';
  for(let i=1;i<20;i++)body+='const a'+i+'={left:a'+(i-1)+',right:a'+(i-1)+'};';
  assert.throws(()=>compileToIR('pub fnc main():int{'+body+'return 0;}'),/E_SOURCE_LIMIT/);
});
