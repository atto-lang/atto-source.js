import test from 'node:test';
import assert from 'node:assert/strict';
import {compileProgramV2} from '../src/program-v2.mjs';
const source=body=>'pub fnc main(): int { '+body+' }';
test('root integer arrows preserve source and emit executable ESM',async()=>{
  const bodies=[
    'let int b=21; let int a <- b; return a+b;',
    'let int a=0; let int b=21; set a <- b; return a+b;',
    'let int a <- 42; return a;',
    'let int a <- 21+21; return a;',
    'let a = 0; let b = 21; set a <- b; set b <- 0; return a + 21;',
    'let a <- 21; let a <- a; return a+a;',
    'let a = 43; val b = 1; set a <- a ^^ b; return a;',
    'let int a=0; set a <- 42; return a;',
    'let int a=21; let int a <- a; return a+a;'
  ];
  for(const body of bodies){
    const code=compileProgramV2(source(body));
    const guest=await import('data:text/javascript;base64,'+Buffer.from(code).toString('base64'));
    assert.equal(guest.main(),42n,body);
  }
});
test('unproved transfers and forbidden arrow contexts reject',()=>{
  for(const body of [
    'const int a <- 42; return a;',
    'int a <- 42; return a;',
    'val int a <- 42; return a;',
    'let int a=0; set! a <- 42; return a;',
    'let int a=0; a <- 42; return a;',
    'set missing <- 42; return 0;',
    'val int a=0; set a <- 42; return a;',
    'let int a=42; set a <- a; return a;',
    'let int a=0; val bool b=true; set a <- b; return a;',
    'let int a < - 42; return a;',
    'let int a • 42; return a;',
    'let int a <- true; return a;',
    'let int a=42; set a = 1; return a;',
    'let int a=42; if true do a = 1; fi return a;',
    'let int a=42; if true do set a <- a; fi return a;'
  ])assert.throws(()=>compileProgramV2(source(body)),undefined,body);
});
test('an arrow assigns any int value, also in a branch',async()=>{
  for(const body of [
    'let int a=0; set a <- 21+21; return a;',
    'let int a=50; let int b=42; if b < a do set a <- b; fi return a;',
    'let int a=5; if a > 3 do set a <- a*8+2; else set a <- 0; fi return a;',
    'let int a=42; if a < 0 { set a <- 7; } return a;'
  ]){
    const code=compileProgramV2(source(body));
    const guest=await import('data:text/javascript;base64,'+Buffer.from(code).toString('base64'));
    assert.equal(guest.main(),42n,body);
  }
  for(const body of [
    'val int a=1; if true do set a <- 42; fi return a;',
    'let int a=1; if true do set missing <- 42; fi return a;',
    'let int a=1; if true do set a <- true; fi return a;',
    'let int a=1; if true do if true do set a <- 42; fi fi return a;'
  ])assert.throws(()=>compileProgramV2(source(body)),undefined,body);
});
test('value arrows preserve independent slots and diagnose self moves',async()=>{
  for(const body of [
    'let a = false; let b = true; set a <- b; set b <- false; return a ? 42 : 1;',
    'let string s = "a"; let string t <- s; set s <- "b"; return t eq "a" ? 42 : 1;',
    'let bool a <- true; let bool b <- a; set a <- false; return b ? 42 : 1;'
  ]){
    const code=compileProgramV2(source(body));
    const guest=await import('data:text/javascript;base64,'+Buffer.from(code).toString('base64'));
    assert.equal(guest.main(),42n,body);
  }
  for(const body of ['let a = 42; set a <- a; return a;', 'let string s = "a"; set s <- s; return 0;'])
    assert.throws(()=>compileProgramV2(source(body)),{code:'E_SELF_MOVE'});
  for(const body of ['let a = 0; set a = 42; return a;', 'let a = 0; a = 42; return a;'])
    assert.throws(()=>compileProgramV2(source(body)),{code:'E_EXPLICIT_SET_REQUIRED'});
  for(const body of ['let bool a = true; set a <- 42; return 1;',
    'let int a = 42; set a <- true; return a;', 'let string a = "s"; set a <- 42; return 1;',
    'const bool a = true; set a <- false; return 1;'])
    assert.throws(()=>compileProgramV2(source(body)));
});
