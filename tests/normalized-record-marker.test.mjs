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


// The key is observable via a separately validated constexpr computed Record
// label, not via a general runtime String ABI. Different outer and Pair labels
// make accidental renaming, case folding and payload extraction observable.
test('constexpr Pair key survives whole-value capture and exact-key Record construction',async()=>{
  for(const expr of ['{:p}','(:p)','(:,p)','(:, :p)','.{:p}','{|:p|}']){
    const body='const p=other:=42;const a='+expr+';const k=a.p.key;const r=.{[k]=42};return r.other;';
    const js=compileIR(compileToIR(source(body)));
    const mod=await import('data:text/javascript;base64,'+Buffer.from(js).toString('base64'));
    assert.equal(mod.main(),42n,expr);
  }
  for(const body of [
    'const p=other:=42;const k=p.key;const r=.{[k]=42};return r.other;',
    'const p="first-name":=42;const a={:p};const k=a.p.key;const r=.{[k]=42};return r["first-name"];',
    'const p=other:=42;const a={:p};const k=a.p.key;const r=(:,[k]=42);return r.other;',
    'const p=other:=42;const a={:p};const k=a.p.key;const r=.{[k]=40,p:2};return r.other+r.p;',
    'const p=other:=42;const r=(:,p);return r.p.value;',
  ]){
    const js=compileIR(compileToIR(source(body)));
    const mod=await import('data:text/javascript;base64,'+Buffer.from(js).toString('base64'));
    assert.equal(mod.main(),42n,body);
  }
});

test('constexpr Pair key projection cannot bypass static label or projection checks',()=>{
  for(const [body,diagnostic] of [
    ['const p=other:=42;const a={:p};const k=a.p.key;const r=.{[k]=1,other:2};return 0;','E_DUPLICATE_FIELD'],
    ['const p="first-name":=42;const k=p.key;const r=(:,[k]=42);return 0;','E_RECORD_LABEL'],
    ['const p=other:=42;const k=p.missing;return 0;','E_NO_FIELD'],
    ['const p=other:=42;const k=p.value;return 0;','E_PAIR_KEY_UNSUPPORTED'],
  ]) assert.throws(()=>compileToIR(source(body)),e=>e.name==='CompileError'&&e.message.startsWith('error: '+diagnostic+':'),body);
});

// Closed constexpr aggregate elimination: compare the actual typed scalar IR
// and entire emitted JS against a signed scalar binding (negative literals
// in direct expressions may instead use a unary-negation node). This proves
// erasure for this subset only, not host BigInt allocation or full AOT.
function* aggregateErasureCases(){
  for(const key of ["other","first-name","Name","name","a b",""])
    for(const form of ["{:p}","(:p)","(:,p)","(:, :p)",".{:p}","{|:p|}"])
      for(const value of ["0","42","-7"])
        for(const alias of [false,true]){
          const q=JSON.stringify(key);
          const binding=alias?"const original="+q+":="+value+";const Pair<int> p=original;":"const p="+q+":="+value+";";
          const prefix=binding+"const a="+form+";";
          yield {body:prefix+"const k=a.p.key;const r=.{[k]="+value+"};return r["+q+"];",value};
          yield {body:prefix+"return a.p.value;",value};
        }
}

test('Pair capture, typed alias and key projection erase aggregate metadata',async()=>{
  let cases=0;
  for(const {body,value} of aggregateErasureCases()){
    const baseline=compileToIR(source('const scalar='+value+';return scalar;'));
    const ir=compileToIR(source(body));
    assert.deepEqual(ir,baseline,body);
    const js=compileIR(ir);
    assert.equal(js,compileIR(baseline),body);
    const mod=await import('data:text/javascript;base64,'+Buffer.from(js).toString('base64'));
    assert.equal(mod.main(),BigInt(value),body);
    ++cases;
  }
  assert.equal(cases,432);
});

test('explicit brace-colon Record preserves captures, exact keys and nested empty types',async()=>{
  for(const body of [
  "const name=\"Alice\";const age=22;const r={:, :name,:age};return r.age+20;",
  "const name=\"Alice\";const age=22;const r={:,name,age};return r.age+20;",
  "const name=\"Alice\";const age=22;const r={:,name,:age};return r.age+20;",
  "const name=\"Alice\";const age=22;const r={:,name:name,age:age};return r.age+20;",
  "const name=\"Alice\";const age=22;const r={:,name,age:22};return r.age+20;",
  "const name=\"Alice\";const age=22;const r={:name,:age};return r.age+20;",
  "const p=other:=42;const r={:,p};return r.p.value;",
  "const p=other:=42;const r={:, :p};const k=r.p.key;const a={:,[k]=42};return a.other;",
  "const r={:,\"first-name\"=42};return r[\"first-name\"];",
  "const key=\"first-name\";const r={:,[key]=42};return r[\"first-name\"];",
  "const Record<infer R> a={:};const Record<R> b={};return 42;",
  "const Record<infer R> a={empty:{:},x:42};const Record<R> b={empty:.{},x:42};return b.x;",
  "const Record<infer R> a={empty:{:},x:42};const Record<R> b={empty:{},x:42};return b.x;",
  "const r={:,outer:{:,x:42}};return r.outer.x;",
  "const Record<infer R> a={empty:{:}};const Record<R> b={empty:{||}};return 42;"
]){
    const js=compileIR(compileToIR(source(body)));
    const mod=await import('data:text/javascript;base64,'+Buffer.from(js).toString('base64'));
    assert.equal(mod.main(),42n,body);
  }
});

