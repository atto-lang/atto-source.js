import test from 'node:test';
import assert from 'node:assert/strict';
import {compileProgramV2,compileToProgramIRV2} from '../src/program-v2.mjs';

const source = statement => 'pub fnc main(): int { '+statement+' return x; }';
const execute = async input => {
  const esm = compileProgramV2(input);
  const ns = await import('data:text/javascript;charset=utf-8,'+encodeURIComponent(esm));
  return ns.main();
};
test('ordinary fixed int declarations share the checked ESM binding path',async()=>{
  const forms=['int x = 42;','const x = 42;','const int x = 42;',
    'const x :int = 42;','const x as int = 42;',
    'val int x = 42;','val x as int = 42;',
    'const mut int x = 42;','const mut x : int = 42;',
    'const mut x as int = 42;'];
  const expected=compileToProgramIRV2(source(forms[0]));
  for(const form of forms){
    assert.deepEqual(compileToProgramIRV2(source(form)),expected,form);
    assert.equal(await execute(source(form)),42n,form);
  }
});
test('typed let spelling is independent from fixed scalar qualifier',async()=>{
  for(const form of ['let int x = 42;','let x :int = 42;','let x as int = 42;'])
    assert.equal(await execute(source(form)),42n,form);
});
test('eager runtime constant does not require a compile-time literal',async()=>{
  const program='fnc value(): int { return 42; } '+source('const x as int = value();');
  assert.equal(await execute(program),42n);
});
test('malformed, incompatible and duplicate declarations fail before ESM emission',()=>{
  for(const body of ['const x as int = true;','const x as = 42;',
    'const x as int;','const int x = 1; const x as int = 42;',
    'val int x = 1; const mut int x = 42;',
    'const mut int x = 1; x = 42;','int x = 1; x = 42;'])
    assert.throws(()=>compileProgramV2(source(body)),undefined,body);
});

test('root integer let shadowing evaluates initializer in preceding environment',async()=>{
  const program=source('let int x=10; let x :int=x+10; let x as int=x+22;');
  const renamed='pub fnc main(): int { let int a=10; let b :int=a+10; let c as int=b+22; return c; }';
  assert.deepEqual(compileToProgramIRV2(program),compileToProgramIRV2(renamed));
  assert.equal(await execute(program),42n);
  for(const body of ['const int x=1; let int x=42;',
    'let int x=1; const int x=42;','val int x=1; let x as int=42;'])
    assert.throws(()=>compileProgramV2(source(body)),/LOCAL_DUPLICATE_OR_SHADOW/);
});

test('local const sigil integer spellings refine the corresponding keyword IR and guest',async()=>{
  const pairs=[
    ['@x = 42;','const x = 42;'],
    ['@ x = 42;','const x = 42;'],
    ['@ x: int = 42;','const x: int = 42;'],
    ['@ int x = 42;','const int x = 42;'],
    ['int @ x = 42;','const int x = 42;'],
    ['@ x as int = 42;','const x as int = 42;'],
    ['@mut x = 42;','const mut x = 42;'],
    ['@ mut x = 42;','const mut x = 42;'],
    ['@ mut x: int = 42;','const mut x: int = 42;'],
    ['@ mut int x = 42;','const mut int x = 42;'],
    ['int @ mut x = 42;','const mut int x = 42;']
  ];
  for(const [short,full] of pairs){
    assert.deepEqual(compileToProgramIRV2(source(short)),compileToProgramIRV2(source(full)),short);
    assert.equal(await execute(source(short)),42n,short);
  }
  const prefix='fnc value(): int { return 42; } ';
  assert.deepEqual(compileToProgramIRV2(prefix+source('@ mut x = value();')),
    compileToProgramIRV2(prefix+source('const mut x = value();')));
  assert.equal(await execute(prefix+source('@ mut x = value();')),42n);
});
test('val mut is accepted with exactly one structured warning and identical scalar IR',async()=>{
  for(const [a,b] of [['val mut x = 42;','val x = 42;'],
    ['val mut int x = 42;','val int x = 42;'],
    ['val mut x: int = 42;','val x: int = 42;']]){
    const warnings=[];
    const opts={onWarning:w=>warnings.push(w)};
    assert.deepEqual(compileToProgramIRV2(source(a),opts),compileToProgramIRV2(source(b),opts),a);
    assert.equal(warnings.length,1);
    assert.deepEqual(warnings[0],{severity:'warning',code:'redundant_mut',message:"'val' already implies mutable contents",line:1,column:source(a).indexOf('mut')+1});
    warnings.length=0;
    const esm=compileProgramV2(source(a),opts);
    const ns=await import('data:text/javascript;charset=utf-8,'+encodeURIComponent(esm));
    assert.equal(ns.main(),42n);
    assert.equal(warnings.length,1);
  }
  assert.deepEqual(compileToProgramIRV2(source('val int x = 42;')),
    compileToProgramIRV2(source('const mut int x = 42;')));
});
test('sigil and redundant mut do not bypass fixed-root, type or lexical checks',()=>{
  for(const body of ['@ mut x=1; set x <- 42;','val mut x=1; set x <- 42;',
    '@ mut x=1; @ x=42;','@ x:int=true;','const @x=42;','let @x=42;',
    '@ mut x=42; return @x;','@ mut x;','mut @x=42;','val mut mut x=42;']){
    assert.throws(()=>compileProgramV2(source(body),{onWarning:()=>{}}),undefined,body);
  }
  const warnings=[];
  assert.throws(()=>compileProgramV2(source('val mut x=1; set x <- 42;'),{onWarning:w=>warnings.push(w)}));
  assert.equal(warnings.length,1);
  assert.equal(warnings[0].code,'redundant_mut');
  compileProgramV2(source('/* val mut x */ const x = 42;'),{onWarning:()=>assert.fail('spurious warning')});
});
