import test from 'node:test';
import assert from 'node:assert/strict';
import {compileProgramV2 as compile,compileToProgramIRV2 as ir} from '../src/program-v2.mjs';

const cls=`define class Counter as
  private let int count = 0;
  pub add(int delta): int { set self.count <- self.count + delta; return self.count; }
  pub tick(): int { set self.count <- self.count + 1; return self.count; }
  pub read(): int { return self.count; }
end `;
const start='const mut c=new Counter();const f=c.add::ref;';
const main=body=>'pub fnc main():int{'+body+'}';
const program=body=>cls+main(start+body);
async function run(source){
  const module=await import('data:text/javascript;base64,'+Buffer.from(compile(source)).toString('base64'));
  return module.main();
}
test('aliases see updates, separate constructions retain independent state',async()=>{
  const body='const g=f::ref;val other=new Counter();const h=other.add::ref;'+
    'const a=f(1);const b=g(2);const d=h(1);return a*100+b*10+d;';
  assert.equal(await run(program(body)),131n);
});
test('zero argument update and read observe one receiver',async()=>{
  assert.equal(await run(program('const step=c.tick::ref;const a=f(41);const b=step!;return c.read();')),42n);
});
test('lowering leaves no receiver, method table or escaping environment',()=>{
  assert.deepEqual(ir(program('const a=f(20);return f(22);')),ir(main('const a=0+20;return a+22;')));
});
test('unused update traps before subsequent calls',async()=>{
  await assert.rejects(run(program('const a=f(9223372036854775807);const b=f(1);return 0;')),/overflow/i);
});
test('reject escape, immutable writes, unsupported effects and malformed class bodies',()=>{
  for(const source of [program('return f;'),program('return c;'),program('return f(f(1));'),
    program('return f();'),program('return f(1);').replace('const mut','const'),
    program('return f(1);').replace('self.count +','self.other +'),
    program('return f(1);').replace('pub add','private add'),
    program('return f(1);').replace('new Counter()','new Counter(1)'),
    program('return f(1);').replace('return self.count;', 'return self;'),
    program('return f(1);').replace('count = 0','count = setup()')])
      assert.throws(()=>compile(source),e=>e.name==='ProgramCompileError',source);
});
test('nominal method names cannot capture scoped intrinsics',async()=>{
  const src=body=>program(body).replace('pub read()', 'pub arity()');
  for(const op of ['call','partial'])assert.throws(()=>compile(program('return c::'+op+'!;').replace('pub read()', 'pub '+op+'()')),/E_RECEIVER_CAPTURE/);
  assert.throws(()=>compile(src('return c::arity!;')),/E_RECEIVER_CAPTURE/);
  assert.equal(await run(src('const g=c.arity::ref;const a=f(42);return g!;')),42n);
});
