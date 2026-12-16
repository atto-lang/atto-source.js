import test from 'node:test';
import assert from 'node:assert/strict';
import {compileProgramV2,compileToProgramIRV2,compileProgramIRV2} from '../src/program-v2.mjs';
import {validateProgramIRV2} from '../src/program-ir-v2.mjs';
const source=(defs,subject,arms)=>defs+' pub fnc main(): int { return match<int> '+subject+' over '+arms+' end; }';
const load=async src=>{
  const ir=compileToProgramIRV2(src);
  const checked=validateProgramIRV2(JSON.parse(JSON.stringify(ir)));
  assert.deepEqual(checked,ir);
  const esm=compileProgramIRV2(checked);
  assert.equal(esm,compileProgramV2(src));
  return import('data:text/javascript;charset=utf-8,'+encodeURIComponent(esm));
};
test('ordered direct static descriptor arms preserve element and nested membership identity',async()=>{
  const cases=[
    source('const Pattern[] ps = [on 5,on 7];','7','ps[0] -> 0, ps[1] -> 42, _ -> 0'),
    source('const Pattern[] ps = [on 7,on 5];','7','ps[0] -> 42, ps[1] -> 0, _ -> 0'),
    source('const Pattern p = on 5;','5','p -> 42, _ -> 0'),
    source('const Pattern[] ps = [in [2,3],on 7];','3','ps[0] -> 42, ps[1] -> 0, _ -> 0'),
    source('const Pattern[] ps = [on 5,is int];','7','ps[1] -> 42'),
    source('const Pattern[] ps = [on 5,on 7];','7','in ps -> 42, _ -> 0'),
    source('const Pattern p = on 5;','5','on p -> 42, on _ -> 0'),
  ];
  for(const src of cases) assert.equal((await load(src)).main(),42n,src);
});
test('invalid direct descriptor forms fail before ESM emission',()=>{
  const cases=[
    source('const Pattern[] ps = [on 5,on 7];','5','ps[2] -> 42, _ -> 0'),
    source('const Pattern[] ps = [on 5];','5','ps[-1] -> 42, _ -> 0'),
    source('const Pattern[] ps = [on 5];','5','ps[9223372036854775808] -> 42, _ -> 0'),
    source('const Pattern[] ps = [on 5];','5','ps[0+0] -> 42, _ -> 0'),
    source('const Pattern[] ps = [on 5];','5','ps[i] -> 42, _ -> 0'),
    source('const Pattern p = on 5;','5','p[0] -> 42, _ -> 0'),
    source('const Pattern[] ps = [on 5];','5','ps -> 42, _ -> 0'),
    source('','5','missing -> 42, _ -> 0'),
    source('','5','5 -> 42, _ -> 0'),
    source('const Pattern[] ps = [on 5,on 7];','5','ps[0] -> 42, ps[0] -> 0, _ -> 0'),
    'const Pattern[] ps = [on 5]; pub fnc main(): int { return ps[0]; }',
    'const Pattern[] ps = [on 5]; pub fnc main(): int { val int ps = 5; return match<int> 5 over ps[0] -> 42, _ -> 0 end; }'
  ];
  for(const src of cases) assert.throws(()=>compileProgramV2(src),/error:/i,src);
});
test('bare named Option and Result variants reuse checked tagged IR',async()=>{
  for(const src of [
    'fnc pick(Option<int> x): int { return match<int> x over Some(n) -> n, None -> 0 end; } pub fnc main(): int { return pick(Option.some(42)); }',
    'fnc pick(Result<int,int> x): int { return match<int> x over Ok(n) -> n, Err(e) -> e end; } pub fnc main(): int { return pick(Result.err(42)); }'
  ])assert.equal((await load(src)).main(),42n);
});

