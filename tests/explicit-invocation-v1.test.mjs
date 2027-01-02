import test from 'node:test';
import assert from 'node:assert/strict';
import {compileProgramV2 as compile,compileToProgramIRV2 as ir} from '../src/program-v2.mjs';

const pre='fnc sub(int a,int b):int{return a-b;} fnc get():int{return 19;} ';
const program=body=>pre+'pub fnc main():int{'+body+'}';
async function run(source,...args){
  const esm=compile(source);
  const mod=await import('data:text/javascript;base64,'+Buffer.from(esm).toString('base64'));
  return mod.main(...args);
}
const markers=['.!','.do',' do!','.do!','::do','::do!'];
const zero=m=>m.endsWith('!')?m:m+'!';
for(const m of markers){
  test('identity with checked calls '+m,async()=>{
    for(const [a,b] of [['sub'+m+' 19, 5','sub(19,5)'],['get'+zero(m),'get()'],
      ['sub.call'+m+' 19, 5','sub(19,5)'],['sub'+m+' 18+1, 5','sub(18+1,5)'],
      ['sub'+m+' (sub'+m+' 20,1), 5','sub(sub(20,1),5)']]){
      assert.deepEqual(ir(program('return '+a+';')),ir(program('return '+b+';')));
    }
    const cls='define class Calc as pub diff(int a,int b):int{return a-b;} end ';
    assert.equal(await run(cls+program('return new Calc().diff'+m+' 19, 5;')),14n);
    assert.equal(await run(program('return sub'+m+' copy! 19,5;')),14n);
  });
  test('specialization '+m,async()=>{
    for(const [slots,x] of [['$,5','19'],['19,$','5']]){
      const s=program('const f=sub.partial'+m+' '+slots+';return f'+m+' '+x+';');
      assert.deepEqual(ir(s),ir(program('return sub(19,5);')));
      assert.equal(await run(s),14n);
    }
    const s=program('const f=sub.curry'+zero(m)+';const g=f'+m+' 19;return g'+m+' 5;');
    assert.deepEqual(ir(s),ir(program('return sub(19,5);')));
    assert.equal(await run(s),14n);
  });
}
test('multiple ordered holes and runtime scalar capture',async()=>{
  const s='fnc digits(int a,int b,int c,int d):int{return a*1000+b*100+c*10+d;} '+
    'pub fnc main(int n):int{const f=digits.partial($,n,$,4);return f(1,3);}';
  assert.equal(await run(s,2n),1234n);
  assert.equal(await run(s,9n),1934n);
});
test('pipeline consumes the completed call',async()=>{
  const s='fnc twice(int a):int{return a*2;} '+program('return sub do! 19,5 |> twice;');
  assert.equal(await run(s),28n);
});
for(const expr of ['sub.do(19,5)','sub.do.! 19,5','sub do ! 19,5','sub. ! 19,5',
  'sub.!19,5','sub do!19,5','sub! 19,5','sub.do 19','sub.! 19,5,0','sub($,5)',
  'sub.do sub.do 20,1,5','sub.do 19,','sub do! $,5','sub.partial($,5)']){
  test('reject '+expr,()=>assert.throws(()=>compile(program('return '+expr+';'))));
}
for(const slots of ['$,$','1,5','$','$,5,$','::x,5','_,5','$$,5','$1,5','$ + 1,5','($),5',
  '$,pkg::x','$,imports::x','$,$x','$,x::','$,get()','$,b:5','$,sub($,1)','$,']){
  test('no reinterpretation of '+slots,()=>assert.throws(()=>compile(program(
    'const f=sub.partial do! '+slots+';return f.do 19;'))));
}
for(const body of ['const f=sub.curry.do 1;return f(1);','const f=sub::curry!;return f(19,5);',
  'const f=sub::curry!;const g=f(19,5);return g(2);','const f=sub::curry!;const f=f(19);return f(5);',
  'const f=sub.partial($,5);return f;','const f=sub.partial($,5);return f(1,2);',
  'const sub=sub.partial($,5);return sub(1);']){
  test('reject '+body,()=>assert.throws(()=>compile(program(body))));
}
test('all proper slot subsets through arity six',async()=>{
  for(let size=2;size<=6;size++){
    const digits=Array.from({length:size},(_,i)=>i+1);
    const params=digits.map(i=>'int p'+i);
    const body=digits.map(i=>'p'+i+'*'+10**(size-i)).join('+');
    const prefix='fnc digits('+params+'):int{return '+body+';} pub fnc main():int{return ';
    const expected=ir(prefix+'digits('+digits+');}');
    for(let mask=1;mask<(1<<size)-1;mask++){
      const hole=(_,i)=>Boolean(mask&(1<<i));
      const slots=digits.map((x,i)=>hole(x,i)?'$':x);
      const actual=prefix.replace('main():int{return ','main():int{const f=')+
        'digits.partial do! '+slots+';return f.! '+digits.filter(hole)+';}';
      assert.deepEqual(ir(actual),expected);
      assert.equal(await run(actual),BigInt(digits.join('')));
    }
  }
});
test('ordinary do method remains callable',async()=>{
  assert.equal(await run('define class C as pub do():int{return 7;} end '+
    program('return new C().do();')),7n);
});
test('unresolved and malformed slots diagnose explicitly',()=>{
  assert.throws(()=>compile(program('return sub.partial($,5);')),/E_PARTIAL_SLOT/);
  assert.throws(()=>compile(program('const f=sub.partial($,$);return f(2);')),/E_STATIC_CALLABLE/);
  assert.throws(()=>compile(program('const f=sub.partial($x,5);return f(2);')),/E_PARTIAL_SLOT/);
});

