import assert from 'node:assert/strict';
import {test} from 'node:test';
import {compileClosedMetadataScalar,lowerClosedMetadataScalarIR} from '../src/callable-metadata-closed-scalar-v1.mjs';
import {compileProgramV2} from '../src/program-v2.mjs';
const schema='@bind(int scale ?= 2, int bias ?= 1) fnc configured(int x) -> int { return scale*x+bias; }';
const src=(call,prefix='')=>schema+' fnc main() -> int { '+prefix+' return '+call+'; }';
const load=async s=>import('data:text/javascript;base64,'+Buffer.from(compileClosedMetadataScalar(s)).toString('base64'));
test('actual checked ESM static metadata, direct defaults and reusable aliases',async()=>{
  for(const [s,want] of [
    [src('configured::bind(bias=2,scale=4)(10)'),42n],
    [src('configured::(scale=4,bias=2)(10)'),42n],
    [src('configured(20)'),41n],
    [src('configured(10)+a(10)','const a = configured::(scale=4,bias=2);'),63n],
    [src('a(10)+a(20)+a(30)','const a = configured::();'),123n],
    [src('configured::(scale=1,bias=0)(-9223372036854775808)'),-(1n<<63n)],
    ['@bind(int bias) fnc f() -> int { return bias; } fnc main() -> int { return f::(bias=42)(); }',42n],
    ['@bind(int scale ?= 2,int bias) fnc f(int x,int y) -> int { return scale*x-y+bias; } fnc main() -> int { return f::(bias=5)(19,1); }',42n]
  ]){
    const mod=await load(s);assert.deepEqual(Object.keys(mod),['main']);assert.equal(mod.main(),want);
  }
  const a=src('configured::(scale=4,bias=2)(10)'),b=src('configured::bind(bias=2,scale=4)(10)');
  assert.equal(compileClosedMetadataScalar(a),compileClosedMetadataScalar(b));
  const ir=lowerClosedMetadataScalarIR(a);assert.equal(ir.functions.length,2);
  assert.deepEqual(ir.functions[0].params,['x']);assert.deepEqual(ir.functions[1].body.args,[{kind:'int',value:'10'}]);
  const overflow=await load(src('configured::(scale=2,bias=0)(9223372036854775807)'));
  assert.throws(()=>overflow.main(),e=>e.code==='integer_overflow');
  assert.throws(()=>compileProgramV2(a));
});
test('unsupported bindings, aliases, arity and effects fail before emission',()=>{
  for(const s of [
    src('configured::(scale=1,scale=2)(10)'),src('configured::(x=1)(10)'),src('configured::(scale=true)(10)'),
    src('configured::()(10,20)'),src('configured::()()'),src('configured::()(configured(10))'),
    src('configured(1)','const unused = configured::();'),src('a::()(1)','const a = configured::();'),
    src('a(1)','let a = configured::();'),src('1 |> configured()'),
    src('configured::(bias=9223372036854775808)(1)'),
    '@bind(int x ?= 1) fnc f(int x) -> int { return x; } fnc main() -> int { return f(1); }',
    '@bind(int bias) fnc f() -> int { return bias; } fnc main() -> int { return f(); }',
    src('configured(1)+'.repeat(8)+'configured(1)')
  ])assert.throws(()=>compileClosedMetadataScalar(s),undefined,s);
});

test('metadata lexer preserves leading trivia and bounds left-associated IR depth',async()=>{
  const a=src('configured::(scale=4,bias=2)(10)');
  const withTrivia='/* @not_an_annotation */\n // leading trivia\n '+a;
  assert.equal((await load(withTrivia)).main(),42n);
  assert.equal(compileClosedMetadataScalar(a),compileClosedMetadataScalar(withTrivia));
  assert.throws(()=>compileProgramV2(withTrivia));
  assert.throws(()=>compileClosedMetadataScalar('@'+a));
  const repeat=n=>'a(1)+'+'1+'.repeat(n)+'1';
  assert.doesNotThrow(()=>compileClosedMetadataScalar(src(repeat(20),'const a = configured::();')));
  assert.throws(()=>compileClosedMetadataScalar(src(repeat(32),'const a = configured::();')));
});