test('bare and legacy ADT discard have no capture slot and execute real ESM',async()=>{
  for(const [type,ctor,arms] of [
    ['Option<int>','Option.some(42)','Some() -> 42, None -> 0'],
    ['Option<int>','Option.some(42)','Some(_) -> 42, None -> 0'],
    ['Option<int>','Option.none()','Some() -> 0, None -> 42'],
    ['Result<int,int>','Result.ok(42)','Ok() -> 42, Err(_) -> 0'],
    ['Result<int,int>','Result.err(42)','Ok(_) -> 0, Err() -> 42'],
    ['Option<int>','Option.some(42)','on Some() -> 42, on None -> 0']
  ]){
    const src='fnc pick('+type+' x): int { return match<int> x over '+arms+' end; } pub fnc main(): int { return pick('+ctor+'); }';
    const ir=compileToProgramIRV2(src);
    const body=ir.functions.find(f=>f.body?.kind==='adtMatch').body;
    assert.ok(body.arms.every(a=>a.slot===null),src);
    const esm=compileProgramIRV2(validateProgramIRV2(JSON.parse(JSON.stringify(ir))));
    assert.doesNotMatch(esm,/const _v\d+=_subject\.value/);
    assert.equal((await load(src)).main(),42n,src);
  }
});
test('discard cannot grant capture authority or relax constructor arity',()=>{
  for(const src of [
    'fnc pick(Option<int> x): int { return match<int> x over Some() -> n, None -> 0 end; } pub fnc main(): int { return pick(Option.some(42)); }',
    'fnc pick(Option<int> x): int { return match<int> x over Some(_) -> _, None -> 0 end; } pub fnc main(): int { return pick(Option.some(42)); }',
    'fnc pick(Option<int> x): int { return match<int> x over Some() -> 42, None() -> 0 end; } pub fnc main(): int { return pick(Option.some(42)); }',
    'fnc pick(Option<int> x): int { return match<int> x over Some() -> 42, Some(_) -> 0, None -> 0 end; } pub fnc main(): int { return pick(Option.some(42)); }',
    'fnc pick(Option<int> x): int { return match<int> x over Some() -> 42, None -> 0 end; } pub fnc main(): int { return pick(Option.some()); }'
  ])assert.throws(()=>compileProgramV2(src),/error:/i,src);
  const ir=compileToProgramIRV2('fnc pick(Option<int> x): int { return match<int> x over Some() -> 42, None -> 0 end; } pub fnc main(): int { return pick(Option.some(42)); }');
  const forged=JSON.parse(JSON.stringify(ir));
  const body=forged.functions.find(f=>f.body?.kind==='adtMatch').body;
  body.arms[0].body={kind:'capture',slot:0};
  assert.throws(()=>compileProgramIRV2(forged),/error: program IR:/);
  const forgedNone=JSON.parse(JSON.stringify(ir));
  forgedNone.functions.find(f=>f.body?.kind==='adtMatch').body.arms[1].slot=0;
  assert.throws(()=>compileProgramIRV2(forgedNone),/error: program IR:/);
});

test('closed matcher equality union erases to checked scalar dispatch',async()=>{
  for(const [subject,arms] of [['5','p -> 42, _ -> 0'],['4294967301','p -> 42, _ -> 0'],['6','p -> 0, _ -> 42']]){
    const src=source('const Pattern p = match |x| -> x eq 5 || x eq 4294967301;',subject,arms);
    assert.equal((await load(src)).main(),42n);
  }
  const src=source('const Pattern[] ps = [on 1, match |x| -> x eq -9223372036854775808 || x eq 7];','7','ps[0] -> 0, ps[1] -> 42, _ -> 0');
  assert.equal((await load(src)).main(),42n);
});
test('closed matcher cannot capture, invoke, allocate or bypass exact type admission',()=>{
  for(const expr of ['match |x| -> y eq 5','match |x| -> x eq y','match |x| -> call(x)','match |x| -> x eq 1 || y eq 2','match |x| -> x eq 1 || x eq 1','match |x| -> x eq 9223372036854775808','match |x| -> x eq 1 && x eq 2','match |x| -> x eq true','match |x,y| -> x eq 1','match fn_name']){
    assert.throws(()=>compileProgramV2(source('const Pattern p = '+expr+';','5','p -> 42, _ -> 0')),/error:/i,expr);
  }
  assert.throws(()=>compileProgramV2(source('const Pattern p = match |x| -> x eq 5;','true','p -> 42, _ -> 0')),/error:/i);
});

