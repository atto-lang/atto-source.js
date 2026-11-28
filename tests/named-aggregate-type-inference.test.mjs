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
    const Record<infer T1> r = (a=true,b="xyz",c=5);
    const Tuple<infer T2> t = (true,"xyz",5);
    const struct<infer T3> s = {a:true,b:"xyz",c:5};
    const Record<T1> r2 = (c=10,b="abc",a=false);
    const Tuple<T2> t2 = (false,"abc",12);
    const struct<T3> s2 = {c:20,b:"abc",a:false};
    return r2.c + t2[2] + s2.c;
  `),42n);
});
test('bare annotation remains anonymous and does not create a type',async()=>{
  assert.equal(await run('const Record r=(a=42); return r.a;'),42n);
  assert.throws(()=>compileToIR('pub fnc main(): int { const Record r=(a=42); const Record<T> s=(a=42); return 0; }'),/E_UNKNOWN_TYPE/);
});
test('reject bad named aggregate declarations before IR',()=>{
  for(const [body,error] of [
    ['const Record<infer> r=(a=1);',/identifier/],
    ['const Record<T> r=(a=1);',/E_UNKNOWN_TYPE/],
    ['const Record<infer T> r=(a=1); const Tuple<infer T> t=(1,2);',/E_DUPLICATE_TYPE/],
    ['const Record<infer T> r=(a=1,a=2);',/E_DUPLICATE_FIELD/],
    ['const Record<infer T> r=(a=1); const Record<T> s=(a=true);',/E_TYPE_MISMATCH/],
    ['const Record<infer T> r=(a=1); const Record<T> s=(a=1,b=2);',/E_TYPE_MISMATCH/],
    ['const Record<infer T> r=(a=1,b=2); const Record<T> s=(a=1);',/E_TYPE_MISMATCH/],
    ['const Tuple<infer T> r=(1,true); const Tuple<T> s=(true,1);',/E_TYPE_MISMATCH/],
    ['const Tuple<infer T> r=(1,true); const Tuple<T> s=(1,);',/E_TYPE_MISMATCH/],
    ['const Tuple<infer T> r=(1,true); const Tuple<T> s=(1);',/E_TYPE_MISMATCH/],
    ['const struct<infer T> r={a:1}; const Record<T> s=(a=1);',/E_AGGREGATE_KIND/],
    ['const Record<infer T> r=(a=unknown);',/E_TYPE_INFER_AMBIGUOUS/],
  ])assert.throws(()=>compileToIR('pub fnc main(): int { '+body+' return 0; }'),error);
  assert.throws(()=>compileToIR('fnc other(): int { const Record<infer T> r=(a=1); return r.a; } pub fnc main(): int { const Record<T> s=(a=42); return s.a; }'),/E_UNKNOWN_TYPE/);
  assert.throws(()=>compileToIR('pub fnc main(): int { const Record<infer T> r=(a=1); return r.missing; }'),/E_NO_FIELD/);
});

test('lexically captured const Record and explicit Struct scalar projections execute',async()=>{
  for(const expression of ['{:name,:age}','(:name,:age)','{foo:5,:name,:age}','(foo:5,:name,:age)','struct{:name,:age}','(:age,)']){
    assert.equal(await run('const name="Alice"; const age=42; const z='+expression+'; return z.age;'),42n,expression);
  }
  assert.equal(await run('const age=37; const z={foo:5,:age}; return z.foo+z.age;'),42n);
  assert.equal(await run('const age=42; const Record r=(:age); return r.age;'),42n);
  assert.equal(await run('const age=42; const z=(age:age); return z.age;'),42n);
});
test('capture resolves initialized lexical constants and preserves type boundaries',()=>{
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
  for(const expression of ['{foo=40,bar:2}','{foo=40,bar=2,}','(foo:40,bar:2)']){
    assert.equal(await run('const r='+expression+'; return r.foo+r.bar;'),42n,expression);
  }
  assert.equal(await run('const Record<infer T> r={foo=40,bar:2}; const Record<T> s=(bar:2,foo=40); return s.foo+s.bar;'),42n);
});
test('mixed Record syntax retains duplicate, delimiter, and kind boundaries',()=>{
  for(const body of [
    'const r={foo=1,foo:2}; return 0;',
    'const r=(foo:1,foo=2); return 0;',
    'const r={foo=1\nbar=2}; return 0;',
    'const r=(foo:1,2); return 0;',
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
    'const Record r=(foo := 40,bar = 2); return r.foo+r.bar;',
    'const Record r=(foo : 40,bar := 2); return r.foo+r.bar;',
    'const foo=7; const r={foo := 40,bar:2}; return r.foo+r.bar+foo-7;',
  ])assert.equal(await run(body),42n,body);
});
test('scalar Record with, spread, and inferred lexical aliases execute',async()=>{
  for(const body of [
    'const r={foo:40}; const v=r with {bar:true,foo:42}; return r.foo+v.foo-40;',
    'const r={foo:40}; const v={...r,bar:2}; return v.foo+v.bar;',
    'const r={foo:40}; const Record<T> v=infer {...r,bar:2}; const Record<T> w=(bar:2,foo:40); return w.foo+v.bar;',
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
    'const r=(foo := 1,); return 0;',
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
  assert.throws(()=>compileToIR('pub fnc main(int a):int{const Record r=(x=a); const v={...r}; return v.x;}'),/E_RECORD_SPREAD/);
});


test('stored Pair<int> three spellings, literal keys and typed aliases lower identically',async()=>{
  const spellings=['const x := 42;','const x = x := 42;','const x = Pair.of("x", 42);',
    'const x = "x" := 42;','const x = Pair.of<int>("x", 42);'];
  const generated=[];
  for(const declaration of spellings){
    const body=declaration+' const Pair<int> p=x; return p.value;';
    assert.equal(await run(body),42n);
    generated.push(compileIR(compileToIR('pub fnc main(): int { '+body+' }')));
  }
  assert.equal(new Set(generated).size,1,'same nominal scalar lowering for all spellings');
  assert.equal(await run('const y=7; const x=y:=42; return x.value+y-7;'),42n);
});
test('Pair aliases cannot confer scalar, Record or mutation authority',()=>{
  for(const body of [
    'const x=42; const Pair<int> p=x; return 0;',
    'const x={value:42}; const Pair<int> p=x; return 0;',
    'const x:=true; const Pair<int> p=x; return 0;',
    'const x:=missing; return 0;',
    'const x=x:=x; return 0;',
    'const x:=42; const Pair<int> p=x; return p;',
    'const x:=42; const Pair<int> p=x; p.value=3; return p.value;',
    'const x=Pair.of(7,42); return x.value;',
    'const x=Pair.of("x",42); const x:=3; return x.value;',
    'const Pair=42; const x=Pair.of("x",42); return x.value;',
  ])assert.throws(()=>compileToIR('pub fnc main():int{'+body+'}'),undefined,body);
});

test('revised declaration-local product grammar preserves supported scalar values',async()=>{
  for(const body of [
    'const r=(five:40,six:2); return r.five+r.six;',
    'const Record r=(five:=40,six:=2); return r.five+r.six;',
    'const Record r=(five=40,six:2); return r.five+r.six;',
    'const r={"five":40,"six":2}; return r.five+r.six;',
    'const r={five:=40,six=2}; return r.five+r.six;',
    'const p=(a:=42); return p.value;',
    'const p=("a":=42); return p.value;',
    'const t=(|40,2|); return t[0]+t[1];',
    'const t=(|42|); return t[0];',
    'const empty=(); const Record r=(); const Record s={}; return 42;',
  ])assert.equal(await run(body),42n,body);
});
test('revised syntax rejects invalid shapes and separately fences unsupported recursive products',()=>{
  for(const [body,error] of [
    ['const t=(1,2); return 0;',/E_TUPLE_CONTEXT/],
    ['const r=(a:1,b:=2); return 0;',/E_LITERAL_KIND/],
    ['const r={"a":1,a:=2}; return 0;',/E_DUPLICATE_FIELD/],
    ['const r={"a-b":1}; return 0;',/E_RECORD_LABEL/],
    ['const r=(a:=1,b:=2); return 0;',/E_PAIR_TUPLE_UNSUPPORTED/],
    ['const r=(a:=1,); return 0;',/E_PAIR_TUPLE_UNSUPPORTED/],
  ])assert.throws(()=>compileToIR('pub fnc main():int{'+body+'}'),error,body);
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
    ['const t=(||); return t[0];',/E_NO_FIELD/],
    ['const Record r=(); return r.a;',/E_NO_FIELD/],
    ['const Record r=(); return r[0];',/expected/],
    ['const t=(||); return t.a;',/expected/],
    ['const struct s={}; return 0;',/E_EMPTY_AGGREGATE/],
    ['const t=(); const Record r=t; return 0;',/expected/]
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

 test('v3 local literals distinguish Unit, empty Tuple and empty Record',async()=>{
  for(const body of [
    'const u=(); const v=(.); const t=(||); const r={||}; const s=r with {x:42}; return s.x;',
    'const t=(|42|); return t[0];',
    'const t=(|40,2|); return t[0]+t[1];',
    'const foo=7; const r=(foo=42); return r.foo+foo-7;',
    'const r=("foo"=42); return r.foo;',
    'const r=(foo:40,bar=2); return r.foo+r.bar;',
    'const Tuple t=[40,2]; return t[0]+t[1];',
    'const Tuple t=|40,2|; return t[0]+t[1];',
    'const Tuple t=([40,2]); return t[0]+t[1];',
    'const Tuple t=(|40,2|); return t[0]+t[1];',
    'const Tuple t=||; const Tuple s=[]; return 42;',
    'const Record<infer T> r={a:(.),b:42}; const Record<T> s={a:(),b:42}; return s.b;',
  ])assert.equal(await run(body),42n,body);
 });
 test('v3 typed shape boundaries reject instead of reinterpreting explicit Unit',()=>{
  for(const body of [
    'const t=(1,2); return 0;',
    'const t=(1,); return 0;',
    'const u=(); const () as t=u; return 0;',
    'const u=(.); const () as t=u; return 0;',
    'const Record r=(.); return 0;',
    'const Tuple t=(.); return 0;',
    'const r=(foo=1,"foo"=2); return 0;',
    'const r=("foo-bar"=1); return 0;',
    'const r=(foo=1,2); return 0;',
    'const t=(|1,,2|); return 0;',
    'const t=(|1,2); return 0;',
  ])assert.throws(()=>compileToIR('pub fnc main():int{'+body+'}'),undefined,body);
 });

test('explicit brace-bar Record preserves structural type, lexical labels and empty shape',async()=>{
  const forms=['{|foo:42|}','{|foo=42|}','{|"foo"=42|}','{|foo:42,|}'];
  const generated=[];
  for(const literal of forms){
    const body='const foo=7; const r='+literal+'; return r.foo+foo-7;';
    assert.equal(await run(body),42n,body);
    generated.push(compileIR(compileToIR('pub fnc main(): int { '+body+' }')));
  }
  assert.equal(new Set(generated).size,1);
  for(const body of [
    'const Record r={|\n\n|}; const s=r with {x:42}; return s.x;',
    'const r={||}; const s={|...r,x=42|}; return s.x;',
    'const Record<infer T> r={|foo=5|}; const Record<T> s=(foo=42); return s.foo;',
    'const Record<infer T> r={||}; const Record<T> s={}; const v=s with {x:42}; return v.x;',
    'const r={|signal=(.),x=42|}; return r.x;',
    'const Tuple<infer T> t=(|(.),42|); const Tuple<T> s=[(),42]; return s[1];',
    'const foo=42; const r={|:foo|}; return r.foo;',
    'const r={|foo=40|}; const s={|...r,bar:2|}; return s.foo+s.bar;',
  ])assert.equal(await run(body),42n,body);
});
test('explicit Record delimiters cannot silently become Map, Tuple, Struct or mixed products',()=>{
  for(const [body,error] of [
    ['const r={|foo=5,"foo"=6|};return 0;',/E_DUPLICATE_FIELD/],
    ['const r={|"foo":5|};return 0;',/E_LITERAL_KIND/],
    ['const r={|"foo"=>5|};return 0;',undefined],
    ['const r={|foo=5,6|};return 0;',undefined],
    ['const r={|foo=5|);return 0;',undefined],
    ['const r={|foo=5};return 0;',undefined],
    ['const r={|foo=5||};return 0;',undefined],
    ['const Tuple t={||};return 0;',/E_TUPLE_CONTEXT/],
    ['const struct s={|foo=5|};return 0;',undefined],
    ['const Map m={||};return 0;',undefined],
    ['const Record<infer T> r={|foo=5|};const Record<T> s={||};return 0;',/E_TYPE_MISMATCH/],
    ['const Record<infer T> r={||};const Tuple<T> t=(||);return 0;',/E_AGGREGATE_KIND/],
    ['const r={||};return r.foo;',/E_NO_FIELD/],
  ])assert.throws(()=>compileToIR('pub fnc main():int{'+body+'}'),error,body);
});

test('nested explicit Record and Tuple values preserve type and project checked scalar leaves',async()=>{
 for(const body of [
  'const r={|signal=(.),coordinates=(|20,22|),metadata={|active=true,count=42|},empty={||}|};return r.coordinates[0]+r.coordinates[1]+r.metadata.count-42;',
  'const t=(|{|a=20|},(|22|),{},(||)|);return t[0].a+t[1][0];',
  'const Record<infer T> r={|n={|a=1,b=true|},t=(|5,"hi"|)|};const Record<T> s={|t=(|42,"bye"|),n={|b=false,a=2|}|};return s.t[0];',
  'const r={|inner={|x=42|}|};const s={|...r,extra=5|};return s.inner.x;',
  'const r={|nested=(|{|x=(|42|)|}|)|};return r.nested[0].x[0];',
  'const r={|a=(||),b={||},c=(),d=(.),x=42|};return r.x;',
 ])assert.equal(await run(body),42n,body);
});
test('nested product shape, kind, access, depth and constexpr restrictions fail closed',()=>{
 const deep='(|'.repeat(26)+'1'+'|)'.repeat(26);
 for(const [body,error] of [
  ['const Record<infer T> r={|n={|x=1|}|};const Record<T> s={|n={|x=true|}|};return 0;',/E_TYPE_MISMATCH/],
  ['const Record<infer T> r={|n={||}|};const Record<T> s={|n=(||)|};return 0;',/E_TYPE_MISMATCH/],
  ['const Record<infer T> r={|n=(|1,true|)|};const Record<T> s={|n=(|true,1|)|};return 0;',/E_TYPE_MISMATCH/],
  ['const r={|n={|x=1,x=2|}|};return 0;',/E_DUPLICATE_FIELD/],
  ['const r={|n=(|42|)|};return r.n[1];',/E_NO_FIELD/],
  ['const r={|n={|x=42|}|};return r.n.y;',/E_NO_FIELD/],
  ['const r={|n=(|42|)|};return r.n.x;',undefined],
  ['const r={|n={|x=42|}|};return r.n[0];',undefined],
  ['const r={|n=(|42|)|};return r.n;',undefined],
  ['const r={|n=(|42|)|};const {|n|} as root=r;return 0;',/E_DESTRUCTURE_FIELD/],
  ['const a={|x=1|};const r={|n={|...a|}|};return 0;',/E_RECORD_SPREAD/],
  ['const r='+deep+';return 0;',/E_AGGREGATE_DEPTH/],
 ])assert.throws(()=>compileToIR('pub fnc main():int{'+body+'}'),error,body);
 assert.throws(()=>compileToIR('pub fnc main(int x):int{const Record r={|n={|x=x|}|};return r.n.x;}'),/E_TYPE_INFER_AMBIGUOUS/);
});

test('dot-prefix explicit products match preferred bar literals',async()=>{
 for(const body of [
 'const t=.(20,22);return t[0]+t[1];',
 'const t=.(42);return t[0];',
 'const t=.();const r=.{};const u=(.);return 42;',
 'const r=.{foo=40,bar:2};return r.foo+r.bar;',
 'const r=.{"foo"=42};return r.foo;',
 'const Record r=.{foo=42};return r.foo;',
 'const Tuple t=.(42);return t[0];',
 'const r={|signal=(.),coordinates=.(20,22),metadata=.{count=5},empty=.{}|};return r.coordinates[0]+r.coordinates[1];',
 'const Record<infer T> r=.{t=.(5),x=.{"foo"=1}};const Record<T> s={|t=(|42|),x={|foo=2|}|};return s.t[0];',
 ])assert.equal(await run(body),42n,body);
 const prefix=compileIR(compileToIR('pub fnc main():int{const t=.(42);return t[0];}'));
 const bars=compileIR(compileToIR('pub fnc main():int{const t=(|42|);return t[0];}'));
 assert.equal(prefix,bars);
});
test('dot prefix adjacency, kind, key and postfix boundaries',()=>{
 for(const [body,error] of [
 ['const r=. {"foo"=42};return 0;',undefined],
 ['const t=. (42);return 0;',undefined],
 ['const t=.\n(42);return 0;',undefined],
 ['const r=. /*gap*/ {};return 0;',undefined],
 ['const Tuple t=.{};return 0;',/E_AGGREGATE_KIND/],
 ['const Record r=.();return 0;',/E_AGGREGATE_KIND/],
 ['const r=.{"foo":5};return 0;',/E_LITERAL_KIND/],
 ['const r=.{foo=5,"foo"=6};return 0;',/E_DUPLICATE_FIELD/],
 ['const r=.{foo=5};return r.(5);',undefined],
 ['const r=.{foo=5);return 0;',undefined],
 ['const t=.(1,,2);return 0;',undefined],
 ['const r=.{foo=5};const t=.(r.foo);return 0;',undefined],
 ])assert.throws(()=>compileToIR('pub fnc main():int{'+body+'}'),error,body);
});

test('dot Record aliases preserve checked spread and update',async()=>{
 for(const body of [
  'const a=.{x=40};const b=.{...a,y=2};return b.x+b.y;',
  'const a=.{x=40};const b=a with .{y=2};return b.x+b.y;',
  'const a=.{};const b=.{...a,x=42};return b.x;',
 ])assert.equal(await run(body),42n,body);
 for(const body of [
  'const t=.(1);const r=.{...t};return 0;',
  'const a=.{x=1};const b=.{x=2,...a};return 0;',
 ])assert.throws(()=>compileToIR('pub fnc main():int{'+body+'}'),/E_RECORD_SPREAD/,body);
});

test('empty braces default to Map; contextual and explicit Record stay distinct',async()=>{
 for(const body of [
  'const m={};return 42+m.size();',
  'const Map m={};return 42+m.size();',
  'const Map<String,Any> m={};return 42+m.size();',
  'const Map[int,bool] m={};return 42+m.size();',
  'const Record r=();const s=r with {x:42};return s.x;',
  'const Record r={};const s=r with {x:42};return s.x;',
  'const r={||};const s=r with {x:42};return s.x;',
  'const r=.{};const s=r with {x:42};return s.x;',
  'const r={|m={},r=.{},x=42|};return r.x+r.m.size();',
  'const Record<infer T> r={|m={}|};const Record<T> s=.{m={}};return 42+s.m.size();',
 ])assert.equal(await run(body),42n,body);
 for(const [body,error] of [
  ['const m={};const r={|...m|};return 0;',/E_RECORD_SPREAD/],
  ['const m={};const {} as root=m;return 0;',/E_DESTRUCTURE_KIND/],
  ['const r={||};return r.size();',/E_NO_FIELD/],
  ['const r={|m={}|};return r.m.x;',/E_MAP_SUBTYPE_METHOD/],
  ['const Record<infer T> r={|m={}|};const Record<T> s={|m=.{}|};return 0;',/E_TYPE_MISMATCH/],
  ['const Record<infer T> r={|m=.{}|};const Record<T> s={|m=.()|};return 0;',/E_TYPE_MISMATCH/],
  ['const Record r=.();return 0;',/E_AGGREGATE_KIND/],
  ['const Tuple t=.{};return 0;',/E_AGGREGATE_KIND/],
  ['const Map m={||};return 0;',undefined],
  ['const Map m=(.);return 0;',undefined],
  ['const Map[Missing,bool] m={};return 0;',/E_EMPTY_MAP_TYPE/],
 ])assert.throws(()=>compileToIR('pub fnc main():int{'+body+'}'),error,body);
});
test('explicit tuple element Unit shorthand preserves arity and shape',async()=>{
 for(const body of [
  'const t=.(.);const .(u) as root=t;return 42;',
  'const t=(| . |);const (|u|) as root=t;return 42;',
  'const t=.(., .);const .(a,b) as root=t;return 42;',
  'const t=.(20,.,22);return t[0]+t[2];',
  'const t=(|20, ., 22|);return t[0]+t[2];',
  'const Tuple<infer T> t=.(.);const Tuple<T> u=.((.));return 42;',
  'const Tuple<infer T> t=(| . |);const Tuple<T> u=(| (.) |);return 42;',
  'const r=.{t=.(.,42)};return r.t[1];',
 ])assert.equal(await run(body),42n,body);
 for(const [body,error] of [
  ['const Tuple<infer T> t=.();const Tuple<T> u=.(.);return 0;',/E_TYPE_MISMATCH/],
  ['const Tuple<infer T> t=.(1);const Tuple<T> u=.(.);return 0;',/E_TYPE_MISMATCH/],
  ['const t=.(.);const .() as root=t;return 0;',/E_DESTRUCTURE_ARITY/],
  ['const t=.();const .(u) as root=t;return 0;',/E_DESTRUCTURE_ARITY/],
  ['const t=.(.,, .);return 0;',undefined],
  ['const t=.(.foo);return 0;',undefined],
  ['const r=.{x=.};return 0;',undefined],
  ['const u=.;return 0;',undefined],
  ['const Tuple t=(.);return 0;',undefined],
  ['const Record r=(.);return 0;',undefined],
 ])assert.throws(()=>compileToIR('pub fnc main():int{'+body+'}'),error,body);
});

test('six-field empty aggregate example retains distinct types and equivalent aliases',async()=>{
 const example=`{|
    a = {},      // Empty Map
    b = .{},     // Empty Record
    c = {||},    // Empty Record
    d = .(),     // Empty Tuple
    e = .(.),    // Tuple[Unit]
    f = (||)     // Empty Tuple
 |}`;
 assert.equal(await run('const r='+example+';return 42+r.a.size();'),42n);
 assert.equal(await run('const Record<infer T> r='+example+';const Record<T> s={|a={},b={||},c=.{},d=(||),e=(| (.) |),f=.()|};return 42+s.a.size();'),42n);
 for(const body of [
  'const r='+example.replace('e = .(.),','e = .(.)')+';return 42;',
  'const Record<infer T> r='+example+';const Record<T> s={|a=.{},b={||},c=.{},d=(||),e=(| (.) |),f=.()|};return 42;',
  'const Record<infer T> r='+example+';const Record<T> s={|a={},b={||},c=.{},d=(||),e=.(),f=.()|};return 42;',
 ])assert.throws(()=>compileToIR('pub fnc main():int{'+body+'}'));
});
test('resolved structural aliases propagate empty-member expectations without guessing',async()=>{
 for(const body of [
  'const Record<infer R> a={|m={},r=.{} ,t=.(),u=(.),x=1|};const Record<R> b={|m={},r=(),t=(),u=(),x=42|};return b.x+b.m.size();',
  'const Record<infer R> a=.{nested=.{r=.{},t=.(),x=5}};const Record<R> b=.{nested=.{r={},t=[],x=42}};return b.nested.x;',
  'const Tuple<infer T> a=.(.{},.(),(.),1);const Tuple<T> b=.((),[],(),42);return b[3];',
  'const Unit u=(.);const Unit v=();const Unit w=u;const t=.(u,v,w,42);return t[3];',
 ])assert.equal(await run(body),42n,body);
 for(const [body,error] of [
  ['const Record<infer R> a=.{r=.{} };const Record<R> b=.{r=.()};return 0;',/E_TYPE_MISMATCH/],
  ['const Record<infer R> a=.{t=.()};const Record<R> b=.{t=(.)};return 0;',/E_TYPE_MISMATCH/],
  ['const Record<infer R> a=.{m={}};const Record<R> b=.{m=()};return 0;',/E_TYPE_MISMATCH/],
  ['const Record<infer R> a=.{r=.{x=1}};const Record<R> b=.{r={}};return 0;',/E_TYPE_MISMATCH/],
  ['const Record<infer R> a=.{r=.{} };const Record b=.{r={}};const Record<R> c=.{r=.()};return 0;',/E_TYPE_MISMATCH/],
  ['const Unit u=5;return 0;',/E_TYPE_MISMATCH/],
  ['const Unit u=.();return 0;',undefined],
  ['const Unit u=.{};return 0;',undefined],
  ['const Unit u=(.);return u;',/only int reads/],
 ])assert.throws(()=>compileToIR('pub fnc main():int{'+body+'}'),error,body);
});

test('nested ordinary parenthesized and brace Records preserve static names, values and projection',async()=>{
 for(const body of [
  'const r=(outer={inner:(value=42)});return r.outer.inner.value;',
  'const r={outer:(inner={value:42})};return r.outer.inner.value;',
  'const r=(outer=(inner=(value=42)));return r.outer.inner.value;',
  'const r={outer:{inner:{value:42}}};return r.outer.inner.value;',
 ] )assert.equal(await run(body),42n,body);
 for(const body of [
  'const r=(outer={inner:(value=1,value=2)});return 0;',
  'const r={outer:(inner={value:1,value:2})};return 0;',
  'const r={outer:("key"=1,key=2)};return 0;',
  'const r=(outer={"key":42});return 0;',
  'const r=(outer=(key:=42));return 0;',
  'const r=(outer=(1,2));return 0;',
  'const r=(outer={inner:1));return 0;',
  'const r={outer:(inner=1}};return 0;',
  'const r={outer:{key:1,"other":2}};return 0;',
 ])assert.throws(()=>compileToIR('pub fnc main():int{'+body+'}'),undefined,body);
});

// Independent, finite reference classifier. This table is intentionally
// independent of parser internals and does not use emitted metadata as an
// oracle. Check generated programs against the expected typing judgment.
const emptyKinds=['Unit','Map','Record','Tuple0','Tuple1'];
const canonicalEmpty={Unit:'(.)',Map:'{}',Record:'.{}',Tuple0:'.()',Tuple1:'.(.)'};
const emptySpellings=['()','(.)','{}','.{ }','{||}','.()','(||)','. (.)','.(.)','(| . |)','[]'];
function referenceEmpty(source,expected){
 switch(source){
  case '()':return expected==='Record'||expected==='Tuple0'?expected:'Unit';
  case '{}':return expected==='Record'?'Record':'Map';
  case '[]':return expected==='Tuple0'?'Tuple0':'Array';
  case '(.)':return 'Unit';
  case '.{ }':case '{||}':return 'Record';
  case '.()':case '(||)':return 'Tuple0';
  case '.(.)':case '(| . |)':return 'Tuple1';
  default:return 'Invalid';
 }
}
const recordStyles=[
 (name,value)=>'('+name+'='+value+')',
 (name,value)=>'{'+name+':'+value+'}',
 (name,value)=>'{|'+name+'='+value+'|}',
 (name,value)=>'.{'+name+'='+value+'}',
];
function wrapRecord(style,name,value){
 const s=recordStyles[style](name,value);
 // Insert a scalar witness within the same outer record, not into the leaf.
 const close=style===2?'|}':style===0?')':'}';
 const sep=style===1?':':'=';
 return s.slice(0,-close.length)+', witness'+sep+'42'+close;
}
test('bounded differential model: every three-level Record delimiter combination executes',async()=>{
 for(let a=0;a<4;a++)for(let b=0;b<4;b++)for(let c=0;c<4;c++){
  const literal=recordStyles[a]('a',recordStyles[b]('b',recordStyles[c]('leaf','42')));
  assert.equal(await run('const r='+literal+';return r.a.b.leaf;'),42n,literal);
 }
});
test('bounded differential model: 880 resolved empty-leaf typing judgments',async()=>{
 for(let outer=0;outer<4;outer++)for(let inner=0;inner<4;inner++){
  for(const expected of emptyKinds)for(const spelling of emptySpellings){
   const model=referenceEmpty(spelling,expected);
   const first=wrapRecord(outer,'child',recordStyles[inner]('leaf',canonicalEmpty[expected]));
   const second=wrapRecord(inner,'child',recordStyles[outer]('leaf',spelling));
   const body='const Record<infer R> a='+first+';const Record<R> b='+second+';return b.witness;';
   if(model===expected)assert.equal(await run(body),42n,body);
   else assert.throws(()=>compileToIR('pub fnc main():int{'+body+'}'),
    emptyKinds.includes(model)?/E_TYPE_MISMATCH/:/E_TYPE_INFER_AMBIGUOUS/,body);
  }
 }
});
test('bounded differential model: anonymous leaves do not inherit a speculative type',async()=>{
 // The inferred exemplar is built BEFORE any expected alias is used.
 // Reuse with the model's canonical type and a definitely wrong explicit
 // type: never use unmarked {} as the negative substitution for Record.
 for(let outer=0;outer<4;outer++)for(let inner=0;inner<4;inner++){
  for(const spelling of emptySpellings){
   const model=referenceEmpty(spelling,null);
   const first=wrapRecord(outer,'child',recordStyles[inner]('leaf',spelling));
   const prefix='const Record<infer R> a='+first+';';
   if(model==='Invalid'||model==='Array'){
    assert.throws(()=>compileToIR('pub fnc main():int{'+prefix+'return 42;}'),/E_TYPE_INFER_AMBIGUOUS/,prefix);
    continue;
   }
   const good=wrapRecord(inner,'child',recordStyles[outer]('leaf',canonicalEmpty[model]));
   const wrong=wrapRecord(inner,'child',recordStyles[outer]('leaf',model==='Record'?'.()':'.{}'));
   assert.equal(await run(prefix+'const Record<R> b='+good+';return b.witness;'),42n,prefix);
   assert.throws(()=>compileToIR('pub fnc main():int{'+prefix+'const Record<R> b='+wrong+';return 0;}'),/E_TYPE_MISMATCH/,prefix);
  }
 }
});

const tupleStyles=[
 value=>'(|'+value+'|)',
 value=>'.('+value+')',
];
test('alternating Record/Tuple four-layer products: all 128 delimiter combinations',async()=>{
 for(const r1 of recordStyles)for(const r2 of recordStyles)
 for(const t1 of tupleStyles)for(const t2 of tupleStyles){
  const rtrt=r1('a',t1(r2('b',t2('42'))));
  const trtr=t1(r1('a',t2(r2('b','42'))));
  assert.equal(await run('const r='+rtrt+';return r.a[0].b[0];'),42n,rtrt);
  assert.equal(await run('const r='+trtr+';return r[0].a[0].b;'),42n,trtr);
 }
});
test('recursive mixed products distinguish slots, shape, and projection kind',async()=>{
 for(const body of [
  'const r=(|{a:.(.,{b:42})}|);return r[0].a[1].b;',
  'const r=.{a=.(.{b=(|20,22|)},(.))};return r.a[0].b[0]+r.a[0].b[1];',
  'const Tuple<infer T> t=.(.{a=.(.{b=1})});const Tuple<T> u=(| (a=(|{b:42}|)) |);return u[0].a[0].b;',
  'const Record<infer R> r=.{a=.(.{b=.{}},.())};const Record<R> s=(a=(|{b:()},[]|));return 42;',
 ])assert.equal(await run(body),42n,body);
 for(const [body,error] of [
  ['const r=.(.{a=.(.{b=42})});return r[0].a[1].b;',/E_NO_FIELD/],
  ['const r=.(.{a=.(.{b=42})});return r[0].a[0].missing;',/E_NO_FIELD/],
  ['const r=.(.{a=.(.{b=42})});return r[0].a.b;',/expected/],
  ['const r=.(.{a=.(.{b=42})});return r[0].a[0][0];',/expected/],
  ['const Tuple<infer T> t=.(.{a=.(.{b=1})});const Tuple<T> u=.(.{a=.(.{b=true})});return 0;',/E_TYPE_MISMATCH/],
  ['const Tuple<infer T> t=.(.{a=.(.{b=1})});const Tuple<T> u=.(.{a=.(.{c=1})});return 0;',/E_TYPE_MISMATCH/],
  ['const Tuple<infer T> t=.(.{a=.(.{b=1})});const Tuple<T> u=.(.{a=.(.,.{b=1})});return 0;',/E_TYPE_MISMATCH/],
  ['const Tuple<infer T> t=.(.{a=.(.{b=1})});const Tuple<T> u=.(.{a=.{b=1}});return 0;',/E_TYPE_MISMATCH/],
 ])assert.throws(()=>compileToIR('pub fnc main():int{'+body+'}'),error,body);
});
test('closed constexpr arrays preserve recursively nested products and homogeneous element types',async()=>{
 for(const [body,want] of [
  ['const a=[.(.(.{x=42})),.(.(.{x=7}))];return a[0][0][0].x;',42n],
  ['const r=.{a=[.(.(.{x=42}))]};return r.a[0][0][0].x;',42n],
  ['const t=.( [.{x=42}] );return t[0][0].x;',42n],
  ['const a=[(x=20),{|x=22|}];return a[0].x+a[1].x;',42n],
  ['const a=[.(20,.),(|22,.|)];return a[0][0]+a[1][0];',42n],
  ['const Record<infer R> r=.{a=[.{x=1}]};const Record<R> s=.{a=[.{x=20},(x=22)]};return s.a[0].x+s.a[1].x;',42n],
  ['const Record<infer R> r=.{a=[.()]};const Record<R> s=.{a=[(),[]]};return 42;',42n],
  ['const Record<infer R> r=.{a=[.{x=1}]};const Record<R> s=.{a=[]};return 42;',42n],
 ])assert.equal(await run(body),want,body);
 for(const [body,diagnostic] of [
  ['const a=[.(42),.{x=42}];return 0;',/E_ARRAY_ELEMENT_TYPE/],
  ['const a=[.(),()];return 0;',/E_ARRAY_ELEMENT_TYPE/],
  ['const a=[.{},{}];return 0;',/E_ARRAY_ELEMENT_TYPE/],
  ['const a=[.(42),.(true)];return 0;',/E_ARRAY_ELEMENT_TYPE/],
  ['const a=[.(42)];return a[1][0];',/E_NO_FIELD/],
  ['const a=[.(42)];return a[0].x;',/expected/],
  ['const a=[];return 0;',/E_TYPE_INFER_AMBIGUOUS/],
  ['const a=[.(42)];return a;',undefined],
  ['const a=[.(42)];const r={|...a|};return 0;',/E_RECORD_SPREAD/],
 ])assert.throws(()=>compileToIR('pub fnc main():int{'+body+'}'),diagnostic,body);
});
test('closed Pair values compose with recursive products without key lookup or implicit unwrapping',async()=>{
 for(const body of [
  'const t=(|x:=20,x:=22|);return t[0].value+t[1].value;',
  'const t=.("x":=20,"x":=22);return t[0].value+t[1].value;',
  'const v := .{coordinates=.(20,22)};return v.value.coordinates[0]+v.value.coordinates[1];',
  'const t=.(metadata:=.{coordinates=.(20,22)},empty:=.{});return t[0].value.coordinates[0]+t[0].value.coordinates[1];',
  'const a=[.(.{x=20},"status":=true),.(.{x=22},"status":=false)];return a[0][0].x+a[1][0].x;',
  'const a=[x:=20,y:=22];return a[0].value+a[1].value;',
  'const r=.{p=Pair.of("k",.{x=42})};return r.p.value.x;',
  'const v=Pair.of("v",.(20,22));return v.value[0]+v.value[1];',
  'const Tuple<infer T> t=.(x:=1);const Tuple<T> u=.(y:=42);return u[0].value;',
  'const Record<infer R> a=.{p=x:=.{}};const Record<R> b=.{p=y:=()};return 42;',
 ])assert.equal(await run(body),42n,body);
 for(const [body,diagnostic] of [
  ['const t=.(x:=y:=42);return 0;',/E_PAIR_CHAIN/],
  ['const v=x:=y:=42;return 0;',/E_PAIR_CHAIN/],
  ['const t=.(x:=42);return t[0];',undefined],
  ['const t=.(x:=42);return t[0].key;',undefined],
  ['const t=.(x:=42);return t[0][0];',/expected/],
  ['const t=.(x:=42);const .(p) as root=t;return 0;',/E_DESTRUCTURE_FIELD/],
  ['const a=[x:=42,y:=true];return 0;',/E_ARRAY_ELEMENT_TYPE/],
  ['const Tuple<infer T> t=.(x:=1);const Tuple<T> u=.(1);return 0;',/E_TYPE_MISMATCH/],
  ['const v=Pair.of<int>("v",.{});return 0;',/E_PAIR_TYPE/],
  ['const r={|x=1,x=2|};return 0;',/E_DUPLICATE_FIELD/],
 ])assert.throws(()=>compileToIR('pub fnc main():int{'+body+'}'),diagnostic,body);
});
test('same-name Pair declaration and formatter canonical spelling have identical typed scalar witnesses',async()=>{
 const forms=[
  'const v := 5;',
  'const v = v := 5;',
  'const v = "v" := 5;',
  'const v = Pair.of("v", 5);',
 ];
 const tail='const Pair<int> p = v;return p.value;';
 const baseline=compileToIR('pub fnc main():int{'+forms[0]+tail+'}');
 for(const declaration of forms){
  assert.equal(await run(declaration+tail),5n,declaration);
  assert.equal(JSON.stringify(compileToIR('pub fnc main():int{'+declaration+tail+'}')),
    JSON.stringify(baseline),declaration);
 }
 assert.equal(await run('const k=9;const v=k:=5;return v.value+k-9;'),5n);
 for(const body of [
  'const v = v := v;return 0;',
  'const v = "v" := v;return 0;',
  'const v = Pair.of("v", v);return 0;',
  'const v := v;return 0;',
  'const v = v := 5;return v;',
  'const v = "v" := 5;const Record r=v;return 0;',
  'const v = "v" := 5;const v:=7;return 0;',
  'const v = v := 5;v.value=7;return v.value;',
 ])assert.throws(()=>compileToIR('pub fnc main():int{'+body+'}'),undefined,body);
});

test('bounded scalar Map cardinality admits both Entry arrows and legacy colon',async()=>{
  for(const entries of [
    '"a" -> 10, "b" => 20',
    '"a" => 10, "b" -> 20,',
    '"a": 10, "b" -> 20',
    '"a" -> 10, "b" => 20, "c": 30,',
  ]){
    const count=entries.includes('"c"')?3:2;
    assert.equal(await run('const Map<String,int> m={'+entries+'};return m.size();'),BigInt(count));
  }
});
test('mixed Entry delimiters retain static duplicate and kind checks',()=>{
  for(const [source,diagnostic] of [
    ['const Map<String,int> m={"a" -> 1, "a" => 2};',/duplicate key/],
    ['const Map<String,int> m={"a" => 1, "a": 2};',/duplicate key/],
    ['const Map<String,int> m={"a" -> 1 => 2};',undefined],
    ['const Map<String,int> m={"a" => true};',/E_MAP_SUBTYPE_VALUE/],
    ['const Map<String,int> m={a -> 1};',/E_MAP_SUBTYPE_KEY/],
    ['const Map<String,int> m={|"a" => 1|};',/E_MAP_SUBTYPE_KEY/],
    ['const Record r={|"a" -> 1|};',undefined],
    ['const v=(|int x|).=>3;',undefined],
  ]) assert.throws(()=>compileToIR('pub fnc main(): int { '+source+' return 0; }'),diagnostic,source);
});

test('closed Record fields preserve lexical value and nested brace capture',async()=>{
  for(const expr of ['{v:v}','{v:{x:42}}','{:v}','.{:v}']){
    assert.equal(await run('const v=.{x:42};const Record r='+expr+';return r.v.x;'),42n,expr);
  }
  assert.equal(await run('const v=.{x:42};const Record r={v:{:v}};return r.v.v.x;'),42n);
  assert.equal(await run('const v=.{x:42};const r={:v};const s={:r,:v};return s.r.v.x+s.v.x-42;'),42n);
  assert.equal(await run('const v=.{x:42};const Record<infer Shape> r={v:v};const Record<Shape> s={v:{x:42}};return s.v.x;'),42n);
});
test('closed Record capture rejects missing names, collisions and bare capture RHS',()=>{
  for(const body of [
    'const v=.{x:42};const Record r={v: :v};',
    'const v=.{x:42};const Record r={:v,v:v};',
    'const v=.{x:42};const Record r={v:v,:v};',
    'const Record r={:v};const v=.{x:42};',
    'const Record r={v:{:missing}};',
    'const Map<String,int> m={:missing};',
    'const v={};const Record r={:v};',
  ]) assert.throws(()=>compileToIR('pub fnc main():int{'+body+'return 0;}'),undefined,body);
  assert.throws(()=>compileToIR('fnc helper(int x):int{const Record v={x:x};const Record r={:v};return r.v.x;} pub fnc main():int{return helper(42);}'),/E_RECORD_CAPTURE/);
});

test('lexical capture agrees across Record delimiters, including recursive parenthesized capture',async()=>{
  const forms=['{:v}','(:v)','.{:v}','{|:v|}','{v:v}','(v=v)','.{v:v}','{|v=v|}'];
  for(const outer of forms){
    assert.equal(await run('const v=.{x:42};const r='+outer+';return r.v.x;'),42n,outer);
    for(const inner of forms){
      assert.equal(await run('const v=.{x:42};const Record<infer R> a='+outer+';const Record<R> b='+inner+';return b.v.x;'),42n,outer+' '+inner);
    }
  }
  for(const inner of forms){
    assert.equal(await run('const v=.{x:42};const r=.{nested='+inner+'};return r.nested.v.x;'),42n,inner);
  }
  assert.equal(await run('const v=.{x:42};const r=(:v);const s=(:r,:v);return s.r.v.x+s.v.x-42;'),42n);
  assert.equal(await run('const age=42; const z=(:age); const w=(:z); return w.z.age;'),42n);
});
test('capture requires one lexical identifier and never creates a value expression or implicit spread',()=>{
  for(const body of [
    'const v=42;const r={:"v"};',
    'const v=42;const r=(:"v");',
    'const v=42;const r=.{:"v"};',
    'const v=42;const r={|:"v"|};',
    'const v=42;const r={v: :v};',
    'const v=.{x:42};const r=(:v,v:v);',
    'const v=.{x:42};const r=(:v,:v);',
    'const v=.{x:42};const r={:v.x};',
    'const r=(:missing);',
    'const r=.{v=(:missing)};',
    'const v=42;const r=.( :v );',
    'const v=42;const r={:v, "v"=42};',
  ])assert.throws(()=>compileToIR('pub fnc main():int{'+body+'return 0;}'),undefined,body);
});

test('static Record key delimiter profiles preserve exact keys and guest projections',async()=>{
  for(const body of [
    "const Record r=(:, 'foo'=42);return r.foo;",
    'const Record r=(:, "foo"=42);return r.foo;',
    'const Record r=(:, `foo`=42);return r.foo;',
    'const Record r=.{`foo`=42};return r.foo;',
    "const Record r=.{`a \"quoted\" 'name'`=42};return r[\"a \\\"quoted\\\" 'name'\"];",
    'const r={|"foo-bar"=42|};return r["foo-bar"];',
    'const r=.{`a\\`b`=42};return r["a`b"];',
    'const r=.{`\\${x}`=42};return r["${x}"];',
    'const r=.{`é`=40,`e\\u0301`=2};return r["é"]+r["e\\u0301"];',
    'const r=.{`Foo`=40,`foo`=2};return r.Foo+r.foo;',
    'const r=.{``=42};return r[""];',
    'const r=.{`outer`=.{`foo bar`=42}};return r.outer["foo bar"];',
  ])assert.equal(await run(body),42n,body);
  for(const [body,diagnostic] of [
    ['const r=(:, "foo-bar"=1);',/E_RECORD_LABEL/],
    ['const r=.{`${x}`=1};',/E_RECORD_LABEL/],
    ['const r=.{`foo`=1,"foo"=2};',/E_DUPLICATE_FIELD/],
    ['const r=.{`\\u0066oo`=1,foo=2};',/E_DUPLICATE_FIELD/],
    ['const r=.{`foo`:1};',/E_LITERAL_KIND/],
    ['const r=.{`foo`=>1};',/E_LITERAL_KIND/],
    ['const r=.{`foo`:=1};',/E_LITERAL_KIND/],
  ])assert.throws(()=>compileToIR('pub fnc main():int{'+body+'return 0;}'),diagnostic,body);
});
