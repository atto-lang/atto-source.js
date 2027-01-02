import test from 'node:test';
import assert from 'node:assert/strict';
import {
  compileProgramV2,compileToProgramIRV2,compileProgramIRV2
} from '../src/program-v2.mjs';

let serial=0;
const importEsm=esm=>import('data:text/javascript;charset=utf-8,'+
  encodeURIComponent(esm)+'#out-of-line-'+serial++);
const load=source=>importEsm(compileProgramV2(source));
const file=(...lines)=>lines.join('\n');
const X='pub define class X as end';

test('every receiver spelling attaches a method, in both parameter orders',async()=>{
  for(const receiver of ['X self','X','X _','self: X'])
    for(const params of ['int a, bool b','a: int, b: bool','int a, b: bool','a: int, bool b']){
      const source=file(X,`pub mtd (${receiver}) pick(${params}): int { return a; }`,
        'pub fnc main(): int { val x = new X(); return x.pick(42, true); }');
      const mod=await load(source);
      assert.equal(mod.main(),42n,source);
      assert.equal(new mod.X().pick(7n,false),7n,source);
    }
});

test('an out-of-line method lowers to the same IR as an inline one',()=>{
  const main='pub fnc main(): int { val x = new X(); return x.f(42); }';
  const inline=file('pub define class X as','  pub mtd f(int a): int { return a; }','end',main);
  const after=file(X,'pub mtd (X self) f(int a): int { return a; }',main);
  const before=file(main,'pub mtd (X self) f(int a): int { return a; }',X);
  assert.deepEqual(compileToProgramIRV2(after),compileToProgramIRV2(inline));
  assert.deepEqual(compileToProgramIRV2(before),compileToProgramIRV2(inline));
});

test('visibility is that of the out-of-line declaration',async()=>{
  for(const word of ['','private ']){
    const source=file(X,word+'mtd (X self) f(int a): int { return a; }');
    assert.equal(compileToProgramIRV2(source).classes[0].methods[0].pub,false);
    assert.throws(()=>compileProgramV2(source+
      '\npub fnc main(): int { val x = new X(); return x.f(1); }'),/public scalar method|private method/);
  }
});

test('a method slot is name plus arity across both declaration forms',async()=>{
  const mod=await load(file('pub define class X as','  pub mtd f(int a): int { return a; }','end',
    'pub mtd (X self) f(int a, int b): int { return a + b; }'));
  assert.equal(new mod.X().f(1n),1n);
  assert.equal(new mod.X().f(1n,2n),3n);
  assert.throws(()=>compileProgramV2(file('define class X as','  pub mtd f(int a): int { return a; }','end',
    'pub mtd (X self) f(b: bool): int { return 1; }')),/duplicate method name\/arity X\.f\/1/);
  assert.throws(()=>compileProgramV2(file(X,'pub mtd (X self) f(int a): int { return a; }',
    'pub mtd (X self) f(a: int): int { return a; }')),/duplicate method name\/arity X\.f\/1/);
});

test('an out-of-line method satisfies an interface',()=>{
  const contract=file('define interface HasF as','  f(int a): int;','end');
  const cls='define class X implements HasF as end';
  assert.throws(()=>compileProgramV2(file(contract,cls)));
  compileProgramV2(file(contract,cls,'pub mtd (X self) f(int a): int { return a; }'));
});

test('malformed receivers fail closed',()=>{
  const cases=[
    ['pub mtd (Y self) f(int a): int { return a; }',/unknown class Y/],
    ['pub mtd (mut X) f(int a): int { return a; }',/expected self/],
    ['pub mtd (mut) f(int a): int { return a; }',/./],
    ['pub mtd (X self) f(self, int a): int { return a; }',/receiver is already declared/],
    ['pub mtd (X self) mtd f(int a): int { return a; }',/DUPLICATE_METHOD_INTRODUCER/],
    ['pub mtd (X other) f(int a): int { return a; }',/expected \)/],
    ['pub mtd () f(int a): int { return a; }',/./],
    ['pub mtd (X self',/expected \)/],
    ['pub mtd (X self) f',/expected \(/],
    ['pub mtd (',/./]
  ];
  for(const [line,pattern] of cases)
    assert.throws(()=>compileProgramV2(file(X,line)),error=>{
      assert(!(error instanceof TypeError),line+': '+error.stack);
      assert.match(error.message,pattern,line);return true;
    });
});

const V='pub mtd (X self) v(int a, bool b): void { return; }';
const main=body=>`pub fnc main(): int { ${body} }`;

