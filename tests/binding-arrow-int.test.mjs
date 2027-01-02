import test from 'node:test';
import assert from 'node:assert/strict';
import {compileProgramV2} from '../src/program-v2.mjs';
const source=body=>'pub fnc main(): int { '+body+' }';
test('root integer arrows preserve source and emit executable ESM',async()=>{
  const bodies=[
    'let int b=21; let int a <- b; return a+b;',
    'let int a=0; let int b=21; set a <- b; return a+b;',
    'let int a <- 42; return a;',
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
    'let int a <- 21+21; return a;'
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
