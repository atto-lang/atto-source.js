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
