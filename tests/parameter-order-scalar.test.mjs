import test from 'node:test';
import assert from 'node:assert/strict';
import {compile, compileToIR} from '../src/compiler.mjs';

// `int a` and `a: int` are the same parameter, so both must give the same output.
const execute=async s=>(await import('data:text/javascript,'+encodeURIComponent(compile(s)))).main();
const orders=['int a,int b','a:int,b:int','int a,b: int','a : int,int b'];

for(const kind of ['fnc','routine']) test(`${kind} accepts both parameter orders`,async()=>{
  const source=params=>`${kind} pick(${params}): int { return a-b; } pub fnc main(): int { return pick(50,8); }`;
  for(const params of orders){
    assert.deepEqual(compileToIR(source(params)),compileToIR(source(orders[0])),params);
    assert.equal(compile(source(params)),compile(source(orders[0])),params);
    assert.equal(await execute(source(params)),42n,params);
  }
});

test('a Map subtype method accepts both parameter orders',async()=>{
  const source=params=>`define class Scores extends Map<String,int> as pub bonus(${params}):int{return self.size()+x-y;} end `+
    'pub fnc main():int{const Scores s={"a":1,"b":2};return s.bonus(50,10);}';
  for(const params of ['int x,int y','x: int,y: int','int x,y: int']){
    assert.equal(compile(source(params)),compile(source('int x,int y')),params);
    assert.equal(await execute(source(params)),42n,params);
  }
});

test('a Record subtype method accepts both parameter orders',async()=>{
  const source=params=>`define record Person extends Record as int age; pub grow(${params}):int{return self.age+x-y;} end `+
    'pub fnc main():int{const Person p=(age=2);return p.grow(50,10);}';
  for(const params of ['int x,int y','x: int,y: int','int x,y: int']){
    assert.equal(compile(source(params)),compile(source('int x,int y')),params);
    assert.equal(await execute(source(params)),42n,params);
  }
});

test('a name-first parameter list still rejects mistakes',()=>{
  const source=params=>`fnc pick(${params}): int { return 1; } pub fnc main(): int { return 1; }`;
  for(const [params,message] of [
    ['a: int, a: int',/duplicate parameter a/],['int a, a: int',/duplicate parameter a/],
    ['a: bool',/expected int, found bool/],['a:',/expected int/],['a',/expected int, found a/],
    ['int a: int',/expected \)/],['int: int',/expected identifier/]
  ]) assert.throws(()=>compile(source(params)),message,params);
});
