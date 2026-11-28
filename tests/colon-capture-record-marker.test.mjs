import test from 'node:test';
import assert from 'node:assert/strict';
import {CompileError,compileToIR,compileIR} from '../src/compiler.mjs';
const src=body=>'pub fnc main(): int { '+body+' }';
async function run(body){
  const js=compileIR(compileToIR(src(body)));
  const mod=await import('data:text/javascript;base64,'+Buffer.from(js).toString('base64'));
  return mod.main();
}
test('scalar captures, explicit marker and dot Record preserve field values',async()=>{
  for(const expr of ['{:v}','(:v)','(:, :v)','.{:v}','(:, v=42)','.{v:42}'])
    assert.equal(await run('const v=42; const r='+expr+'; return r.v;'),42n,expr);
  assert.equal(await run('const v=40; const r=2; const z=.{:r,:v}; return z.r+z.v;'),42n);
  assert.equal(await run('const Record r={}; const a=.{}; const b=(:); return 42;'),42n);
});
test('bare capture fragments and duplicate or reflective Pair fields reject',()=>{
  for(const [expr,diagnostic] of [
    [':v',/E_TYPE_INFER_AMBIGUOUS/],
    ['{v: :v}',/E_TYPE_INFER_AMBIGUOUS/],
    ['(:,)',/E_RECORD_FIELD/],
    ['(:, :v,v:1)',/E_DUPLICATE_FIELD/],
    ['.{:v,v:1}',/E_DUPLICATE_FIELD/],
    ['.{v:=1}',/E_LITERAL_KIND/],
    ['.{:missing}',/E_TYPE_INFER_AMBIGUOUS/],
    ['{:"v"}',/E_RECORD_CAPTURE/],
    ['.{:"v"}',/E_RECORD_CAPTURE/],
    ['(:, :"v")',/E_RECORD_CAPTURE/],
    ['(:"v")',/E_RECORD_CAPTURE/],
    ['. {:v}',/expected \(, found \./],
    ['.{:v,:v}',/E_DUPLICATE_FIELD/],
    ['(:, :v,:v)',/E_DUPLICATE_FIELD/],
  ]) assert.throws(()=>compileToIR(src('const v=42; const z='+expr+'; return 0;')),
    error=>error instanceof CompileError&&diagnostic.test(error.message),expr);
});

test('marked bare capture preserves lexical identity',async()=>{
  for(const expr of ['(:,v)','(:,v,:w)','(:, :v,w)'])
    assert.equal(await run('const v=42; const w=2; const r='+expr+'; return r.v;'),42n,expr);
  for(const expr of ['(:,v,:v)','(:,42)','(:,v.value)','(:,missing)'])
    assert.throws(()=>compileToIR(src('const v=42; const r='+expr+'; return 0;')),undefined,expr);
});

test('inferred and marked identifier Record separators produce identical scalar IR',async()=>{
  const forms=['(v:40,w:2)','(:,v:40,w:2)','(v=40,w=2)','(:,v=40,w=2)',
    '(v:40,w=2)','(v=40,w:2)','(:,v,w)','(:, :v,:w)'];
  const prefix='const v=40;const w=2;const r=';
  const baseline=compileToIR(src(prefix+forms[0]+';return r.v+r.w;'));
  for(const form of forms){
    const body=prefix+form+';return r.v+r.w;';
    assert.deepEqual(compileToIR(src(body)),baseline,form);
    assert.equal(compileIR(compileToIR(src(body))),compileIR(baseline),form);
    assert.equal(await run(body),42n,form);
  }
  for(const form of ['(v=1,2)','(v=1,v:2)','(v:1,v=2)','(:,v,v=2)',
    '(:,v,2)','("v"=1)','(v=1,"w"=2)'])
    assert.throws(()=>compileToIR(src('const v=42;const r='+form+';return 0;')),undefined,form);
});

test('canonical Record projection survives every three-field ordering and marker spelling',async()=>{
  const orders=['abc','acb','bac','bca','cab','cba'];
  const values={a:1,b:2,c:3};
  const prefix='const a=1;const b=2;const c=3;const r=';
  const suffix=';return r.a+10*r.b+100*r.c;';
  const baseline=compileToIR(src(prefix+'(a:1,b:2,c:3)'+suffix));
  for(const order of orders){
    const keys=[...order];
    const colon=keys.map(k=>k+':'+values[k]).join(',');
    const equals=keys.map(k=>k+'='+values[k]).join(',');
    const mixed=keys.map((k,i)=>k+(i%2?'=':':')+values[k]).join(',');
    const explicit=keys.map(k=>k+':'+k).join(',');
    for(const form of ['('+colon+')','(:, '+colon+')','('+equals+')','(:, '+equals+')',
      '('+mixed+')','(:, '+mixed+')','(:, '+keys.join(',')+')',
      '(:, '+keys.map(k=>':'+k).join(',')+')','(:, '+explicit+')']){
      const body=prefix+form+suffix;
      const ir=compileToIR(src(body));
      assert.deepEqual(ir,baseline,form);
      assert.equal(compileIR(ir),compileIR(baseline),form);
      assert.equal(await run(body),321n,form);
    }
  }
  assert.equal(await run('const r=(:,Foo:40,foo:2);return r.Foo+r.foo;'),42n);
  for(const form of ['(:,a:1,a=2)','(:,a,b,:a)','(a:1,b:2,a=3)',
    '(:,a:1,b:2,3)','(:,a:1,c:3,missing)'])
    assert.throws(()=>compileToIR(src(prefix+form+';return 0;')),undefined,form);
});

test('unmarked Record commitment rejects positional identifiers without fallback',async()=>{
  const prefix='const v=40;const r=2;const b=';
  for(const expr of ['(:v,v)','(:v,r)','{:v,r}','.{:v,r}','(:,v,:v)'])
    assert.throws(()=>compileToIR(src(prefix+expr+';return 0;')),e=>e instanceof CompileError,expr);
  for(const expr of ['(:v,:r)','(:,v,r)','(:, :v,r)','{:v,:r}'])
    assert.equal(await run(prefix+expr+';return b.v+b.r;'),42n,expr);
});

test('closed constexpr Record capture retains recursive shape and projected scalar',async()=>{
  for(const expr of ['{:v}','(:v)','(:,v)','(:, :v)','.{:v}','{v:v}']){
    const body='const v=.{x:42}; const r='+expr+'; return r.v.x;';
    assert.equal(await run(body),42n,expr);
  }
  assert.equal(await run('const v=.{x:42};const r=(:,v);const s=(:,r);return s.r.v.x;'),42n);
  assert.equal(await run('const v=.{x:42};const Record<infer R> a=(:,v);const Record<R> b={v:v};return b.v.x;'),42n);
  for(const body of [
    'const v=.{x:42};const r=(:,v);return r.v;',
    'const v=.{x:42};const r=(:,v);return r.v.missing;',
    'const v=.{x:42};const w=.{y:42};const Record<infer R> a=(:,v);const Record<R> b={v:w};return 0;',
    'const v=.{x:42};const r=(:,v,:v);return 0;',
    'const v:=42;const r=(:,v);return 0;',
    'const v=.{x:42};const r=(:,v);const s={...r};return 0;',
  ])assert.throws(()=>compileToIR(src(body)),e=>e instanceof CompileError,body);
  assert.throws(()=>compileToIR('pub fnc main(int n):int{const Record v=(x=n);const r=(:,v);return 0;}'),/E_RECORD_CAPTURE/);
  let bomb='const a0=.{x:42};';
  for(let i=1;i<=20;i++)bomb+='const a'+i+'=.{left:a'+(i-1)+',right:a'+(i-1)+'};';
  assert.throws(()=>compileToIR(src(bomb+'return 0;')),/E_AGGREGATE_DEPTH/);
});

test('recursive constexpr capture erases to identical scalar IR and ESM, not a JS heap guarantee',async()=>{
  const baseline=src('return 42;');
  const ir=compileToIR(baseline),js=compileIR(ir);
  for(const expr of ['{:v}','(:v)','(:,v)','(:, :v)','.{:v}','{v:v}']){
    const body='const v=.{x:42};const r='+expr+';const s=(:,r);return s.r.v.x;';
    const candidate=compileToIR(src(body));
    assert.deepEqual(candidate,ir,expr);
    assert.equal(compileIR(candidate),js,expr);
    assert.equal(await run(body),42n,expr);
  }
  assert.throws(()=>compileToIR('@noalloc '+src('const v=.{x:42};const r=(:,v);return r.v.x;')),
    /E_NOALLOC: JS engine allocation effects are unverified/);
});