test('finite matcher admits exactly 64 full-width alternatives and rejects 65',async()=>{
  const values=[...Array.from({length:62},(_,i)=>BigInt(i)), -9223372036854775808n,9223372036854775807n];
  const def=(xs)=>'const Pattern p = match |v| -> '+xs.map(x=>'v eq '+x).join(' || ')+';';
  const fn=(xs,x)=>def(xs)+' fnc classify(int v): int { return match<int> v over p -> 42, _ -> 17 end; } pub fnc main(): int { return classify('+x+'); }';
  for(const x of values) assert.equal((await load(fn(values,x))).main(),42n,String(x));
  for(const x of [-1n,62n,4294967296n]) assert.equal((await load(fn(values,x))).main(),17n,String(x));
  for(const xs of [[...values,62n],[...values.slice(0,-1),0n]]) assert.throws(()=>compileProgramV2(fn(xs,0n)),/error:/i);
});

test('explicit unary ADT capture and discard preserve checked IR and execute ESM',async()=>{
  for(const [type,ctor,oldArms,newArms] of [
    ['Option<int>','Option.some(42)','Some(n) -> n, None -> 0','Some.(-> n) -> n, None -> 0'],
    ['Option<int>','Option.some(42)','Some(n) -> n, None -> 0','Some as n -> n, None -> 0'],
    ['Option<int>','Option.some(42)','Some(_) -> 42, None -> 0','Some.(_) -> 42, None -> 0'],
    ['Result<int,int>','Result.err(42)','Ok(n) -> n, Err(e) -> e','Ok.(-> n) -> n, Err as e -> e']
  ]){
    const src=arms=>'fnc pick('+type+' x): int { return match<int> x over '+arms+' end; } pub fnc main(): int { return pick('+ctor+'); }';
    assert.deepEqual(compileToProgramIRV2(src(newArms)),compileToProgramIRV2(src(oldArms)));
    assert.equal((await load(src(newArms))).main(),42n);
  }
});
test('local scalar const sigil preserves checked IR and real ESM',async()=>{
  for(const [short,full] of [
    ['int @x = 42;','const int x = 42;'],
    ['@x = 42;','const x = 42;'],
    ['@x = answer();','const x = answer();']
  ]){
    const src=decl=>'fnc answer(): int {return 42;} pub fnc main(): int { '+decl+' return x; }';
    assert.deepEqual(compileToProgramIRV2(src(short)),compileToProgramIRV2(src(full)),short);
    assert.equal((await load(src(short))).main(),42n,short);
  }
});
test('unsupported explicit captures and const sigil contexts cannot emit',()=>{
  for(const p of ['Some.(n)','Some.(42 -> n)','Some.(-> mut n)','Some.(Ok.(-> n))','Some as mut n','None.(-> n)']){
    const src='fnc pick(Option<int> x): int { return match<int> x over '+p+' -> n, None -> 0 end; } pub fnc main(): int { return pick(Option.some(42)); }';
    assert.throws(()=>compileProgramV2(src),/error:/i,p);
  }
  for(const body of ['@x = 1; set x = 42; return x;','@x = 42; return @x;','const @x = 42; return x;','let @x = 42; return x;','int @x; return 42;','@x = 1; const x = 42; return x;']){
    assert.throws(()=>compileProgramV2('pub fnc main(): int { '+body+' }'),/error:/i,body);
  }
});

