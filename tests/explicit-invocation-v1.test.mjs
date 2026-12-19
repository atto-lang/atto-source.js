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
const markers=['.!','.do',' do!'];
for(const m of markers){
  test('identity with checked calls '+m,async()=>{
    for(const [a,b] of [['sub'+m+' 19, 5','sub(19,5)'],['get'+m,'get()'],
      ['sub.call'+m+' 19, 5','sub(19,5)'],['sub'+m+' 18+1, 5','sub(18+1,5)'],
      ['sub'+m+' (sub'+m+' 20,1), 5','sub(sub(20,1),5)']]){
      assert.deepEqual(ir(program('return '+a+';')),ir(program('return '+b+';')));
    }
    const cls='define class Calc as pub diff(int a,int b):int{return a-b;} end ';
    assert.equal(await run(cls+program('return new Calc().diff'+m+' 19, 5;')),14n);
    assert.equal(await run(program('return sub'+m+' copy! 19,5;')),14n);
  });
  test('specialization '+m,async()=>{
    for(const [slots,x] of [['::,5','19'],['19,::','5']]){
      const s=program('const f=sub.partial'+m+' '+slots+';return f'+m+' '+x+';');
      assert.deepEqual(ir(s),ir(program('return sub(19,5);')));
      assert.equal(await run(s),14n);
    }
    const s=program('const f=sub.curry'+m+';const g=f'+m+' 19;return g'+m+' 5;');
    assert.deepEqual(ir(s),ir(program('return sub(19,5);')));
    assert.equal(await run(s),14n);
  });
}
test('multiple ordered holes and runtime scalar capture',async()=>{
  const s='fnc digits(int a,int b,int c,int d):int{return a*1000+b*100+c*10+d;} '+
    'pub fnc main(int n):int{const f=digits.partial(::,n,::,4);return f(1,3);}';
  assert.equal(await run(s,2n),1234n);
  assert.equal(await run(s,9n),1934n);
});
test('pipeline consumes the completed call',async()=>{
  const s='fnc twice(int a):int{return a*2;} '+program('return sub do! 19,5 |> twice;');
  assert.equal(await run(s),28n);
});
for(const expr of ['sub.do(19,5)','sub.do.! 19,5','sub do ! 19,5','sub. ! 19,5',
  'sub.!19,5','sub do!19,5','sub! 19,5','sub.do 19','sub.! 19,5,0','sub(::,5)',
  'sub.do sub.do 20,1,5','sub.do 19,','sub do! ::,5','sub.partial(::,5)']){
  test('reject '+expr,()=>assert.throws(()=>compile(program('return '+expr+';'))));
}
for(const slots of ['::,::','1,5','::','::,5,::',': :,5',':::,5',':: + 1,5','(::),5',
  '::,pkg::x','::,imports::x','::,::x','::,x::','::,get()','::,b:5','::,sub(::,1)','::,']){
  test('no reinterpretation of '+slots,()=>assert.throws(()=>compile(program(
    'const f=sub.partial do! '+slots+';return f.do 19;'))));
}
for(const body of ['const f=sub.curry.do 1;return f(1);','const f=sub.curry();return f(19,5);',
  'const f=sub.curry();const g=f(19,5);return g(2);','const f=sub.curry();const f=f(19);return f(5);',
  'const f=sub.partial(::,5);return f;','const f=sub.partial(::,5);return f(1,2);',
  'const sub=sub.partial(::,5);return sub(1);']){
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
      const slots=digits.map((x,i)=>hole(x,i)?'::':x);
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
  assert.throws(()=>compile(program('return sub.partial(::,5);')),/E_PARTIAL_SLOT/);
  assert.throws(()=>compile(program('const f=sub.partial(::,::);return f(2);')),/E_STATIC_CALLABLE/);
  assert.throws(()=>compile(program('const f=sub.partial(::x,5);return f(2);')),/E_PARTIAL_SLOT/);
});