test('brace-colon commitment rejects malformed fields, duplicates and mismatched kinds',()=>{
  for(const [body,diagnostic] of [
  [
    "const name=42;const r={:name,name};return 0;",
    "E_DUPLICATE_FIELD"
  ],
  [
    "const name=42;const r={:,name,:name};return 0;",
    "E_DUPLICATE_FIELD"
  ],
  [
    "const r={:,};return 0;",
    "E_LITERAL_KIND"
  ],
  [
    "const r={:,42};return 0;",
    "expected identifier"
  ],
  [
    "const r={:,missing};return 0;",
    "E_TYPE_INFER_AMBIGUOUS"
  ],
  [
    "const r={:,\"x\":42};return 0;",
    "E_LITERAL_KIND"
  ],
  [
    "const r={:,x=>42};return 0;",
    "expected =, found =>"
  ],
  [
    "const Tuple r={:};return 0;",
    "E_TUPLE_CONTEXT"
  ]
])
    assert.throws(()=>compileToIR(source(body)),e=>e.name==='CompileError'&&e.message.includes(diagnostic),body);
});

// Closed constexpr brace-colon construction must erase all aggregate metadata.
// The signed scalar baseline isolates the representation from unary negation.
function* braceColonErasureCases(){
 for(const key of ["other","first-name","Name","name","a b",""])
  for(const form of ["{:,p}","{:, :p}","{:,p:p}","{:p}","{:,\n p,\n}","{:,\n :p,\n}"])
   for(const value of ["0","42","-7"])
    for(const alias of [false,true]){
     const q=JSON.stringify(key),binding=alias?"const original="+q+":="+value+";const Pair<int> p=original;":"const p="+q+":="+value+";";
     const prefix=binding+"const a="+form+";";
     yield {body:prefix+"const k=a.p.key;const r={:,[k]="+value+"};return r["+q+"];",value};
     yield {body:prefix+"return a.p.value;",value};
    }
}
test('brace-colon Pair capture and exact keys erase aggregate metadata',async()=>{
  let cases=0;
  for(const {body,value} of braceColonErasureCases()){
    const baseline=compileToIR(source('const scalar='+value+';return scalar;'));
    const ir=compileToIR(source(body));
    assert.deepEqual(ir,baseline,body);
    const js=compileIR(ir);
    assert.equal(js,compileIR(baseline),body);
    const mod=await import('data:text/javascript;base64,'+Buffer.from(js).toString('base64'));
    assert.equal(mod.main(),BigInt(value),body);
    ++cases;
  }
  assert.equal(cases,432);
});

// Cross-delimiter nesting: compare actual scalar IR and complete emitted JS.
// All captures preserve the intermediate Record layer and its field names.
test('brace-colon nested whole-value erasure',async()=>{
  const baseline=compileToIR(source('const scalar=42;return scalar;'));
  let cases=0;
  for(const form of ["{:,v}","{:,:v}","{:,v:v}","{:v}","(:,v)","(:v)",".{:v}","{|:v|}"])
    for(const input of ["const v=.{x:42};","const v={:,x:42};","const v=(:,x:42);"])
      for(const outer of ["{:,r}","{:,:r}","{:,r:r}","{:r}"]){
        const body=input+"const r="+form+";const s="+outer+";return s.r.v.x;";
        const ir=compileToIR(source(body));
        assert.deepEqual(ir,baseline,body);
        const js=compileIR(ir);
        assert.equal(js,compileIR(baseline),body);
        const mod=await import('data:text/javascript;base64,'+Buffer.from(js).toString('base64'));
        assert.equal(mod.main(),42n,body);
        ++cases;
      }
  assert.equal(cases,96);
});