test('scalar constrained payload captures select only reached values and preserve actual payload',async()=>{
  const src=(arms,ctor,type='Option<int>')=>'fnc pick('+type+' x): int { return match<int> x over '+arms+' end; } pub fnc main(): int { return pick('+ctor+'); }';
  for(const p of ['Some.(42 -> v) -> v','Some.(42 -> @v) -> v','Some.(42 -> const v) -> v','Some of 42 as @v -> v','Some of 42 as v -> v','Some.(42) -> 42']){
    const arms=p+', Some.(_) -> 9, None -> 7';
    for(const [ctor,want] of [['Option.some(42)',42n],['Option.some(41)',9n],['Option.none()',7n]])
      assert.equal((await load(src(arms,ctor))).main(),want,arms+' / '+ctor);
  }
  for(const p of ['Some.(-> @v) -> v','Some as @v -> v','Some.(-> const v) -> v','Some.(_ -> v) -> v'])
    assert.equal((await load(src(p+', None -> 7','Option.some(42)'))).main(),42n,p);
  for(const [literal,ctor,want] of [
    ['-9223372036854775808','Option.some(-9223372036854775808)',-9223372036854775808n],
    ['9223372036854775807','Option.some(9223372036854775807)',9223372036854775807n],
    ['0','Option.some(0)',0n],['-1','Option.some(0)',9n]
  ])assert.equal((await load(src('Some.('+literal+' -> @v) -> v, Some.(_) -> 9, None -> 7',ctor))).main(),want);
  for(const ctor of ['Result.ok(42)','Result.err(42)']){
    const arms='Ok.(42 -> @v) -> v, Err.(42 -> @e) -> e, Ok.(_) -> 9, Err.(_) -> 7';
    assert.equal((await load(src(arms,ctor,'Result<int,int>'))).main(),42n);
  }
});
test('constrained scalar arms do not establish coverage or leak lexical bindings',()=>{
  const src=arms=>'fnc pick(Option<int> x): int { return match<int> x over '+arms+' end; } pub fnc main(): int { return pick(Option.some(42)); }';
  for(const arms of [
    'Some.(42 -> v) -> v, None -> 7',
    'Some.(_) -> 9, Some.(42 -> v) -> v, None -> 7',
    'Some.(42 -> v) -> v, Some.(42 -> w) -> w, Some.(_) -> 9, None -> 7',
    'Some.(42 -> v) -> v, Some.(_) -> v, None -> 7',
    'Some.(42 -> mut v) -> v, Some.(_) -> 9, None -> 7',
    'Some.(x -> v) -> v, Some.(_) -> 9, None -> 7',
    'Some.(42 -> x) -> x, Some.(_) -> 9, None -> 7'
  ])assert.throws(()=>compileProgramV2(src(arms)),/error:/i,arms);
});

test('runtime lexical payload comparisons preserve source priority and conditional coverage',async()=>{
  const vals=[-9223372036854775808n,-1n,0n,1n,42n,9223372036854775807n];
  for(const [first,second] of [
    ['Some.(expected -> @v) -> 11','Some.(42 -> v) -> 22'],
    ['Some.(42 -> v) -> 22','Some of expected as @v -> 11'],
    ['Some.(expected) -> 11','Some.(42) -> 22'],
    ['Some of expected as v -> 11','Some.(42) -> 22']
  ]){
    const src='fnc pick(Option<int> x,int expected): int { return match<int> x over '+first+', '+second+', Some.(_) -> 33, None -> 44 end; } pub fnc some_case(int n,int expected): int {return pick(Option.some(n),expected);} pub fnc none_case(int expected): int {return pick(Option.none(),expected);}';
    const ns=await load(src);
    for(const e of vals){
      for(const n of vals){
        const want=first.includes('expected')?(n===e?11n:n===42n?22n:33n):(n===42n?22n:n===e?11n:33n);
        assert.equal(ns.some_case(n,e),want,first+' / '+n+' / '+e);
      }
      assert.equal(ns.none_case(e),44n);
    }
  }
  const ns=await load('pub fnc main(int n): int { const int expected = n; return match<int> Option.some(42) over Some.(expected -> @v) -> v, Some.(_) -> 9, None -> 7 end; }');
  assert.equal(ns.main(42n),42n);
  assert.equal(ns.main(41n),9n);
});
test('runtime comparison operand is not a new binder or a general expression',()=>{
  for(const arms of [
    'Some.(missing -> v) -> v, Some.(_) -> 0, None -> 0',
    'Some.(x -> v) -> v, Some.(_) -> 0, None -> 0',
    'Some.(v -> v) -> v, Some.(_) -> 0, None -> 0',
    'Some.(expected -> v) -> v, None -> 0',
    'Some.(_) -> 0, Some.(expected -> v) -> v, None -> 0',
    'Some.(expected -> v) -> v, Some.(_) -> v, None -> 0',
    'Some.(expected + 1 -> v) -> v, Some.(_) -> 0, None -> 0',
    'Some.(answer() -> v) -> v, Some.(_) -> 0, None -> 0'
  ]){
    const src='fnc pick(Option<int> x,int expected): int {return match<int> x over '+arms+' end;} pub fnc main():int {return pick(Option.some(42),42);}';
    assert.throws(()=>compileProgramV2(src),/error:/i,arms);
  }
});