test('a void method call is a statement and keeps its arguments evaluated in order',async()=>{
  const source=file(X,V,'pub mtd (X self) f(int a): int { return a; }',
    main('val x = new X(); x.v(1, true); const y = x.f(40); x.v(b = false, a = y); return y + 2;'));
  assert.equal((await load(source)).main(),42n);
  const ir=compileToProgramIRV2(source);
  assert.equal(ir.functions[0].body.kind,'seqVoidCall');
  assert.equal(ir.functions[0].body.call.kind,'methodCall');
  assert.equal((await importEsm(compileProgramIRV2(JSON.parse(JSON.stringify(ir))))).main(),42n);
  const trap=await load(file(X,V,'fnc bad(int a): int { return Integer.div_trunc(1, a); }',
    main('val x = new X(); x.v(bad(0), true); return 42;')));
  assert.throws(()=>trap.main(),/DIVISION_BY_ZERO/);
});

test('void method statements stay checked',()=>{
  const cases=[
    ['return x.v(1, true);',/./],
    ['const y = x.v(1, true); return 1;',/./],
    ['x.v(1); return 1;',/method arity mismatch/],
    ['x.v(true, 1); return 1;',/./],
    ['x.zz(1); return 1;',/unknown method X\.zz/],
    ['x.f(1); return 1;',/VOID_STATEMENT_REQUIRES_VOID_RETURN/],
    ['x.p(1); return 1;',/private method call/],
    ['z.v(1, true); return 1;',/VOID_STATEMENT_DIRECT_CALL_REQUIRED/]
  ];
  const head=file(X,V,'pub mtd (X self) f(int a): int { return a; }',
    'mtd (X self) p(int a): void { return; }');
  for(const [body,pattern] of cases)
    assert.throws(()=>compileProgramV2(file(head,main('val x = new X(); '+body))),pattern,body);
});

test('serialized IR cannot use a void method as a value',()=>{
  const ir=compileToProgramIRV2(file(X,V,main('val x = new X(); x.v(1, true); return 42;')));
  const asValue=structuredClone(ir);
  asValue.functions[0].body=asValue.functions[0].body.call;
  assert.throws(()=>compileProgramIRV2(asValue),/void method cannot be used as expression/);
  const intCall=structuredClone(ir);
  intCall.functions[0].body.call={kind:'int',value:'1'};
  assert.throws(()=>compileProgramIRV2(intCall),/void-call sequence requires a direct call/);
});

const COUNTER='define class Counter as let int count = 2; end';
const ADD='add(int by): int { set self.count <- self.count + by; return self.count; }';
const GET='pub mtd (self: Counter) get(): int { return self.count; }';
const counter=(...lines)=>file(COUNTER,...lines);

test('a method outside its class writes fields through a mut receiver, in both parameter orders',async()=>{
  for(const receiver of ['mut self: Counter','mut Counter self','Counter'])
    for(const params of ['int by, bool twice','by: int, twice: bool','int by, twice: bool'])
      for(const write of ['set self.count <- ','set self.count = ','self.count = ']){
        const method=`pub mtd (${receiver}) add(${params}): int { ${write}self.count + (if twice then by * 2 else by fi); return self.count; }`;
        const source=main('val c = new Counter(); const a = c.add(5, false); return c.add(a, true) * 2;');
        for(const lines of [[COUNTER,method,source],[method,source,COUNTER]])
          assert.equal((await load(file(...lines))).main(),42n,lines.join('\n'));
      }
});

test('fields, arguments and results keep their source order',async()=>{
  const run=async(body,...methods)=>(await load(counter('pub mtd (mut self: Counter) '+ADD,GET,...methods,main(body)))).main();
  const start='val c = new Counter(); ';
  assert.equal(await run(start+'const a = c.add(30); const b = c.add(10); return c.get();'),42n);
  assert.equal(await run(start+'val d = new Counter(); const a = c.add(8); const b = d.add(50); return c.get() * 100 + d.get();'),1052n);
  // The left side reads the field before the right side writes it, and the other way round.
  assert.equal(await run(start+'return c.get() * 100 + c.add(1);'),203n);
  assert.equal(await run(start+'return c.add(1) * 100 + c.get();'),303n);
  const zero='pub mtd (mut self: Counter) zero(int a, int b): void { set self.count <- a; set self.count <- self.count - b; }';
  assert.equal(await run(start+'c.zero(50, 8); return c.get();',zero),42n);
  assert.equal(await run(start+'c.zero(50, 9); const a = c.add(1); return a;',zero),42n);
  // An argument that the method ignores, and an update that nobody reads, still trap.
  const skip='pub mtd (mut self: Counter) skip(int a): int { set self.count <- 1; return self.count; }';
  await assert.rejects(run(start+'return c.skip(9223372036854775807 + 1);',skip),/overflow/i);
  await assert.rejects(run(start+'const a = c.add(9223372036854775807); return 0;'),/overflow/i);
});

