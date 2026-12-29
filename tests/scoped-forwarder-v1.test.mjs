import test from 'node:test';
import assert from 'node:assert/strict';
import {compileProgramV2 as compile, compileToProgramIRV2 as ir} from '../src/program-v2.mjs';

const alias='type Unary = (int). => int; ';
const forward='fnc apply_one(f: Unary, x: int): int {return f(x);} ';
const funcs='fnc inc(int x):int{return x+1;} fnc sub(int x,int y):int{return x-y;} ';
const main=body=>'pub fnc main():int{'+body+'}';
const src=(body,extra='')=>alias+funcs+forward+extra+main(body);
const reject=source=>assert.throws(()=>compile(source),e=>e.name==='ProgramCompileError',source);

test('private callback forwarding lowers to the checked direct invocation',()=>{
  const direct=ir(funcs+main('return inc(sub(47,6));'));
  for(const cb of ['inc','inc::ref']){
    assert.deepEqual(ir(src('return apply_one('+cb+',sub(47,6));')),direct);
  }
  assert.deepEqual(ir(src('const f=sub::partial ::,6;return apply_one(f::ref,47);')),
    ir(funcs+main('return sub(47,6);')));
});

test('expected unary type selects one overload only within callback context',()=>{
  const overload='fnc inc(int x,int y):int{return x-y;} ';
  assert.deepEqual(ir(src('return apply_one(inc::ref,41);',overload)),
    ir(funcs+overload+main('return inc(41);')));
  reject(src('const f=inc::ref;return 0;',overload));
  reject(src('const sig=inc::signature!;return 0;',overload));
});

test('metadata binding is validated before dead value elimination',()=>{
  assert.deepEqual(ir(funcs+main('const sig=sub::signature!;return 42;')),ir(funcs+main('return 42;')));
  for(const bad of ['const s=missing::signature!;return 42;',
    'const s=sub::signature!;return s;', 'const s=sub::signature!;return s();',
    'const s=sub::signature!;const s=1;return s;', 'const s=sub::signature::ref;return 42;',
    'const s=sub::signature 1;return 42;'])reject(funcs+main(bad));
});

test('reject unsupported ABI, escaping or impure forwarders and invalid targets',()=>{
  for(const header of ['pub '+forward,forward.replace('f(x)','x'),forward.replace('f(x)','f(x,x)'),
    forward.replace('f(x)','f'),forward.replace(': int {',': int throws(Error) {')])
    reject(alias+header+main('return 42;'));
  for(const cb of ['sub','sub::ref','missing::ref','inc ::ref','inc::ref!','inc::ref()',
    'inc::arity::ref','apply_one::ref','42'])reject(src('return apply_one('+cb+',41);'));
  reject(src('const apply_one=inc::ref;return apply_one(inc,41);'));
  reject(src('return apply_one(inc::ref,41);').replace('=>','= >'));
});

test('nested forwarding preserves arithmetic and argument order',()=>{
  assert.deepEqual(ir(src('return apply_one(inc::ref,41)+1;')),ir(funcs+main('return inc(41)+1;')));
  assert.deepEqual(ir(src('return sub(50,apply_one(inc,7));')),ir(funcs+main('return sub(50,inc(7));')));
});

test('unary aliases share the scalar alias budget',()=>{
  const declarations=Array.from({length:129},(_,i)=>'type U'+i+' = (int). => int;');
  compile(declarations.slice(0,128).join(' ')+main('return 42;'));
  reject(declarations.join(' ')+main('return 42;'));
});

const repeated=(expr,body,extra='')=>alias+funcs+forward.replace('f(x)',expr)+extra+main(body);
async function execute(source){
  const module=await import('data:text/javascript;base64,'+Buffer.from(compile(source)).toString('base64'));
  return module.main();
}
test('repeated and nested callbacks are hygienic and preserve operand order',async()=>{
  for(const [expr,value] of [['f(x)+f(x)',82n],['f(f(x))',42n],['f(x+1)-f(x)',1n],
      ['f(x)*2-x',42n],['f(-x)',-39n],['f(2)',3n]]){
    assert.equal(await execute(repeated(expr,'const x=40;return apply_one(inc::ref,x);',
      'fnc f(int x):int{return 0;}')),value);
  }
});
test('input evaluation occurs once before callbacks, including unused or trapping input',async()=>{
  const source=repeated('f(x)+f(x)','return apply_one(inc,sub(42,2));');
  assert.deepEqual(ir(source),ir(funcs+main('const input=sub(42,2);return inc(input)+inc(input);')));
  const max='9223372036854775807';
  await assert.rejects(execute(repeated('f(2)','return apply_one(inc,inc('+max+'));')),/overflow/i);
  await assert.rejects(execute(repeated('f(x)*0','return apply_one(inc,'+max+');')),/overflow/i);
});
test('fresh fieldless methods accept callback results as arguments',async()=>{
  assert.equal(await execute(repeated('f(f(x))','return new Ops().add(apply_one(inc,39));',
    'define class Ops as pub add(int x):int{return x+1;} end ')),42n);
});
test('closed callback bodies reject free variables, effects, escapes and excessive nesting',()=>{
  for(const expr of ['f(x)+outside','f(x)+inc(x)','f(x)+f','f(x)+f(x,x)','f('.repeat(66)+'x'+')'.repeat(66)])
    reject(repeated(expr,'return 42;'));
});
test('caller captures are independent of the repeated input binding',async()=>{
  const body='const x=5;const minus=sub::partial ::,x;return apply_one(minus::ref,7);';
  assert.equal(await execute(repeated('f(x)+f(x)',body)),4n);
  const ops='define class Ops as pub reflect(int x):int{return 47-x;} end ';
  assert.equal(await execute(repeated('f(f(x))','const o=new Ops();return apply_one(o.reflect::ref,42);',ops)),42n);
});
