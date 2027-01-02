import {test} from 'node:test';
import assert from 'node:assert/strict';
import {compileProgramV2 as compile} from '../src/program-v2.mjs';
const receiver=`define class Counter as
  private let int count=40;
  pub mtd add(int x):int{set self.count <- self.count+x;return self.count;}
  pub mtd read():int{return self.count;}
end `;
const prefix='val c=new Counter();const f=c.add::ref;';
const source=body=>receiver+'pub fnc main():int{'+body+'}';
async function run(body,program=source(body)){
  const js=compile(program);
  const module=await import('data:text/javascript;base64,'+Buffer.from(js).toString('base64'));
  return module.main();
}
for(const tail of [
  'return f(2);','return f::call 2;','return f::do 2;',
  'const a=f(1);const g=f;return g(1);',
  'const a=f(1);const g=f::ref;return g(1);',
  'const a=f(2);return c.read();',
  'const a=f(2);val d=new Counter();const g=d.add::ref;return g(a-40);',
  'const a=f(2);const g=c.read::ref;return g::call!;',
  'const a=f(2);const g=c.read::ref;return g::do!;',
])test(tail,async()=>assert.equal(await run(prefix+tail),42n));
for(const tail of [
 'const x=c.read();return f(2);',
 'const x=c.read();return f::do 2;',
 'const x=c.read();return f::call 2;',
 'const g=f;const x=c.add(2);return g(1);',
 'const g=c.add::ref;return f(1);'
])test('exclusive '+tail,()=>assert.throws(()=>compile(source(prefix+tail)),/E_RECEIVER_LOAN/));
for(const body of [
 prefix+'return f;',prefix+'return f(true);',prefix+'return f();',
 prefix.replace('val c','const c')+'return f(2);',
 prefix.replace('Counter()','Counter(true)')+'return f(2);',
 prefix+'return f::arity::ref;',
])test('invalid '+body,()=>assert.throws(()=>compile(source(body)),/E_RECEIVER|E_CALLABLE|E_STATIC|E_VIRTUAL_REFERENCE/));
test('failed intermediate update traps even if result is discarded',async()=>{
 await assert.rejects(run('',source(prefix+'const a=f(1);return 42;').replace('40','9223372036854775807')),/overflow/i);
});