test('the receiver decides what a method may write and who may call it',()=>{
  const call=' return c.add(40);';
  const refuse=(pattern,...lines)=>assert.throws(()=>compileProgramV2(file(...lines)),pattern,lines.join('\n'));
  for(const receiver of ['self: Counter','Counter self'])
    refuse(/E_RECEIVER_READONLY/,COUNTER,`pub mtd (${receiver}) ${ADD}`,main('val c = new Counter();'+call));
  // The write is found in a method that nobody calls too.
  refuse(/E_RECEIVER_READONLY/,COUNTER,'pub mtd (self: Counter) '+ADD,'pub mtd (mut self: Counter) two(): int { return 2; }',main('return 1;'));
  for(const receiver of ['mut self: Counter','Counter'])
    refuse(/write requires mutable receiver/,COUNTER,`pub mtd (${receiver}) ${ADD}`,main('const c = new Counter();'+call));
  // A mut receiver needs a writable object even when the body writes nothing.
  refuse(/write requires mutable receiver/,COUNTER,'pub mtd (mut self: Counter) two(): int { return 2; }',main('const c = new Counter(); return c.two();'));
  const box='define class Box as end',pick='pub mtd (mut self: Box) pick(a: int, int b): int { return a - b; }';
  refuse(/write requires mutable receiver/,box,pick,main('const x = new Box(); return x.pick(50, 8);'));
  refuse(/private method call/,COUNTER,'mtd (mut self: Counter) '+ADD,main('val c = new Counter();'+call));
  refuse(/duplicate method name\/arity Counter\.add\/1/,COUNTER,'pub mtd (self: Counter) add(int by): int { return by; }',
    'pub mtd (mut self: Counter) add(by: int): int { set self.count <- by; return by; }',main('return 1;'));
  refuse(/undeclared field/,COUNTER,'pub mtd (mut self: Counter) bad(): int { set self.other <- 1; return 1; }',main('return 1;'));
  refuse(/unresolved identifier/,COUNTER,'pub mtd (mut self: Counter) bad(): int { set self.count <- other; return 1; }',main('return 1;'));
  refuse(/expected int/,COUNTER,'pub mtd (mut self: Counter) bad(bool on): int { set self.count <- on; return 1; }',main('return 1;'));
  refuse(/must be used/,COUNTER,'pub mtd (mut self: Counter) '+ADD,main('val c = new Counter(); c.add(1); return 1;'));
});

test('a mut receiver works on a class without fields, and a reader on a class with one',async()=>{
  const box=file('define class Box as end','pub mtd (mut self: Box) pick(a: int, int b): int { return a - b; }');
  assert.equal((await load(file(box,main('val x = new Box(); return x.pick(50, 8);')))).main(),42n);
  assert.equal((await load(counter(GET,main('val c = new Counter(); return c.get() * 21;')))).main(),42n);
});

test('methods in the class and outside it share the fields',async()=>{
  const source=file('define class Pair as','  private let int left = 1;','  private let int right = 2;',
    '  pub mtd grow(int by): int { set self.left <- self.left + by; return self.right; }','end',
    'pub mtd (mut self: Pair) swap(): void { set self.right <- self.left; return; }',
    'pub mtd (Pair self) get_right(): int { return self.right; }',
    main('val p = new Pair(); const a = p.grow(39); p.swap(); return p.get_right() + a;'));
  assert.equal((await load(source)).main(),42n);
});

test('val mut makes the same object as val',()=>{
  const warnings=[],options={onWarning:w=>warnings.push(w.code)};
  for(const [head,body] of [
    [counter('pub mtd (mut self: Counter) grow(int by): void { set self.count <- self.count + by; }',GET),
      'val c = new Counter(); c.grow(40); return c.get();'],
    [file('define class Box as end','pub mtd (mut self: Box) pick(int a, int b): int { return a - b; }'),
      'val c = new Box(); return c.pick(50, 8);'],
    [file('define class Box as end','pub mtd (Box self) pick(int a): int { return a; }'),
      'val c = new Box(); return c.pick(42);']
  ]){
    const plain=compileToProgramIRV2(file(head,main(body)));
    assert.deepEqual(compileToProgramIRV2(file(head,main(body.replace('val c','val mut c'))),options),plain);
  }
  assert.deepEqual(warnings,['redundant_mut','redundant_mut','redundant_mut']);
});

