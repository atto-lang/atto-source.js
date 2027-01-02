import test from 'node:test';
import assert from 'node:assert/strict';
import {compileProgramV2,compileToProgramIRV2,compileProgramIRV2} from '../src/program-v2.mjs';
async function run(source,expected=42n){
  const esm=compileProgramV2(source);
  assert.equal(compileProgramIRV2(JSON.parse(JSON.stringify(compileToProgramIRV2(source)))),esm);
  const guest=await import('data:text/javascript;charset=utf-8,'+encodeURIComponent(esm));
  assert.equal(guest.main(),expected,source);
}
test('explicit read-only tasks compile conditional returns and lexical reads',async()=>{
  for(const s of [
    'pub fnc main():int{return sync task<int>{return 42;};}',
    'pub fnc main():int{val int n=40;return sync task<int>{val int x=n+2;return x;};}',
    'pub fnc main():int{val r=trap! sync task<int>{return 42;};return r.unwrap();}',
    'pub fnc main():int{return sync task<int>{if true {return 42;}else{return 0;}};}',
    'pub fnc main():int{return sync task<int>{val int x=40;if x eq 40 {return x+2;}else{return 0;}};}',
    'pub fnc main():int{return sync task<int>{if false {return 0;}return 42;};}'
  ])await run(s);
});
test('read-only branch admission rejects mutation, incomplete returns and arbitrary calls',()=>{
  for(const s of [
    'pub fnc main():int{return sync task<int>{return true;};}',
    'pub fnc main():int{return sync task<int>{if true {return 42;}};}',
    'fnc f():int{return 42;}pub fnc main():int{return sync task<int>{if true {return f();}else{return 0;}};}',
    'pub fnc main():int{return sync task<int>{if true {return await 42;}else{return 0;}};}',
    'pub fnc main():int{return sync task<int>{if true {return 42;}else{return false;}};}',
    'pub fnc main():int{let int n=0;return sync task<int>{set n <- 42;if true {return n;}else{return 0;}};}'
  ])assert.throws(()=>compileProgramV2(s),/error: program (v2|IR):/,s);
});
test('existing explicit checked-effect and nested scalar profiles remain admitted',async()=>{
  for(const s of [
    'pub fnc main():int{let int n=0;val int r=sync task<int>{set n <- 42;return 0;};return n+r;}',
    'pub fnc main():int{let int n=0;val int r=sync task<int>{defer set n <- 42;return 0;};return n+r;}',
    'pub fnc main():int{return sync task<int>{return sync task<int>{return 42;};};}'
  ])await run(s);
});
