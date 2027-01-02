// File-local modules: plain and dotted names, with an `as ... end` or a braced
// body (atto-spec import-selectors-v1).
import test from 'node:test';
import assert from 'node:assert/strict';
import {compile} from '../src/compiler.mjs';
import {compileProgramV2,compileToProgramIRV2,compileProgramIRV2} from '../src/program-v2.mjs';

const load=js=>import('data:text/javascript;base64,'+Buffer.from(js).toString('base64'));
const run=async source=>(await load(compileProgramV2(source))).main();
const rejected=(source,expected)=>assert.throws(()=>compileProgramV2(source),expected,source);

test('both body forms run for plain and dotted names',async()=>{
  for(const name of ['foo','foo.bar','foo.bar.baz','a.b.c.d.e.f.g.h'])
    for(const [open,close] of [['as','end'],['{','}'],['','end']])
      assert.equal(await run(`define module ${name} ${open}
        fnc one(): int { return 1; }
        pub fnc next(int n): int { return n + one(); }
      ${close}
      pub fnc main(): int { return ${name}.next(41); }`),42n,name+open);
});
test('a dotted name is one flat name and the longest one wins',async()=>{
  assert.equal(await run(`define module foo { pub fnc f(): int { return 1; } }
    define module foo.bar { pub fnc f(): int { return 10; } pub fnc baz(): int { return 100; } }
    define module foo.bar.baz as pub fnc f(): int { return 1000; } end
    define module foo_bar { pub fnc f(): int { return 10000; } }
    pub fnc main(): int { return foo.f() + foo.bar.f() + foo.bar.baz() + foo.bar.baz.f() + foo_bar.f(); }`),11111n);
});
test('a module is exported under its whole name',async()=>{
  const guest=await load(compileProgramV2('define module foo.bar { pub fnc f(): int { return 42; } fnc g(): int { return 1; } }'));
  assert.deepEqual(Object.keys(guest),['foo.bar']);
  assert.deepEqual(Object.keys(guest['foo.bar']),['f']);
  assert.equal(guest['foo.bar'].f(),42n);
});
test('a path and a local with the same first name are ambiguous',async()=>{
  const module='define module foo.bar { pub fnc f(): int { return 42; } } ';
  for(const body of ['fnc g(int foo): int { return foo.bar.f(); } pub fnc main(): int { return g(1); }',
    'pub fnc main(): int { const foo = 1; return foo.bar.f() + foo; }'])
    rejected(module+body,{code:'E_MODULE_PATH_AMBIGUOUS'});
  // A function that does not use the path keeps the name.
  assert.equal(await run(module+'fnc g(int foo): int { return foo; } pub fnc main(): int { return foo.bar.f() + g(0); }'),42n);
});
test('malformed modules and private calls are rejected',()=>{
  const main=' pub fnc main(): int { return 42; }',f='pub fnc f(): int { return 1; } ';
  rejected('define module a.b.c.d.e.f.g.h.i { '+f+'}'+main,{code:'E_SOURCE_LIMIT'});
  rejected(`define module a.b { ${f}} define module a.b as ${f}end`+main,/duplicate module/);
  rejected(`define module a.b as ${f}}`+main,/error:/);
  rejected(`define module a.b { ${f}end`+main,/error:/);
  rejected(`define module a.b as { ${f}} end`+main,/error:/);
  rejected('define module a. { '+f+'}'+main,/error:/);
  rejected('define module a.b { fnc f(): int { return 1; } } pub fnc main(): int { return a.b.f(); }',/private/);
});
test('reserved words never name a module',async()=>{
  const f='pub fnc f(): int { return 42; }',main=' pub fnc main(): int { return 42; }';
  for(const name of ['class','foo.class','class.foo','a.unless.b','shared']){
    rejected(`define module ${name} { ${f} }`+main,{code:'E_RESERVED'});
    assert.throws(()=>compile(`define module ${name} as ${f} end`),{code:'E_RESERVED'},name);
  }
  // The shared library has a module with this name.
  assert.equal(await run(`define module foo.sync { ${f} } pub fnc main(): int { return foo.sync.f(); }`),42n);
});
test('program IR accepts only well-formed module names',()=>{
  const ir=compileToProgramIRV2('define module a.b { pub fnc f(): int { return 1; } }');
  assert.deepEqual(ir.modules,['a.b']);
  for(const name of ['a.','.a','a..b','a b','a.1','a.b.c.d.e.f.g.h.i']) {
    const forged=structuredClone(ir);forged.modules=[name];forged.functions[0].module=name;
    assert.throws(()=>compileProgramIRV2(forged),/invalid module name/,name);
  }
});
test('the scalar compiler accepts one whole-file module in both forms',async()=>{
  const body='fnc one(): int { return 1; } pub fnc main(): int { return one() + 41; }';
  for(const name of ['foo','foo.bar.baz'])for(const [open,close] of [['as','end'],['{','}']])
    assert.equal((await load(compile(`define module ${name} ${open} ${body} ${close}`))).main(),42n);
  for(const source of [`define module foo.bar { ${body} end`,`define module foo.bar as ${body} }`,
    `define module foo. { ${body} }`,`define module a.b.c.d.e.f.g.h.i { ${body} }`])
    assert.throws(()=>compile(source),/error:/,source);
});
