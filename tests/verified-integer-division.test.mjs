import test from 'node:test';
import assert from 'node:assert/strict';
import {compileProgramV2,compileVerifiedStrict} from '../src/program-v2.mjs';

const pre = 'define dimension Time; define unit Second: Time; type Small = int where self >= 1 and self <= 42; ';
const program = (expr,helper='') => pre+helper+' pub fnc main() -> int { return '+expr+'; }';
async function guest(compile,source) {
  const code = compile(source);
  return (await import('data:text/javascript;base64,'+Buffer.from(code).toString('base64'))).main;
}

for(const compile of [compileProgramV2,compileVerifiedStrict]) {
  test(compile.name+' explicit signed quotients and source boundaries',async()=>{
    for(const [expr,value] of [
      ['Integer.div_trunc(-85,2)',-42n],['Integer.div_trunc(85,-2)',-42n],
      ['Integer.div_trunc(-85,-2)',42n],['Integer.div_trunc(1+Integer.div_trunc(166,2),2)',42n],
      ['Integer.div_trunc(-9223372036854775808,1)',-9223372036854775808n],
      ['84<Second> / 2<Second>',42n]
    ]) assert.equal((await guest(compile,program(expr)))(),value);
    for(const expr of ['85 / 2','4/2','0/0','-9223372036854775808/-1'])
      assert.throws(()=>compile(program(expr)),/E_INT_DIVISION:/);
    for(const expr of ['Integer.div_trunc(1<Second>,1<Second>)','Integer.div_trunc(2,1<Second>)',
                        'Integer.wrong(1,1)','Integer.div_trunc(42)','Integer.div_trunc(42,1,2)'])
      assert.throws(()=>compile(program(expr)),/E_VERIFY_UNSUPPORTED:|E_SYNTAX:/);
  });
}

test('ordinary guests retain checked division errors and strict rejects unproved calls',async()=>{
  for(const [expr,code] of [['Integer.div_trunc(1,0)','division_by_zero'],
                           ['Integer.div_trunc(-9223372036854775808,-1)','integer_overflow']]) {
    assert.throws(await guest(compileProgramV2,program(expr)),e=>e.code===code);
    assert.throws(()=>compileVerifiedStrict(program(expr)),/E_VERIFY_UNPROVEN:/);
  }
});

test('equality propagates exclusions only on the proven path',async()=>{
  const source=cond=>program('f(1,1)','fnc f(int x,int y) -> int { if '+cond+' { return Integer.div_trunc(42,y); } return 0; }');
  for(const cond of ['x != 0 && x == y','x != 0 && y == x'])
    assert.equal((await guest(compileVerifiedStrict,source(cond)))(),42n);
  for(const cond of ['x != 0 && x != y','x != 0 || x == y','x != 0'])
    assert.throws(()=>compileVerifiedStrict(source(cond)),/E_VERIFY_UNPROVEN:/);
});

test('sized division checks the operand width and its own minimum',async()=>{
  const call=(guard,other='i32')=>program('f(85,2)',
    'fnc f(i32 x,'+other+' y) -> int { if '+guard+' { return Integer.div_trunc(x,y) as int; } return 0; }');
  assert.equal((await guest(compileVerifiedStrict,call('y != 0 && y != -1')))(),42n);
  assert.throws(()=>compileVerifiedStrict(call('y != 0')),/E_VERIFY_UNPROVEN:/);
  assert.throws(()=>compileVerifiedStrict(call('y != 0 && y != -1','int')),/E_VERIFY_UNSUPPORTED:/);
  assert.throws(()=>compileVerifiedStrict(program('f(2)','fnc f(i32 x) -> int { return x / 2; }')),/E_INT_DIVISION:/);
});
