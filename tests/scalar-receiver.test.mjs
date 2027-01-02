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
  assert.equal(await run(program('const a=f(41);const step=c.tick::ref;const b=step!;return c.read();')),42n);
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
  assert.equal(await run(src('const a=f(42);const g=c.arity::ref;return g!;')),42n);
});

const pair=`define class PairCounter as
  private let int left = 10;
  private let int right = 3;
  pub update(int x): int { set self.left <- self.left + x; return self.right; }
  pub adjust(int y): int { set self.right <- self.left - y; return self.right; }
  pub first(): int { return self.left; }
  pub second(): int { return self.right; }
end `;
const two=body=>pair+main('const mut c=new PairCounter();const f=c.update::ref;'+body);
test('write, return, and source fields resolve independently',async()=>{
  const source=two('const old=f(5);const b=c.adjust(2);const a=c.first();return old*10000+a*100+b;');
  assert.equal(await run(source),31513n);
});
test('receiver versions are private to each construction and visible through aliases',async()=>{
  const source=two('val d=new PairCounter();const g=f::ref;const h=d.update::ref;'+
    'const a=f(4);const b=g(6);const q=h(1);const l=c.first();const r=d.first();return l*100+r;');
  assert.equal(await run(source),2011n);
});
test('discarded write still traps, including in tail position',async()=>{
  for(const body of ['return f(9223372036854775807);','const a=f(9223372036854775807);return 0;'])
    await assert.rejects(run(two(body)),/overflow/i);
});
test('reject bad fields even on unused methods',()=>{
  const source=two('return 1;');
  for(const bad of [source.replace('int right','int left'),source.replace('pub first','pub right'),
    source.replace('self.left -','self.absent -'),source.replace('return self.left','return self.unknown'),
    source.replace('set self.right','set self.missing')])
    assert.throws(()=>compile(bad),/E_RECEIVER_FIELD/);
});

const multi=body=>two(body).replace('set self.left <- self.left + x;',
  'set self.left <- if x > 0 then self.left + x else self.left - x fi; '+
  'set self.right <- self.left + x;');
test('sequential checked writes use the latest field through callback aliases',async()=>{
  assert.equal(await run(multi('const g=f::ref;const a=f(2);const b=g(0-3);const l=c.first();return a*10000+b*100+l;')),141215n);
});
test('conditional updates are lazy and overwritten writes still trap',async()=>{
  const body='return f(1);';
  const src=multi(body).replace('left = 10','left = -9223372036854775808');
  assert.equal(await run(src),-9223372036854775806n);
  await assert.rejects(run(multi(body).replace('left = 10','left = 9223372036854775807')
    .replace('set self.right <- self.left','set self.left <- self.right')),/overflow/i);
  assert.throws(()=>compile(multi(body).replace('else self.left','else self.missing')),/E_RECEIVER_FIELD/);
  assert.throws(()=>compile(multi(body).replace('const mut','const')),/E_RECEIVER_CAPTURE/);
});
test('mutable receiver obligations are checked before scalar replacement',async()=>{
  const src='define interface Step as update(int x):int; end '+
    multi('return f(16);').replace('PairCounter as','PairCounter implements Step as');
  assert.equal(await run(src),42n);
  assert.throws(()=>compile(src.replace('update(int x)','update(int y)')),/E_IMPL_SIGNATURE/);
  assert.throws(()=>compile(src.replace('update(int x)','missing(int x)')),/MISSING_INSTANCE_OBLIGATION/);
});

const factory=body=>'type Handler = (int). => int; '+cls.replace('  pub add',`
  pub get_handler(): Handler {return self.add::ref;}
  pub observe(): Handler {return self.peek::ref;}
  pub peek(int ignored):int {return self.count;}
  pub add`)+main('val c=new Counter();'+body);
test('returned handler borrows original self until the last alias use',async()=>{
  const src=factory('const h=c.get_handler!;const a=h(10);const g=h::ref;const b=g(20);const d=h(12);return c.read!;');
  assert.equal(await run(src),42n);
  assert.deepEqual(ir(src),ir(main('const a=0+10;const b=a+20;const d=b+12;return d;')));
  assert.equal(await run(factory('val other=new Counter();const h=c.get_handler();const g=other.get_handler!;const a=h(42);const b=g(1);return h(0);')),42n);
});
test('shared handlers overlap and still evaluate ignored operands',async()=>{
  const body='const a=c.observe!;const b=c.observe!;const n=a(1);const m=b(2);return c.add(42);';
  assert.equal(await run(factory(body)),42n);
  await assert.rejects(run(factory(body.replace('a(1)','a(9223372036854775807+1)'))),/overflow/i);
});
test('reject conflicting direct and returned loans including aliases',()=>{
  for(const body of [
    'const h=c.get_handler!;const g=h;const a=c.read!;return g(1);',
    'const h=c.get_handler!;const a=c.add(1);const g=h::ref;return g(1);',
    'const h=c.observe!;const a=c.add(1);return h(2);',
    'const h=c.add::ref;const step=c.tick::ref;const a=h(41);return step!;',
    'const h=c.add::ref;const g=c.read::ref;const a=h(42);return g!;'
  ])assert.throws(()=>compile(factory(body)),/E_RECEIVER_LOAN/);
});
test('reject escaping, wrongly typed, immutable and unresolved handlers',()=>{
  const src=factory('const h=c.get_handler!;return h(42);');
  for(const bad of [src.replace('val c','const c'),src.replace('h(42)','h'),
    src.replace('h(42)','h::ref'),src.replace('self.add::ref','self.read::ref'),
    src.replace('self.peek::ref','self.absent::ref'),src.replace('self.peek::ref','self.peek ::ref'),
    src.replace('self.peek::ref','self.observe::ref'),factory('return c.get_handler!;'),
    factory('const h=c.get_handler(1);return 0;')])
    assert.throws(()=>compile(bad),e=>e.name==='ProgramCompileError',bad);
});