test('file-scope variant Pattern constants and membership execute without runtime descriptors',async()=>{
  const p='Pattern @SP = on Some; Pattern @NP = on None; Pattern @ST = is Some; Pattern @NT = is None; ';
  const src=(decl,arms)=>decl+' fnc pick(Option<int> x): int {return match<int> x over '+arms+' end;} pub fnc some_case(int n):int{return pick(Option.some(n));} pub fnc none_case():int{return pick(Option.none());}';
  for(const [decl,arms,w1,w2] of [
    [p,'SP -> 1; NP -> 0;',1n,0n],
    [p,'ST -> 1, NT -> 0',1n,0n],
    [p,'on SP -> 1, on NP -> 0',1n,0n],
    [p,'is Some -> 1, is None -> 0',1n,0n],
    [p,'on Some -> 1, on None -> 0',1n,0n],
    [p,'in [SP, NP] -> 1',1n,1n],
    [p,'is in [ST, NT] -> 1',1n,1n],
    [p+'const Pattern[] Both = [SP, NP];','in Both -> 1',1n,1n],
    [p+'const Pattern[] Both = [ST, NT];','is in Both -> 1',1n,1n],
    [p,'in [SP, NT] -> 1',1n,1n],
    [p,'Some.(42 -> @v) -> v, SP -> 1, NP -> 0',null,0n]
  ]){
    const ns=await load(src(decl,arms));
    for(const n of [-9223372036854775808n,-1n,0n,42n,9223372036854775807n])
      assert.equal(ns.some_case(n),w1===null?(n===42n?42n:1n):w1,arms);
    assert.equal(ns.none_case(),w2,arms);
  }
});
test('variant Pattern constants reject overlap, incompatible domain and runtime escape',()=>{
  const p='Pattern @SP = on Some; Pattern @NP = on None; Pattern @ST = is Some; Pattern @NT = is None; ';
  const src=(decl,arms)=>decl+' fnc pick(Option<int> x): int {return match<int> x over '+arms+' end;} pub fnc main():int{return pick(Option.some(42));}';
  for(const [decl,arms] of [
    [p,'ST -> 1, SP -> 0, NP -> 0'],[p,'is in [ST,NP] -> 1'],
    [p,'SP -> 1'],[p,'SP -> 1, on _ -> 0'],[p,'Missing -> 1, NP -> 0'],
    [p,'is ST -> 1, NP -> 0'],[p,'in [SP,ST,NP] -> 1'],[p,'SP -> SP, NP -> 0'],
    ['const Pattern P = on Ok;','P -> 1, on Err -> 0']
  ])assert.throws(()=>compileProgramV2(src(decl,arms)),/error:/i,arms);
});