const GROW='pub mtd (mut self: Counter) grow(int by): void { set self.count <- self.count + by; }';
const PUB_COUNTER='pub define class Counter as pub let int count = 2; let int step = 5; end';

test('a method outside its class writes fields of a pub class and pub fields',async()=>{
  for(const cls of ['pub define class Counter as let int count = 2; end',
    'define class Counter as pub let int count = 2; end',
    'pub define class Counter as private let int count = 2; end',PUB_COUNTER])
    for(const receiver of ['mut self: Counter','mut Counter self','Counter'])
      for(const params of ['int by, bool twice','by: int, twice: bool']){
        const source=file(cls,`pub mtd (${receiver}) add(${params}): int { set self.count <- self.count + (if twice then by * 2 else by fi); return self.count; }`,
          main('val c = new Counter(); const a = c.add(5, false); return c.add(a, true) * 2;'));
        assert.equal((await load(source)).main(),42n,source);
      }
});

test('the host gets real objects of a pub class',async()=>{
  const source=file(PUB_COUNTER,GROW,GET,'mtd (self: Counter) hidden(): int { return self.step; }',
    main('val c = new Counter(); c.grow(40); return c.get();'));
  const ir=compileToProgramIRV2(source);
  assert.deepEqual(ir.classes[0].fields,[{name:'count',pub:true,initial:'2'},{name:'step',pub:false,initial:'5'}]);
  const mod=await importEsm(compileProgramIRV2(JSON.parse(JSON.stringify(ir))));
  assert.equal(mod.main(),42n);
  const a=new mod.Counter(),b=new mod.Counter();
  a.grow(5n);
  assert.deepEqual([a.get(),a.count,b.get(),b.count],[7n,7n,2n,2n]);
  assert.equal(a.step,undefined);assert.equal(a.hidden,undefined);
  assert.throws(()=>{a.count=1n;},TypeError);
  assert.throws(()=>a.grow(1),TypeError);
  assert.throws(()=>mod.Counter.prototype.grow.call({},1n),/invalid Oreslang receiver/);
  // An overflow stops the write, and the object keeps its last value.
  assert.throws(()=>a.grow(9223372036854775807n),{code:'integer_overflow'});
  assert.equal(a.get(),7n);
});

test('a pub field can be read through the object, a private one cannot',async()=>{
  const body='val c = new Counter(); const a = c.count; c.grow(18); return a + c.count + c.count;';
  assert.equal((await load(file(PUB_COUNTER,GROW,main(body)))).main(),42n);
  assert.equal((await load(file('define class Box as pub let int size = 42; end',main('val b = new Box(); return b.size;')))).main(),42n);
  assert.throws(()=>compileProgramV2(file(PUB_COUNTER,GROW,main('val c = new Counter(); return c.step;'))),/E_RECEIVER_PRIVATE: private field step/);
  assert.throws(()=>compileProgramV2(counter(GROW,main('val c = new Counter(); return c.count;'))),/E_RECEIVER_PRIVATE: private field count/);
});

test('methods that write fields can be overloaded by their number of parameters',async()=>{
  const two='pub mtd (mut self: Counter) add(a: int, int b): int { return self.add(a) * 0 + self.add(b); }';
  const body='val c = new Counter(); const a = c.add(18); return c.add(20, 2);';
  for(const cls of [COUNTER,PUB_COUNTER]){
    assert.equal((await load(file(cls,'pub mtd (mut self: Counter) '+ADD,two,main(body)))).main(),42n);
    assert.equal((await load(file(cls.replace(/end$/,'pub mtd '+ADD+' end'),two,main(body)))).main(),42n);
    assert.throws(()=>compileProgramV2(file(cls,'pub mtd (mut self: Counter) '+ADD,two,
      main('val c = new Counter(); return c.add();'))),/E_RECEIVER_ARITY/);
    assert.throws(()=>compileProgramV2(file(cls,'pub mtd (mut self: Counter) '+ADD,two,
      main('val c = new Counter(); const f = c.add::ref; return f(1);'))),/E_RECEIVER_OVERLOAD/);
  }
});

