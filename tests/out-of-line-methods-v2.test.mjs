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
