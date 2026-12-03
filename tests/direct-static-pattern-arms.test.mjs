import test from 'node:test';
import assert from 'node:assert/strict';
import {compileProgramV2,compileToProgramIRV2,compileProgramIRV2} from '../src/program-v2.mjs';
import {validateProgramIRV2} from '../src/program-ir-v2.mjs';
const source=(defs,subject,arms)=>defs+' pub fnc main(): int { return match<int> '+subject+' over '+arms+' end; }';
const load=async src=>{
  const ir=compileToProgramIRV2(src);
  const checked=validateProgramIRV2(JSON.parse(JSON.stringify(ir)));
  assert.deepEqual(checked,ir);
  const esm=compileProgramIRV2(checked);
  assert.equal(esm,compileProgramV2(src));
  return import('data:text/javascript;charset=utf-8,'+encodeURIComponent(esm));
};
test('ordered direct static descriptor arms preserve element and nested membership identity',async()=>{
  const cases=[
    source('const Pattern[] ps = [on 5,on 7];','7','ps[0] -> 0, ps[1] -> 42, _ -> 0'),
    source('const Pattern[] ps = [on 7,on 5];','7','ps[0] -> 42, ps[1] -> 0, _ -> 0'),
    source('const Pattern p = on 5;','5','p -> 42, _ -> 0'),
    source('const Pattern[] ps = [in [2,3],on 7];','3','ps[0] -> 42, ps[1] -> 0, _ -> 0'),
    source('const Pattern[] ps = [on 5,is int];','7','ps[1] -> 42'),
    source('const Pattern[] ps = [on 5,on 7];','7','in ps -> 42, _ -> 0'),
    source('const Pattern p = on 5;','5','on p -> 42, on _ -> 0'),
  ];
  for(const src of cases) assert.equal((await load(src)).main(),42n,src);
});
test('invalid direct descriptor forms fail before ESM emission',()=>{
  const cases=[
    source('const Pattern[] ps = [on 5,on 7];','5','ps[2] -> 42, _ -> 0'),
    source('const Pattern[] ps = [on 5];','5','ps[-1] -> 42, _ -> 0'),
    source('const Pattern[] ps = [on 5];','5','ps[9223372036854775808] -> 42, _ -> 0'),
    source('const Pattern[] ps = [on 5];','5','ps[0+0] -> 42, _ -> 0'),
    source('const Pattern[] ps = [on 5];','5','ps[i] -> 42, _ -> 0'),
    source('const Pattern p = on 5;','5','p[0] -> 42, _ -> 0'),
    source('const Pattern[] ps = [on 5];','5','ps -> 42, _ -> 0'),
    source('','5','missing -> 42, _ -> 0'),
    source('','5','5 -> 42, _ -> 0'),
    source('const Pattern[] ps = [on 5,on 7];','5','ps[0] -> 42, ps[0] -> 0, _ -> 0'),
    'const Pattern[] ps = [on 5]; pub fnc main(): int { return ps[0]; }',
    'const Pattern[] ps = [on 5]; pub fnc main(): int { val int ps = 5; return match<int> 5 over ps[0] -> 42, _ -> 0 end; }'
  ];
  for(const src of cases) assert.throws(()=>compileProgramV2(src),/error:/i,src);
});
test('bare named Option and Result variants reuse checked tagged IR',async()=>{
  for(const src of [
    'fnc pick(Option<int> x): int { return match<int> x over Some(n) -> n, None -> 0 end; } pub fnc main(): int { return pick(Option.some(42)); }',
    'fnc pick(Result<int,int> x): int { return match<int> x over Ok(n) -> n, Err(e) -> e end; } pub fnc main(): int { return pick(Result.err(42)); }'
  ])assert.equal((await load(src)).main(),42n);
});