const unary='fnc increment(int x):int{return x+1;} fnc double_value(int x):int{return x*2;} ';
const transform=(path,arg=' double_value')=>unary+
  'pub fnc main(int n):int{const f=increment'+path+arg+';return f::do n;}';
for(const [name,order,value] of [['compose','increment(double_value(n))',11n],
  ['and_then','double_value(increment(n))',12n]]){
  for(const [suffix,arg] of [['.do'],['.do!'],['::do'],['::do!'],['::call'],
    ['::call','(double_value)']]){
    for(const prefix of ['.','::']){
      const path=prefix+name+suffix;
      test('ordered '+path+(arg??' double_value'),async()=>{
        const src=transform(path,arg);
        assert.deepEqual(ir(src),ir(unary+'pub fnc main(int n):int{return '+order+';}'));
        assert.equal(await run(src,5n),value);
      });
    }
  }
  for(const suffix of ['.do!','::do!','::call!']){
    test('missing operand '+name+suffix,()=>assert.throws(
      ()=>compile(transform('.'+name+suffix,'')),/requires exactly one function operand/));
  }
}
test('zero argument calls require bang, conventional parentheses unchanged',async()=>{
  for(const m of ['.do','::do'])assert.throws(()=>compile(program('return get'+m+';')),/E_INVOKE_ZERO/);
  for(const m of ['.do!','::do!',' do!','.!','()','::call!'])
    assert.equal(await run(program('return get'+m+';')),19n);
});
test('reject virtual curry of a unary operation, keep function curry',async()=>{
  assert.throws(()=>compile(transform('::compose::curry','')),/E_VIRTUAL_CHAIN/);
  assert.equal(await run(program('const f=sub::curry::do!;const g=f::do 19;return g::do! 5;')),14n);
});
test('virtual partial slots are distinct from path and declaration separators',async()=>{
  assert.equal(await run(program('const f=sub::partial::do $,5;return f::do 19;')),14n);
  assert.equal(await run('define class C as pub diff(int a,int b) -> int :: return a-b; end end '+
    program('return new C().diff::do! 19,5;')),14n);
  for(const arg of ['::x',':::','::do','pkg::value','imports::value',': :','(::)'])
    assert.throws(()=>compile(program('const f=sub::partial::do '+arg+',5;return f::do 19;')));
});
test('no namespace capture, marker splitting or accidental overload selection',()=>{
  for(const path of ['::bogus::do','::compose::do !','::compose::do!()','::compose::call::curry',
    '::compose::do!!','::compose::do()'])assert.throws(()=>compile(transform(path)));
  for(const q of ['pkg','imports'])assert.throws(()=>compile(transform('::compose::do')
    .replace('increment::',q+'::')),/E_VIRTUAL_PATH/);
  assert.throws(()=>compile(transform('::compose::do',' n')),/unshadowed unary/);
  assert.throws(()=>compile('fnc increment(int a,int b):int{return a+b;} '+transform('::and_then::do')),
    /unique fixed/);
});
test('both orderings can coexist and be reused',async()=>{
  const src=unary+'pub fnc main(int x):int{'+
    'const composed=increment.compose::do double_value;'+
    'const transform=increment.and_then::do! double_value;'+
    'return (composed::do x)*100+(transform.do x)+composed(x);}';
  assert.equal(await run(src,5n),1123n);
});

