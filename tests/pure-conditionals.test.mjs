import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {compileToProgramIRV2,compileProgramIRV2,compileProgramV2} from '../src/program-v2.mjs';
const load=js=>import('data:text/javascript,'+encodeURIComponent(js));
const cases=JSON.parse(readFileSync(new URL('./fixtures/pure-conditionals-scalar-v1.json',import.meta.url)));
test('Chapter 27 shared corpus: 396 checked guest outcomes after serialized IR round trip',async()=>{
  let count=0;
  for(const c of cases.cases){
    const ir=JSON.parse(JSON.stringify(compileToProgramIRV2(c.source)));
    const js=compileProgramIRV2(ir);
    assert.equal(js,compileProgramV2(c.source));
    const {main}=await load(js);
    for(const [i,x] of cases.inputs.entries()){
      const expected=c.expected[i];
      if(expected==='checked_overflow')assert.throws(()=>main(BigInt(x)),{code:'integer_overflow'},c.id);
      else assert.equal(main(BigInt(x)),BigInt(expected),c.id);
      count++;
    }
  }
  assert.equal(count,396);
});
test('only selected branch executes, helpers are resolved transitively',async()=>{
  const src='pure fnc twice(int x):int{return x*2;} pure fnc inc(int n):int{return twice(n)+1;} '+
    'pub fnc main(int x):int{return if x > 0 then inc(x) elif x eq 0 then twice(twice(5)) else 7 fi;}';
  const {main}=await load(compileProgramV2(src));
  assert.deepEqual([main(-1n),main(0n),main(1n)],[7n,20n,3n]);
});
test('effects in skipped predicates, prefix, arms, ternaries and callees are rejected',()=>{
  const defs='fnc noisy():int{stdio.out.write("X");return 1;} fnc indirect():int{return noisy();} ';
  for(const expr of ['if true then 1 elif indirect() > 0 then 2 else 3 fi',
    'if true then 1 else noisy() fi','if false then noisy(); 2 else 3 fi',
    'if true then 1 else const int a = indirect(); a fi','true ? 1 : indirect()',
    'if true then 1 else x = 3; x fi','if true then 1 else let int y = 2; y fi']){
    assert.throws(()=>compileProgramV2(defs+'pub fnc main(int x):int{return '+expr+';}',{stdout:true}),
      {code:'E_IF_EFFECT'},expr);
  }
  assert.throws(()=>compileProgramV2(defs+'pure fnc liar():int{return indirect();}',{stdout:true}),{code:'E_IF_EFFECT'});
});
test('imperative elif and optional else do accept effects',async()=>{
  for(const marker of ['','do']){
    const src='pub fnc main(int x):int{if x < 0 do return 1; elif x eq 0 do return 2; else '+marker+' return 3; fi}';
    const {main}=await load(compileProgramV2(src));
    assert.deepEqual([main(-1n),main(0n),main(1n)],[1n,2n,3n]);
  }
  assert.doesNotThrow(()=>compileProgramV2('fnc noisy():int{stdio.out.write("X");return 1;} pub fnc main():int{if true do return noisy(); else do return 0; fi}',{stdout:true}));
});
test('branch scope, type, separators and 128-arm ceiling',()=>{
  const compile=e=>compileProgramV2('pub fnc main():int{return '+e+';}');
  for(const expr of ['if 3 then 4 elif 4 then 5 else 8 fi','if true then 2 else false fi',
    'if true then 2, else 4 fi','if true then 2 fi','if true then const int a = 3; else 1 fi',
    'if false then const int y = 1; y else y fi','if true then 1 else do 2 fi'])
    assert.throws(()=>compile(expr),undefined,expr);
  const chain=n=>'if false then 0 '+'elif false then 1 '.repeat(n)+'else 2 fi';
  assert.doesNotThrow(()=>compile(chain(126)));
  assert.throws(()=>compile(chain(127)),{code:'E_VALUE_ARM'});
});
test('reject mutation and nested task wrappers before emission',()=>{
  const stmt='fnc change():int{let int n = 1; set n <- 3; return n;}';
  for(const [defs,value] of [[stmt,'true ? 0 : change()'],['','true ? 0 : sync task<int> { return 3; }']]){
    assert.throws(()=>compileProgramV2(defs+'pub fnc main():int{return '+value+';}'),{code:'E_IF_EFFECT'});
  }
});
test('pipeline elif conditions are independent and never invert after the head',async()=>{
  const {main}=await load(compileProgramV2(
    'pub fnc main(int x):int{return x |> unless > 0 then 7 elif x > 2 then 8 else 9 fi;}'));
  assert.deepEqual([-1n,1n,3n].map(x=>main(x)),[7n,9n,8n]);
});
test('discarded Boolean evaluations run in order and preserve checked failures',async()=>{
  const {main}=await load(compileProgramV2(
    'pub fnc main(int x):int{return if x > 0 then x+1 > 0; false, 4; else 8 fi;}'));
  assert.equal(main(1n),4n);
  assert.equal(main(-1n),8n);
  assert.throws(()=>main(9223372036854775807n),{code:'integer_overflow'});
});
test('else do marker stays on one line and leaves nested prefix chains intact',async()=>{
  const compile=tail=>compileProgramV2('pub fnc main(int x):int{if x < 0 do return 1; else '+tail+' fi}');
  for(const head of ['if x eq 0','unless x > 0','ifnot x > 0']){
    const {main}=await load(compile('do '+head+' then return 2; elif x eq 1 then return 3; else return 4; fi'));
    assert.deepEqual([-1n,0n,1n,2n].map(x=>main(x)),[1n,2n,3n,4n]);
  }
  assert.doesNotThrow(()=>compile('do\nif true do return 2; else return 3; fi'));
  assert.throws(()=>compile('\ndo return 2;'));
  assert.throws(()=>compile('do if true do return 2; else return 3; fi'));
});