test('mixed-family Pattern collections specialize to the checked nominal subject',async()=>{
  const p='Pattern @SP = on Some; Pattern @NP = on None; Pattern @ST = is Some; Pattern @NT = is None; Pattern @OP = on Ok; Pattern @EP = on Err; Pattern @OT = is Ok; Pattern @ET = is Err; ';
  const opt=arms=>p+' fnc pick(Option<int> x): int {return match<int> x over '+arms+' end;} pub fnc positive(int n):int{return pick(Option.some(n));} pub fnc negative(int n):int{return pick(Option.none());}';
  const res=arms=>p+' fnc pick(Result<int,int> x): int {return match<int> x over '+arms+' end;} pub fnc positive(int n):int{return pick(Result.ok(n));} pub fnc negative(int n):int{return pick(Result.err(n));}';
  for(const make of [opt,res])for(const [arms,w1,w2] of [
    ['in [SP, OP] -> 1, in [NP, EP] -> 0',1n,0n],
    ['is in [ST, OT] -> 1, is in [NT, ET] -> 0',1n,0n],
    ['in [SP, OT] -> 1, in [NT, EP] -> 0',1n,0n],
    ['in [SP, OP, NP, EP] -> 7',7n,7n],
    ['in [EP, NP] -> 0, in [OP, SP] -> 1',1n,0n]
  ]){
    const ns=await load(make(arms));
    for(const n of [-9223372036854775808n,-1n,0n,42n,9223372036854775807n]){
      assert.equal(ns.positive(n),w1,arms);
      assert.equal(ns.negative(n),w2,arms);
    }
  }
  for(const [make,arms] of [
    [opt,'OP -> 1, EP -> 0, SP -> 1, NP -> 0'],
    [opt,'in [SP, OP] -> 1'],[res,'in [SP, OP] -> 1'],
    [opt,'in [SP, OP] -> 1, in [SP, EP, NP] -> 0'],
    [opt,'is in [ST, OP] -> 1, is in [NT, ET] -> 0'],
    [opt,'in [SP, OP] -> 1, EP -> 0, NP -> 0']
  ])assert.throws(()=>compileProgramV2(make(arms)),/error:/i,arms);
});

test('overlap is checked after nominal family specialization',async()=>{
  const p='Pattern @SP = on Some; Pattern @NP = on None; Pattern @OP = on Ok; Pattern @EP = on Err; Pattern @ST = is Some; Pattern @OT = is Ok; ';
  const make=(domain,arms)=>p+' fnc pick('+(domain==='option'?'Option<int>':'Result<int,int>')+' x): int {return match<int> x over '+arms+' end;} pub fnc positive(int n):int{return pick('+(domain==='option'?'Option.some(n)':'Result.ok(n)')+');} pub fnc negative(int n):int{return pick('+(domain==='option'?'Option.none()':'Result.err(n)')+');}';
  for(const [domain,a,b,x,y] of [['option','SP','NP','OP','EP'],['result','OP','EP','SP','NP']])
    for(const foreign of [x,y])for(const reverse of [false,true]){
      const aa='in ['+a+','+foreign+'] -> 1',bb='in ['+b+','+foreign+'] -> 0';
      const ns=await load(make(domain,reverse?bb+', '+aa:aa+', '+bb));
      for(const n of [-9223372036854775808n,-1n,0n,42n,9223372036854775807n]){
        assert.equal(ns.positive(n),1n);assert.equal(ns.negative(n),0n);
      }
    }
  for(const [domain,arms] of [
    ['option','in [SP, OP] -> 1, in [SP, NP, EP] -> 0'],
    ['result','in [SP, OP] -> 1, in [NP, OP, EP] -> 0'],
    ['option','SP -> 1, ST -> 2, NP -> 0'],
    ['option','SP -> 1, Some.(42 -> v) -> v, NP -> 0'],
    ['option','Some.(42 -> v) -> v, Some.(42 -> w) -> w, SP -> 1, NP -> 0'],
    ['option','in [SP, OP] -> 1'],
    ['option','in [SP, OP] -> 1, EP -> 0, NP -> 0'],
    ['result','is in [OT,SP] -> 1, EP -> 0']
  ])assert.throws(()=>compileProgramV2(make(domain,arms)),/error:/i,arms);
});

