import test from 'node:test';
import assert from 'node:assert/strict';
import {compileProgramV2 as compile,compileToProgramIRV2 as ir} from '../src/program-v2.mjs';
import {validateProgramIRV2} from '../src/program-ir-v2.mjs';
import {compileClassMethodsV1} from '../src/class-methods-v1.mjs';

const cls=`define class Counter as
  final int offset;
  constructor(int start){self.offset=start;}
  pub mtd add(int x):int{return self.offset+x;}
  pub mtd pair(int x,int y):int{return self.offset+x+y;}
  pub mtd read():int{return self.offset;}
  pub mtd above(int x):bool{return x>self.offset;}
  mtd hidden():int{return self.offset;}
end `;
const source=body=>cls+'fnc double_value(int x):int{return x*2;} fnc score(bool b):int{if b {return 42;}return 0;} pub fnc main():int{'+body+'}';
const load=async s=>import('data:text/javascript,'+encodeURIComponent(compile(s)));
const c='val c=new Counter(40);';
const bound=c+'const f=c.add::ref;';
test('constructor values survive reference, partial, curry and mixed method chains',async()=>{
  for(const body of [
    bound+'return f::do 2;',
    bound+'const g=f::compose double_value;return g(1);',
    'val a=new Counter(20);val b=new Counter(21);const f=a.add::ref;const g=b.add::ref;const h=f::and_then g;return h(1);',
    'val a=new Counter(20);const f=a.add::ref;const h=f::and_then f;return h(2);',
    c+'const f=c.pair::ref;const g=f::partial::do $,1;return g(1);',
    c+'const f=c.pair::ref;const g=f::curry $, $;const h=g(1);return h(1);',
    c+'const f=c.above::ref;const g=f::and_then score;return g(41);',
    'let o=new Counter(42);const f=o.read::ref;return f::call!;',
    'return new Counter(-1).add(43);'
  ]){
    const m=await load(source(body));
    assert.equal(m.main(),42n,body);
    assert.equal(m.main(),42n,body);
  }
});
test('metadata excludes the receiver and all stored values',async()=>{
  const m=await load(cls+'pub fnc describe():string{'+c+'const f=c.above::ref;return f::signature!;}');
  assert.equal(m.describe(),'fnc(value int)->bool;effects=undeclared');
  assert.equal((await load(source(bound+'return f::arity!;'))).main(),1n);
});
test('independent branded class instances retain full-width checked state',async()=>{
  const {Counter}=await load('pub '+cls);
  const a=new Counter(9223372036854775807n),b=new Counter(-1n);
  assert.equal(a.read(),9223372036854775807n);
  assert.equal(b.add(43n),42n);
  assert.throws(()=>a.add(1n));
  assert.throws(()=>a.read.call({}));
  assert.throws(()=>new Counter(1));
  assert.throws(()=>new Counter(1n<<63n));
  assert.throws(()=>new Counter());
  assert.throws(()=>{a.offset=7n;});
  assert.equal(a.read(),9223372036854775807n);
});
test('no erased effects, uninitialized fields, private references or escape',()=>{
  for(const arg of ['', 'true','1,2','double_value(1)','1/0','9223372036854775808'])
    assert.throws(()=>compile(source(bound.replace('40',arg)+'return f::arity!;')),arg);
  for(const stmt of ['return f;','val x=take! c;return f(2);','c=new Counter(9);return f(2);',
    'const g=c.hidden::ref;return g::arity!;','return self.offset;'])
    assert.throws(()=>compile(source(bound+stmt)),stmt);
  for(const init of ['','self.x=start;','self.offset=other;','self.offset=start;self.offset=start;'])
    assert.throws(()=>compile(cls.replace('self.offset=start;',init)));
  assert.throws(()=>compile(cls.replace('return self.offset+x;','self.offset=x;return x;')));
  assert.throws(()=>compileClassMethodsV1('define class X as final int a;constructor(int v){self.a=v;} pub mtd get():int{return 1;} end'));
});
test('validated IR requires matching field, integer and class identity',()=>{
  const original=ir(source(bound+'return f(2);'));
  for(const change of [
    p=>{delete p.classes[0].finalInt;},
    p=>{delete p.functions.at(-1).body.receiver.initial;},
    p=>{p.functions.at(-1).body.receiver.initial='1n);throw 1;//';},
    p=>{p.classes[0].methods[2].returnType='bool';},
    p=>{p.classes[0].finalInt='read';}
  ]){
    const p=structuredClone(original);change(p);
    assert.throws(()=>validateProgramIRV2(p));
  }
});
test('both construction spellings agree before binding or calling a method',async()=>{
  for(const body of [bound+'return f::call 2;', 'return new Counter(40).add::call 2;',
    'return new Counter(42).read.!;']){
    const keyed=source(body.replace('new Counter','Counter::new'));
    assert.deepEqual(ir(keyed),ir(source(body)));
    assert.equal((await load(keyed)).main(),42n);
  }
});
