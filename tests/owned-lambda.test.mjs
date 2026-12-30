import test from 'node:test';
import assert from 'node:assert/strict';
import {compileProgramV2 as compile,compileProgramIRV2 as emit,compileToProgramIRV2 as ir} from '../src/program-v2.mjs';
const alias='type Handler = (int). => int; ';
const factory='fnc make_adder(int offset): Handler {return |n| -> n + offset;} ';
const main=body=>'pub fnc main():int{'+body+'}';
const source=body=>alias+factory+main(body);
async function run(s){
  const code=compile(s);
  assert.equal(emit(JSON.parse(JSON.stringify(ir(s)))),code);
  return (await import('data:text/javascript;base64,'+Buffer.from(code).toString('base64'))).main();
}
test('immutable captures outlive the factory with distinct identities and lexical binding',async()=>{
  const src=source('const offset=40;const h=make_adder(1);const g=make_adder(offset);const a=h::ref;return h(a(g(0)));');
  for(const form of ['|n| ->','|n| : int ->','|n| => int ->'])
    assert.equal(await run(src.replace('|n| ->',form)),42n);
});
test('private unary callback parameters and composition preserve snapshots',async()=>{
  const twice='fnc twice(f: Handler,x: int):int{return f(f(x));} ';
  assert.equal(await run(alias+factory+twice+main('const h=make_adder(1);return twice(h,40);')),42n);
  assert.equal(await run(source('const h=make_adder(2);const g=h::and_then h;return g(38);')),42n);
});
test('unused snapshot and ignored argument retain eager checked evaluation',async()=>{
  const bad='9223372036854775807+1';
  await assert.rejects(run(source('const h=make_adder('+bad+');return 42;')),/OVERFLOW/);
  await assert.rejects(run(source('const h=make_adder(42);return h('+bad+');').replace('n + offset','offset')),/OVERFLOW/);
});
test('generated cleanup runs in reverse acquisition order on return and body failure',async()=>{
  for(const x of ['0','9223372036854775807']){
    const code=compile(source('const a=make_adder(1);const b=make_adder(2);return b(a('+x+'));'));
    const seen=[];
    const instrumented=code.replace(/finally\{_v(\d+)=0n;\}/g,(_,slot)=>
      'finally{_v'+slot+'=0n;events.push(['+slot+',_v'+slot+']);}');
    const m=await import('data:text/javascript;base64,'+Buffer.from('export const events=[];'+instrumented).toString('base64'));
    if(x==='0')assert.equal(m.main(),3n);
    else assert.throws(()=>m.main(),/OVERFLOW/);
    seen.push(...m.events);
    assert.deepEqual(seen,[[1,0n],[0,0n]]);
  }
});
test('reject forged slot access and wrong captured types at the IR boundary',()=>{
  const src=source('const h=make_adder(1);return h(41);');
  for(const change of [n=>n.init={kind:'bool',value:true},n=>n.body.slot=n.slot,
      n=>n.body.body.right.slot=999,n=>n.init={kind:'capture',slot:n.slot},n=>n.release=true]){
    const data=ir(src);change(data.functions[0].body);
    assert.throws(()=>emit(data),/program IR/);
  }
});
test('reject invalid factories before emission including unused definitions',()=>{
  const src=source('const h=make_adder(1);return h(41);');
  for(const bad of [src.replace('fnc make','pub fnc make'),src.replace('int offset','bool offset'),
    src.replace('n + offset','self.count'),src.replace('|n|','|offset|'),src.replace('h(41)','h'),
    src.replace('h(41)','h(true)'),src.replace('h(41)','h(1,2)'),src.replace('adder(1)','adder(false)'),
    src.replace('adder(1)','adder(1,2)'),src.replace('h(41)','h::ref'),src.replace('h(41)','h::ref!'),
    alias+factory.replace('n + offset','n + missing')+main('return 42;'),
    alias+factory+factory+main('return 42;')])
    assert.throws(()=>compile(bad),e=>e.name==='ProgramCompileError',bad);
});
test('fixed binding spellings do not change capture semantics',async()=>{
  for(const binding of ['val','const mut','@ mut','const']){
    const src=source(binding+' h=make_adder(2);return h(40);');
    assert.equal(await run(src),42n);
    assert.throws(()=>compile(src.replace('return h','h=make_adder(3);return h')));
  }
});

const affine='fnc make_scale(int scale,int offset,bool plus): Handler {'+
  'return |x| -> if plus then x * scale + offset else x * scale - offset fi;} ';
const mixed=body=>alias+affine+main(body);
test('mixed snapshots use formal slots and separate factory calls',async()=>{
  assert.equal(await run(mixed('const a=make_scale(2,offset:2,plus:true);'+
    'const b=make_scale(plus:false,offset:2,scale:2);const c=a::and_then b;return c(10);')),42n);
  assert.equal(await run(mixed('const h=make_scale(1,1,false);return h(9223372036854775807);')),9223372036854775806n);
});
test('different captures survive caller shadowing and repeated invocation',async()=>{
  const src=alias+'fnc weighted(int a,int b,int c,int d): Handler {'+
    'return |n| -> if n > a then b*n+c else d fi;} '+
    main('const a=40;const h=weighted(1,2,2,a);const b=100;const x=h(1);return h(x-20);');
  assert.equal(await run(src),42n);
});
test('partial initialization cleans up only evaluated operands in reverse source order',async()=>{
  const src=mixed('const h=make_scale(plus:true,offset:3,scale:9223372036854775807+1);return h(1);');
  const code=compile(src).replace(/finally\{_v(\d+)=(0n|false);\}/g,(_,slot,zero)=>
    'finally{events.push(['+slot+',_v'+slot+']);_v'+slot+'='+zero+';}');
  const m=await import('data:text/javascript;base64,'+Buffer.from('export const events=[];'+code).toString('base64'));
  assert.throws(()=>m.main(),/OVERFLOW/);
  assert.deepEqual(m.events,[[1,3n],[0,true]]);
});
test('mixed snapshot types, binding and inactive branches fail closed',()=>{
  const src=mixed('const h=make_scale(2,2,true);return h(20);');
  for(const args of ['2,2','2,2,1','true,2,true','scale:2,scale:2,plus:true',
      '2,x:2,plus:true','offset:2,2,true','2,scale:2,plus:true'])
    assert.throws(()=>compile(src.replace('2,2,true',args)),e=>e.name==='ProgramCompileError');
  for(const expr of ['plus','unknown','self.x','x + plus'])
    assert.throws(()=>compile(alias+affine.replace('x * scale - offset',expr)+main('return 0;')));
  assert.throws(()=>compile(alias+affine.replace('bool plus','bool plus,int d,int e')+main('return 0;')));
  const data=ir(src);
  data.functions[0].body.body.body.kind='ownedIntLocal';
  assert.throws(()=>emit(data),/program IR/);
});
