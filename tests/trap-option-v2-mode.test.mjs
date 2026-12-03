import test from 'node:test';
import assert from 'node:assert/strict';
import {compileProgramV2,compileToProgramIRV2,compileProgramIRV2} from '../src/program-v2.mjs';
const options={trapOptionalV2:true};
const pre='fnc optional(bool p):Option<int>{return p?Some(42):None;} ';
async function guest(src,opts=options){
  const ir=compileToProgramIRV2(src,opts), esm=compileProgramV2(src,opts);
  assert.equal(compileProgramIRV2(JSON.parse(JSON.stringify(ir))),esm);
  return import('data:text/javascript,'+encodeURIComponent(esm));
}
test('v2 default projects Some and None; explicit preserve keeps None',async()=>{
  const a=await guest(pre+'pub fnc main(bool p):int{val Result<int,Error> r=trap! optional(p);return r.is_ok()?r.unwrap():17;}');
  assert.equal(a.main(true),42n);assert.equal(a.main(false),17n);
  const b=await guest(pre+'pub fnc main(bool p):int{val Result<Option<int>,Error> r=trap!? optional(p);return Option.unwrap_or(r.unwrap(),17);}');
  assert.equal(b.main(true),42n);assert.equal(b.main(false),17n);
});
test('normalize one outer trapped Result success, preserve returned Err',async()=>{
  const s=pre+'pub fnc main(bool p):int{val a=trap!? optional(p);val b=trap! a;return b.is_ok()?b.unwrap():17;}';
  const g=await guest(s);assert.equal(g.main(true),42n);assert.equal(g.main(false),17n);
});
test('historic mode omission does not reinterpret persisted IR',async()=>{
  const s=pre+'pub fnc main(bool p):int{val Result<Option<int>,Error> r=trap! optional(p);return Option.unwrap_or(r.unwrap(),17);}';
  const g=await guest(s,{});assert.equal(g.main(false),17n);
  assert.throws(()=>compileProgramV2(s,options),/error:/);
});
test('mode, type and suffix mutation guards',()=>{
  const s=pre+'pub fnc main(bool p):int{val Result<int,Error> r=trap! optional(p);return r.is_ok()?r.unwrap():17;}';
  for(const m of ['preserve','bogus',null]){
    const ir=compileToProgramIRV2(s,options);ir.functions.find(f=>f.name==='main').body.init.mode=m;
    assert.throws(()=>compileProgramIRV2(ir),/error:/);
  }
  for(const spelling of ['trap!?optional(p)','trap!?(optional(p))','trap! ? optional(p)']){
    assert.throws(()=>compileProgramV2(s.replace('trap! optional(p)',spelling),options),/error:/);
  }
});