test('explicit and inferred curry produce identical code at arities 2 through 32',async()=>{
  for(let n=2;n<=32;n++){
    const names=Array.from({length:n},(_,i)=>'p'+i);
    const source=shape=>'fnc diff('+names.map(x=>'int '+x)+'):int{return '+names.join('-')+
      ';} pub fnc main():int{const g0=diff::curry'+shape+';'+
      names.slice(1).map((_,i)=>'const g'+(i+1)+'=g'+i+'('+(i+1)+');').join('')+
      'return g'+(n-1)+'('+n+');}';
    const slots=names.map(()=>'$').join(', ');
    const expected=compile(source('::do!'));
    for(const shape of ['('+slots+')','::do '+slots,'::do! '+slots]){
      assert.equal(compile(source(shape)),expected);
    }
    assert.equal(await run(source('('+slots+')')),BigInt(2-n*(n+1)/2));
  }
});
test('curry rejects mixed, incomplete and excess shapes',()=>{
  for(const shape of ['$','5,$',' $,5','$,$,$','1,2']){
    assert.throws(()=>compile(program('const f=sub::curry('+shape+');const g=f(19);return g(5);')),
      /curry expects one \$ per parameter/);
  }
});
test('only an immediate slot is a hole',async()=>{
  for(const expr of ['sub($,5)','sub::call($,5)','sub.do $,5','$','get::curry($)'])
    assert.throws(()=>compile(program('return '+expr+';')));
  assert.deepEqual(ir(program('const f=sub::partial(::,5);return f(19);')),ir(program('return sub(19,5);')));
  assert.equal(await run(program('const f=sub::partial($,5); // $, ::\nreturn f(19);')),14n);
});

test('short virtual operands and explicit do emit identical direct calls',async()=>{
  const scope='fnc add(int x,int y):int{return x+y;} pub fnc main():int{';
  const expected=compile(scope+'return add(19,5);}');
  for(const marker of [' ','::do ','::do! ']){
    const addFive=scope+'const add_five = add::partial'+marker+'$, 5;return add_five(19);}';
    const curried=scope+'const curried = add::curry'+marker+'$, $;return curried(19)(5);}';
    for(const s of [addFive,curried]){
      assert.equal(compile(s),expected);
      assert.equal(await run(s),24n);
    }
  }
});
test('virtual zero arity is explicit even with parentheses',async()=>{
  for(const form of ['sub::curry!','sub::curry::do!','sub.curry.do!','sub.curry do!']){
    const s=program('const f='+form+';return f(19)(5);');
    assert.deepEqual(ir(s),ir(program('return sub(19,5);')));
  }
  for(const form of ['sub::curry','sub::curry()','sub.curry()','sub::curry::do',
    'sub::curry !','sub::curry! $, $','sub::curry!()','sub::curry!!'])
    assert.throws(()=>compile(program('const f='+form+';return f(19)(5);')));
  for(const form of ['get::call','get::call()'])
    assert.throws(()=>compile(program('return '+form+';')),/E_INVOKE_ZERO/);
  assert.equal(await run(program('return get();')),19n);
  assert.equal(await run(program('return get::call!;')),19n);
  assert.equal(await run('define class C as pub curry():int{return 8;} end '+
    program('return new C().curry();')),8n);
});
test('short virtual calls keep their own commas and require valid slots',async()=>{
  for(const form of ['sub::partial$,5','sub::partial\n$,5','sub::partial $,5,1',
    'sub::partial $1,5','sub::partial ::x,5','sub::partial $,$','sub::partial!',
    'sub::partial $,','sub::partial ($),5','sub::partial $,sub::call 9,4'])
    assert.throws(()=>compile(program('const f='+form+';return f(19);')));
  assert.equal(await run(program('return sub((sub::call 19,5),2);')),12n);
  assert.throws(()=>compile(program('return sub(sub::call 19,5,2);')));
});