// Runtime-valued typed Record, confined to immutable scalar parameters.
// This is scalar replacement, not a general runtime Record ABI.
test('typed Record parameter captures erase to scalar IR and preserve runtime results',async()=>{
  const paramSource=body=>'pub fnc main(int a,int b):int{'+body+'}';
  const baseline=compileToIR(paramSource('return a+b;'));
  const baseJs=compileIR(baseline);
  const values=[0n,1n,-1n,42n,-42n,9223372036854775807n,-9223372036854775808n];
  let executions=0;
  for(const form of ["{:,a,b}","{:,:a,:b}","{:,a,:b}","{:,a:a,b:b}","{:a,:b}","{a:a,b:b}","(:,a,b)","(:a,:b)","(:,a:a,b:b)"]){
    const ir=compileToIR(paramSource('const Record r='+form+';return r.a+r.b;'));
    assert.deepEqual(ir,baseline,form);
    const js=compileIR(ir);
    assert.equal(js,baseJs,form);
    const mod=await import('data:text/javascript;base64,'+Buffer.from(js).toString('base64'));
    for(const a of values)for(const b of values){
      // Existing provisional JS scalar arithmetic: signed i64 wrapping.
      // This assertion is not a cross-backend checked-arithmetic contract.
      assert.equal(mod.main(a,b),BigInt.asIntN(64,a+b),form);
      ++executions;
    }
  }
  assert.equal(executions,441);
});
test('runtime scalar capture does not admit aggregate escape or constexpr promotion',()=>{
  for(const body of [
    'const Record r={:,missing};return 0;',
    'const Record r={:,a,:a};return 0;',
    'const r={:,a};return 0;',
    'const Record r={:,a};const s={:,r};return 0;',
    'const Record r={:,a};const s={...r};return 0;',
    'const Record r={:,a};return r;'
  ]) assert.throws(()=>compileToIR('pub fnc main(int a,int b):int{'+body+'}'),
    e=>e.name==='CompileError',body);
});

test('explicit brace-colon Record preserves brace key domain and whole captures',async()=>{
  for(const body of [
  "const name=\"Alice\";const age=22;const r={:, :name, :age};return r.age+20;",
  "const name=\"Alice\";const age=22;const r={:, name, age};return r.age+20;",
  "const name=\"Alice\";const age=22;const r={:,name: name,age=age};return r.age+20;",
  "const age=42;const r={:,\n :age,\n};return r.age;",
  "const age=42;const r={:, age};return r.age;",
  "const age=42;const r={:age};return r.age;",
  "const age=42;const r=(:,age);return r.age;",
  "const age=42;const r={inner:{:,age}};return r.inner.age;",
  "const age=42;const r={:,inner:{:,age}};return r.inner.age;",
  "const p=other:=42;const r={:,p};return r.p.value;",
  "const p=other:=42;const r={:,:p};return r.p.value;",
  "const p=other:=42;const r={:,p};const k=r.p.key;const q={:,[k]=42};return q.other;",
  "const r={:,\"first-name\"=42};return r[\"first-name\"];",
  "const k=\"first-name\";const r={:,[k]=42};return r[\"first-name\"];",
  "const r={:,`first-name`=42};return r[\"first-name\"];",
  "const Record<infer R> a={:};const Record<R> b={};const r=b with {x:42};return r.x;",
  "const Record<infer R> a={};const Record<R> b={:};const r=b with {x:42};return r.x;",
  "const r={:};const s=r with {x:42};return s.x;",
  "const r={:,inner:{:},x:42};return r.x;",
  "const r={:};const s={:,r,x:42};return s.x;",
  "const r={:,x:=42};return r.x;"
]){
    const js=compileIR(compileToIR(source(body)));
    const mod=await import('data:text/javascript;base64,'+Buffer.from(js).toString('base64'));
    assert.equal(mod.main(),42n,body);
  }
});
test('brace-colon Record rejects malformed markers and does not reclassify Map or Tuple',()=>{
  for(const [body,diagnostic] of [
  [
    "const r={:,};return 0;",
    "E_LITERAL_KIND"
  ],
  [
    "const r={:,42};return 0;",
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
    "const age=42;const r=.{:age,age};return 0;",
    null
  ],
  [
    "const r={:,missing};return 0;",
    "E_TYPE_INFER_AMBIGUOUS"
  ],
  [
    "const r={:,\"x\":42};return 0;",
    "E_LITERAL_KIND"
  ],
  [
    "const r={:,\"x\"=>42};return 0;",
    "E_LITERAL_KIND"
  ],
  [
    "const k=\"first-name\";const r=(:,[k]=42);return 0;",
    "E_RECORD_LABEL"
  ],
  [
    "const Record<infer R> a={:};const Record<R> b={x:42};return 0;",
    "E_TYPE_MISMATCH"
  ],
  [
    "const r={};const s={:,r};return 0;",
    null
  ],
  [
    "const Tuple t={:};return 0;",
    null
  ],
  [
    "const r={:,|x=42|};return 0;",
    null
  ],
  [
    "const r={:,:};return 0;",
    "E_RECORD_CAPTURE"
  ]
]){
    assert.throws(()=>compileToIR(source(body)),e=>e.name==='CompileError'&&(!diagnostic||e.message.includes(diagnostic)),body);
  }
});