test('automatic core Pattern names remain compile-time and specialize by subject family',async()=>{
  const make=(domain,arms,decl='')=>decl+' fnc pick('+(domain==='option'?'Option<int>':'Result<int,int>')+' x): int {return match<int> x over '+arms+' end;} pub fnc positive(int n):int{return pick('+(domain==='option'?'Option.some(n)':'Result.ok(n)')+');} pub fnc negative(int n):int{return pick('+(domain==='option'?'Option.none()':'Result.err(n)')+');}';
  for(const [domain,a,b,x,y] of [['option','SomePattern','NonePattern','OkPattern','ErrPattern'],['result','OkPattern','ErrPattern','SomePattern','NonePattern']]){
    const cases=[
      [a+' -> 1; '+b+' -> 0;',''],
      ['on '+a+' -> 1, on '+b+' -> 0',''],
      [a.replace('Pattern','Type')+' -> 1, '+b.replace('Pattern','Type')+' -> 0',''],
      ['in ['+a+','+x+'] -> 1, in ['+b+','+x+'] -> 0',''],
      ['is in ['+a.replace('Pattern','Type')+','+x.replace('Pattern','Type')+'] -> 1, is in ['+b.replace('Pattern','Type')+','+y.replace('Pattern','Type')+'] -> 0',''],
      ['in Present -> 1, in Absent -> 0','const Pattern[] Present = [SomePattern, OkPattern]; const Pattern[] Absent = [NonePattern, ErrPattern];']
    ];
    for(const [arms,decl] of cases){
      const ns=await load(make(domain,arms,decl));
      for(const n of [-9223372036854775808n,-1n,0n,42n,9223372036854775807n]){
        assert.equal(ns.positive(n),1n,arms);assert.equal(ns.negative(n),0n,arms);
      }
    }
  }
  const shadow=await load(make('option','SomePattern -> 0, NonePattern -> 1','Pattern @SomePattern = on None; Pattern @NonePattern = on Some;'));
  assert.equal(shadow.positive(42n),1n);assert.equal(shadow.negative(42n),0n);
  const ordinary=await load('pub fnc main(int SomePattern):int{return SomePattern;}');
  assert.equal(ordinary.main(42n),42n);
  for(const src of [
    make('option','SomePattern -> 1, SomeType -> 2, NonePattern -> 0'),
    make('option','is in [SomeType,NonePattern] -> 1'),
    make('option','SomePattern -> 1'),
    make('option','OkPattern -> 1, ErrPattern -> 0'),
    make('option','SomePattern -> SomePattern, NonePattern -> 0'),
    'fnc pick(Option<int> x,int SomePattern):int{return match<int> x over SomePattern -> 1, NonePattern -> 0 end;} pub fnc main():int{return pick(Option.some(42),0);}'
  ])assert.throws(()=>compileProgramV2(src),/error:/i,src);
});

// Cross-backend candidate: exact i64 equality and semantic coverage of distinct slots.
test('direct descriptors retain i64 width and prove coverage by predicate, not slot identity',async()=>{
  for(const src of ["const Pattern[] ps = [on 1,on 4294967297]; fnc classify(int x): int { return match<int> x over ps[0] -> 0, ps[1] -> 42, _ -> 0 end; } pub fnc main(): int { return classify(4294967297); }","const Pattern[] ps = [on 1,on 4294967297]; fnc classify(int x): int { return match<int> x over ps[0] -> 42, ps[1] -> 0, _ -> 0 end; } pub fnc main(): int { return classify(1); }"]) assert.equal((await load(src)).main(),42n,src);
  for(const src of ["const Pattern[] ps = [on 5,on 5]; fnc classify(int x): int { return match<int> x over ps[0] -> 42, ps[1] -> 0, _ -> 0 end; } pub fnc main(): int { return classify(5); }","const Pattern[] ps = [on 5,on 7]; fnc classify(int x): int { return match<int> x over ps[0] -> 42, ps[1] -> 0 end; } pub fnc main(): int { return classify(5); }"]) assert.throws(()=>compileProgramV2(src),/error:/i,src);
});
