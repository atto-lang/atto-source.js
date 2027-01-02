import {compileBoundedFP64} from '../src/bounded-fp64.mjs';
import assert from 'node:assert/strict';
import {test} from 'node:test';
const fixture=body=>'pub fnc main(): int { val Array<float> v = [0.5, 1.0]; '+body+' return 42; }';
test('isolated binary64 cells and exact signed guard',async()=>{
  const src=compileBoundedFP64(fixture('v[1] = v[0] * -2.0; if v.get(1) eq -1.0 then return -7; fi'));
  assert.match(src,/Float64Array/);
  const guest=await import('data:text/javascript,'+encodeURIComponent(src));
  assert.equal(guest.main(),-7n);assert.equal(guest.main(),-7n);
});
test('reject unsupported forms before code publication',()=>{
  for(const bad of ['v[-1] = 1.0;','v[4294967296] = 1.0;','v[1] = v.get(2);','v[0] = other[1];','v[0] = 1;','v[0] = f();','v[0] = 0.0;'.repeat(1025)])
    assert.throws(()=>compileBoundedFP64(fixture(bad)));
  assert.throws(()=>compileBoundedFP64(fixture('')+' fnc other(): int {return 1;}'));
});
test('one signed runtime argument, independent invocations',async()=>{
  const src='pub fnc probe(int i): int { val Array<float> x = [2.0,3.0]; x[i] = x.get(i) * 2.0; if x[0] eq 4.0 then return 4; fi return 6; }';
  const {probe}=await import('data:text/javascript,'+encodeURIComponent(compileBoundedFP64(src)));
  assert.equal(probe(0n),4n);
  assert.equal(probe(1n),6n);
  for(const bad of [-1n,2n,4294967296n])assert.throws(()=>probe(bad),RangeError);
  for(const bad of ['return','x','_'])assert.throws(()=>compileBoundedFP64(src.replace('int i','int '+bad)),/E_RESERVED/);
});

test('statement guards preserve branches and match their own delimiters',async()=>{
  for(const stmt of ['if v[0] eq 0.5 do return 7; fi',
                     'do if v[0] eq 0.5 then return 7; fi',
                     'if v[0] eq 0.5 { return 7; }']){
    for(const [guard,want] of [[stmt,7n],[stmt.replace('eq','neq'),42n]]){
      const code=compileBoundedFP64(fixture(guard));
      assert.equal((await import('data:text/javascript,'+encodeURIComponent(code))).main(),want);
    }
  }
  for(const bad of ['do if v[0] eq 0.5 do return 7; fi','if v[0] eq 0.5 { return 7; fi',
                    'if v[0] eq 0.5 { return 7; } fi','do v[0] = 1.0;'])
    assert.throws(()=>compileBoundedFP64(fixture(bad)),SyntaxError);
});