test('methods call each other, and each call sees the writes before it',async()=>{
  for(const cls of [COUNTER,PUB_COUNTER]){
    const run=async(body,...methods)=>{
      const mod=await load(file(cls,GROW,GET,'pub mtd (mut self: Counter) '+ADD,...methods,main('val c = new Counter(); '+body)));
      return mod.main();
    };
    assert.equal(await run('return c.twice(20);','pub mtd (mut self: Counter) twice(int by): int { self.grow(by); self.grow(by); return self.count; }'),42n);
    // The left side is read before the call on the right writes.
    assert.equal(await run('return c.mix();','pub mtd (mut self: Counter) mix(): int { return self.count * 100 + self.add(1); }'),203n);
    assert.equal(await run('return c.mix();','pub mtd (mut self: Counter) mix(): int { return self.add(1) * 100 + self.count; }'),303n);
    // A private helper, a bool argument, and a call that only the chosen branch makes.
    const choose='mtd (self: Counter) pick(bool on, int a): int { return if on then a else self.count fi; }';
    assert.equal(await run('return c.both(40);',choose,'pub mtd (self: Counter) both(int a): int { return self.pick(a > 2, a) + self.pick(a > 100, a); }'),42n);
    assert.equal(await run('return c.safe(true);',choose,
      'pub mtd (self: Counter) safe(bool on): int { return if on then self.pick(on, 42) else self.pick(on, 9223372036854775807 + 1) fi; }'),42n);
  }
});

test('calls between methods keep the promise of the receiver',()=>{
  const refuse=(pattern,...lines)=>{for(const cls of [COUNTER,PUB_COUNTER])
    assert.throws(()=>compileProgramV2(file(cls,GROW,...lines)),pattern,lines.join('\n'));};
  const one=main('return 1;');
  refuse(/E_RECEIVER_READONLY: Counter\.sly calls grow/,'pub mtd (self: Counter) sly(): int { self.grow(1); return self.count; }',one);
  refuse(/E_RECEIVER_READONLY: Counter\.sly calls own/,'pub mtd (mut self: Counter) own(): int { return 1; }','pub mtd (self: Counter) sly(): int { return self.own(); }',one);
  refuse(/write requires mutable receiver/,'pub mtd (Counter) up(): int { self.grow(1); return self.count; }',main('const c = new Counter(); return c.up();'));
  refuse(/methods that call themselves/,'pub mtd (self: Counter) a(): int { return self.b(); }','pub mtd (self: Counter) b(): int { return self.a(); }',one);
  refuse(/an if value cannot call add/,'pub mtd (mut self: Counter) '+ADD,'pub mtd (mut self: Counter) maybe(bool on): int { return if on then self.add(1) else 0 fi; }',one);
  refuse(/the value of get must be used/,GET,'pub mtd (self: Counter) waste(): int { self.get(); return 1; }',one);
  refuse(/expected int/,'pub mtd (Counter) bad(): int { return self.grow(1); }',one);
  refuse(/wrong number of arguments for grow/,'pub mtd (Counter) bad(): int { self.grow(); return 1; }',one);
  refuse(/unknown method gone/,'pub mtd (Counter) bad(): int { self.gone(); return 1; }',one);
});

test('an object with fields is never made twice by accident',()=>{
  for(const body of ['return new Counter().get();','return if true then new Counter().get() else 1 fi;'])
    assert.throws(()=>compileProgramV2(file(PUB_COUNTER,GET,main(body))),/must be a local at the start of a function/);
});

test('serialized IR with stored fields stays closed',()=>{
  const ir=compileToProgramIRV2(file(PUB_COUNTER,GROW,GET,'pub mtd (Counter) up(): int { self.grow(1); return self.count; }',main('return 1;')));
  compileProgramIRV2(structuredClone(ir));
  for(const change of [
    c=>{c.fields=[];},
    c=>{c.fields[0].initial='9223372036854775808';},
    c=>{c.fields[1].name='count';},
    c=>{c.fields[0].name='get';},
    c=>{c.finalInt='other';},
    c=>{delete c.fields;},
    c=>{delete c.methods[0].steps;},
    c=>{c.methods[0].steps[0].field=2;},
    c=>{c.methods[0].steps[0].field=-0;},
    c=>{c.methods[0].steps[0].value={kind:'bool',value:true};},
    c=>{c.methods[0].steps[0].kind='other';},
    c=>{c.methods[2].steps[0].call={kind:'int',value:'1'};},
    c=>{c.methods[2].steps[0].call.methodIndex=1;c.methods[2].steps[0].call.args=[];},
    c=>{c.methods[2].steps[0].call.methodIndex=2;c.methods[2].steps[0].call.args=[];},
    c=>{c.methods[1].body={kind:'selfField'};},
    c=>{c.methods[1].body={kind:'selfField',field:7};}
  ]){
    const bad=structuredClone(ir);change(bad.classes[0]);
    assert.throws(()=>compileProgramIRV2(bad),{name:/Error$/},change.toString());
  }
  const made=structuredClone(ir);
  made.functions[0].body={kind:'methodCall',classIndex:0,methodIndex:1,receiver:{kind:'newClass',classIndex:0},args:[]};
  assert.throws(()=>compileProgramIRV2(made),/construction of a class with stored fields/);
});