test('exported functions keep the same JS ABI with virtual calls',async()=>{
  const start='pub fnc add(int a,int b):int{return a+b;} pub fnc main(int n):int{';
  const ordinary=compile(start+'return add(n,5);}');
  const source=start+'const add_five=add::partial $, 5;return add_five(n);}';
  assert.equal(compile(source),ordinary);
  const exports=await import('data:text/javascript,'+encodeURIComponent(compile(source)));
  assert.equal(exports.main(19n),24n);
  assert.equal(exports.add.call(null,19n,5n),24n);
  assert.equal(Object.getOwnPropertyDescriptor(exports.add,'partial'),undefined);
});

for(const prefix of ['.','::'])for(const op of ['compose','and_then']){
  test('only one terminal invocation marker on '+prefix+op,()=>{
    for(const suffix of ['::call::do!','::do::call','::call::call'])
      assert.throws(()=>compile(transform(prefix+op+suffix)),e=>e.name==='ProgramCompileError');
  });
}

test('intrinsic names do not prevent nominal method references',async()=>{
  const source='define class Ops as pub mtd arity(int n):int{return n+1;} end '+
    'pub fnc main():int{const o=new Ops();const f=o.arity::ref;return f(8);}';
  assert.equal(await run(source),9n);
  for(const op of ['arity','signature','partial','curry','compose','and_then','call','do','ref'])
    assert.throws(()=>compile(program('const f=sub::'+op+'::ref;return f();')),/E_VIRTUAL_REFERENCE/);
});

test('grouped completed results support metadata and reference formation',async()=>{
  assert.equal(await run(program('return (sub::partial $,5)::arity!;')),1n);
  assert.equal(await run(program('const f=(sub::partial $,5)::ref;return f(9);')),4n);
  for(const expr of ['(sub::partial)::ref','(sub::arity)::ref','(sub::partial $,5)::arity',
    '(sub::partial $,5)::arity()','(sub::partial $,5)::arity 1','(sub::partial $,5)::ref!'])
    assert.throws(()=>compile(program('return '+expr+';')),e=>e.name==='ProgramCompileError');
});

test('grouped reference invocation and separated arguments preserve call order',async()=>{
  for(const body of ['return (sub::ref)(47,5);','return sub::call (sub::do 50,3),5;',
      'const f=get::ref;return f!;','return get!;','return (get::ref)();']){
    const expected=body.includes('get')?'get()':'sub(47,5)';
    assert.equal(await run(program(body)),await run(program('return '+expected+';')));
  }
  const ops='define class Ops as pub diff(int x,int y):int{return x-y;} end ';
  assert.equal(await run(ops+program('const o=new Ops();return (o.diff::ref)(47,5);')),42n);
});
test('selection remains distinct from invocation and intrinsic extraction',()=>{
  for(const body of ['return sub::ref(47,5);','return get::ref!;','return get !;',
    'return (sub::ref)(47);','return (sub::arity::ref)();','return sub::call ();',
    'const f=sub::arity;return f!;','const f=sub::signature::ref;return f!;'])
    assert.throws(()=>compile(program(body)),e=>e.name==='ProgramCompileError',body);
});

test('a local reference preserves direct scoped calls and arity on its declaration',async()=>{
  const src=expr=>'fnc sub(int a,int b):int{return a-b;} pub fnc main():int{const f=sub::ref;return '+expr+';}';
  for(const [expr,value] of [['sub::call 47,5',42n],['sub::do 47,5',42n],['sub::arity!',2n],['f::arity!',2n]])
    assert.equal(await run(src(expr)),value);
  for(const expr of ['f ::call 47,5','f:: call 47,5','sub ::arity!','sub:: arity!'])
    assert.throws(()=>compile(src(expr)),/E_VIRTUAL_PATH/);
});
