import test from 'node:test';
import assert from 'node:assert/strict';
import {compileProgramV2 as compile,compileToProgramIRV2 as ir} from '../src/program-v2.mjs';

const defs=`
fnc inc(int x):int{return x+1;}
fnc twice(int x):int{return x*2;}
fnc sub(int x,int y):int{return x-y;}
define class Ops as
  pub mtd dec(int x):int{return x-1;}
  pub mtd reflect(int x):int{return 17-x;}
  pub diff(int x,int y):int{return x-y;}
  pub digits(int x,int y,int z):int{return x*100+y*10+z;}
  pub blank():int{return 0;}
  hidden(int x):int{return x;}
  pub alt(int x):int{return x;}
  pub alt(int x,int y):int{return y;}
  pub flag(int x):bool{return true;}
end
`;
const src=body=>defs+'pub fnc main(int x):int{'+body+'}';
const load=async s=>(await import('data:text/javascript,'+encodeURIComponent(compile(s)))).main;
async function equivalent(body,ordinary,inputs=[-9n,0n,5n]){
  const actual=src(body),expected=src('return '+ordinary+';');
  assert.deepEqual(ir(actual),ir(expected),body);
  const [run,oracle]=await Promise.all([load(actual),load(expected)]);
  for(const x of inputs)assert.equal(run(x),oracle(x),body);
}
const names=['inc','twice','new Ops().dec','new Ops().reflect'];
const refs=['inc','twice','o.dec','o.reflect'];
const local='const o=new Ops();';
const apply=(id,x)=>names[id]+'('+x+')';

test('every three-stage function/method combination, both directions at each step',async()=>{
  for(let code=0;code<64;code++)for(let mask=0;mask<4;mask++){
    const ids=[code&3,(code>>2)&3,code>>4];
    const order=[ids[0]];
    let body=local;
    for(let i=0;i<2;i++){
      const rev=mask&(1<<i);
      if(rev)order.unshift(ids[i+1]);else order.push(ids[i+1]);
      body+='const s'+i+'='+(i?'s0':refs[ids[0]])+'::'+(rev?'compose':'and_then')+
        (i?'::do '+refs[ids[i+1]]:'('+refs[ids[i+1]]+')')+';';
    }
    await equivalent(body+'return s1::do! x;',order.reduce((e,id)=>apply(id,e),'x'));
  }
});
test('inline, named, numeric, pipeline, and grouped stages',async()=>{
  const plan='inc::and_then(new Ops().dec)::compose(twice)::and_then(new Ops().reflect)';
  const expected='new Ops().reflect(new Ops().dec(inc(twice(x))))';
  for(const expr of ['f(x)','f.do x','f.! x','f do! x','f::do x','f::do! x','f::call(x)','x |> f'])
    await equivalent('const f='+plan+';return '+expr+';',expected);
  await equivalent('return '+plan+'::do x;',expected);
  await equivalent('return '+plan+'(x);',expected);
  await equivalent('const f='+plan+';return inc((f::do x))+f(x);','inc('+expected+')+'+expected);
});
test('binary and ternary method partials and curry stages preserve order',async()=>{
  await equivalent(local+'const f=o.diff::partial($,3);const g=f::and_then(o.reflect);return g(x);',
    'new Ops().reflect(new Ops().diff(x,3))');
  await equivalent('const f=inc::compose(new Ops().diff::partial(19,$));return f(x);',
    'inc(new Ops().diff(19,x))');
  await equivalent(local+'const f=o.digits::partial::do $,2,$;return f(x,4);','new Ops().digits(x,2,4)');
  await equivalent(local+'const f=o.diff::curry($,$);const g=f(19);const h=g::compose(inc);return h(x);',
    'new Ops().diff(19,inc(x))');
  await equivalent('const f=new Ops().digits::curry::do!;return f(1)(2)(x);','new Ops().digits(1,2,x)');
  await equivalent('return sub::curry($,$)(19)(x);','sub(19,x)');
  await equivalent(local+'const f=o.dec;const g=f::and_then(twice);return g(o.reflect(x));',
    'twice(new Ops().dec(new Ops().reflect(x)))');
});
test('checked overflow is observable even if later stages could cancel it',async()=>{
  const up=await load(src('const f=inc::and_then(new Ops().dec);return f(x);'));
  const down=await load(src('const f=inc::compose(new Ops().dec);return f(x);'));
  const max=(1n<<63n)-1n,min=-(1n<<63n);
  assert.throws(()=>up(max),/overflow/i);
  assert.throws(()=>down(min),/overflow/i);
  assert.equal(up(min),min);
  assert.equal(down(max),max);
});
test('bounded reuse of a plan, expansion beyond 64 fails before emission',async()=>{
  let s='const a0=inc::and_then(inc);';
  for(let i=1;i<=5;i++)s+='const a'+i+'=a'+(i-1)+'::compose(a'+(i-1)+');';
  await equivalent(s+'return a5(x);','inc('.repeat(64)+'x'+')'.repeat(64));
  assert.throws(()=>compile(src(s+'const too=a5::compose(inc);return too(x);')),/chain limit/);
});
for(const expr of ['new Ops().hidden','new Ops().flag','new Ops().alt','new Ops().blank',
  'new Ops().diff','new Ops().dec()','new Ops(1).dec','new Missing().dec','new Ops().absent',
  'inc::compose(inc,twice)','inc::and_then($)','inc::and_then(inc)::curry($,$)',
  'new Ops().diff::partial($,$)','new Ops().diff::partial(::x,5)','new Ops().diff::curry($,5)',
  'new Ops().diff::curry($,$)','new Ops().diff::partial($,inc(x))','pkg::inc','x','f'])
  test('reject unsuitable stage '+expr,()=>assert.throws(()=>compile(src(
    'const f=inc::compose('+expr+');return f(x);'))));
for(const body of [
  'const f=inc::compose(later);const later=twice::compose(inc);return f(x);',
  'const f=inc::compose(inc);const f=twice::compose(inc);return f(x);',
  'const f=new Ops().dec;return f;',
  'const f=new Ops().dec;return f(x,x);',
  'const f=new Ops().diff::curry!;return f(x)(1)(2);',
  'const f=new Ops().diff::curry!;return f(1,2);',
  'const f=inc::and_then(twice);return f.do;',
  'const f=inc::and_then(twice);return f::do!;',
  'const o=new Ops();return o.hidden::do x;',
  'const f=inc::and_then(twice);return f::do inc::do x;'
])test('reject '+body,()=>assert.throws(()=>compile(src(body))));

test('immutable temporaries evaluate once and can feed another transformation',async()=>{
  const body='const delta=inc(x);const o=new Ops();const p=o.diff::partial($,delta);'+
    'const f=p::and_then(twice);const y=f(19);return f(y);';
  const expected='const delta=inc(x);const y=twice(new Ops().diff(19,delta));'+
    'return twice(new Ops().diff(y,delta));';
  assert.deepEqual(ir(src(body)),ir(src(expected)));
  assert.equal((await load(src(body)))(5n),40n);
  const unused=await load(src('const f=inc::and_then(new Ops().dec);const y=f(x);return 0;'));
  assert.throws(()=>unused((1n<<63n)-1n),/overflow/i);
});
test('partial on partial and curry of partial fill only the remaining slots',async()=>{
  const p=local+'const p=o.digits::partial($,2,$);';
  await equivalent(p+'const g=p::partial(1,$);return g(x);','new Ops().digits(1,2,x)');
  await equivalent(p+'const g=p::curry($,$);return g(1)(x);','new Ops().digits(1,2,x)');
  await equivalent(p+'const g=p::curry!;const h=g(1);const j=h::and_then(inc);return j(x)+h(x);',
    'inc(new Ops().digits(1,2,x))+new Ops().digits(1,2,x)');
});
test('scoped call on a method, its virtual operation, and its result',async()=>{
  await equivalent(local+'return o.dec::call(x);','new Ops().dec(x)');
  await equivalent('return new Ops().dec::compose::call(inc)::call(x);','new Ops().dec(inc(x))');
  await equivalent(local+'const f=o.reflect::and_then::call(twice);return f::call(x);',
    'twice(new Ops().reflect(x))');
});
test('long alternating chains match the independent numeric model',async()=>{
  for(const length of [5,12,31,48,64]){
    let expr='inc',order=[0];
    for(let i=1;i<length;i++){
      const id=(i*7+(i>>2))%4;
      const before=i%3===0;
      if(before)order.unshift(id);else order.push(id);
      expr+=(i%2?'::':'.')+(before?'compose':'and_then')+'('+names[id]+')';
    }
    const run=await load(src('const f='+expr+';return f::do x;'));
    for(let x=-10n;x<=10n;x++){
      const expected=order.reduce((v,k)=>[v+1n,v*2n,v-1n,17n-v][k],x);
      assert.equal(run(x),expected);
    }
  }
});

test('500 reproducible mixed chains with partial and curried stages',async()=>{
  let state=17283;
  const next=n=>{
    state=(Math.imul(1664525,state)+1013904223)>>>0;
    return (state>>>8)%n;
  };
  const operands=[...refs,'a','b','u'];
  const stages=[x=>x+1n,x=>x*2n,x=>x-1n,x=>17n-x,x=>23n-x,x=>x-7n,x=>5n-x];
  for(let i=0;i<500;i++){
    let body=local+'const a=o.diff::partial(23,$);const b=sub::partial($,7);'+
      'const t=o.diff::curry($,$);const u=t(5);';
    const order=[next(7)],length=1+next(19);
    let name=operands[order[0]];
    for(let j=0;j<length;j++){
      const before=next(2),stage=next(7),operand=operands[stage];
      const suffix=['('+operand+')','::do '+operand,'.do! '+operand,
        ' do! '+operand,'::call('+operand+')'][next(5)];
      body+='const k'+j+'='+name+(next(2)?'.':'::')+
        (before?'compose':'and_then')+suffix+';';
      if(before)order.unshift(stage);else order.push(stage);
      name='k'+j;
    }
    const run=await load(src(body+'return '+name+'::do x;'));
    for(const x of [-471n,-1n,0n,10n,307n])
      assert.equal(run(x),order.reduce((acc,k)=>stages[k](acc),x),body);
  }
});

test('short virtual operations on functions, methods and their derived stages',async()=>{
  await equivalent(local+'const p=o.diff::partial $, 5;const f=p::and_then o.reflect;return f(x);',
    'new Ops().reflect(new Ops().diff(x,5))');
  await equivalent('const c=new Ops().diff::curry $, $;return c(19)(x);','new Ops().diff(19,x)');
  await equivalent('const a=inc::compose twice;const b=a::and_then new Ops().dec;return b(x);',
    'new Ops().dec(inc(twice(x)))');
  await equivalent('const f=inc::and_then(twice)::compose new Ops().dec;return f(x);',
    'twice(inc(new Ops().dec(x)))');
});
test('scoped calls on fresh and locally bound receivers share zero-argument rules',async()=>{
  for(const [prefix,receiver] of [['','new Ops()'],[local,'o']]){
    await equivalent(prefix+'return '+receiver+'.blank::call!;','new Ops().blank()');
    await equivalent(prefix+'return '+receiver+'.diff::call x, 2;','new Ops().diff(x,2)');
    assert.throws(()=>compile(src(prefix+'return '+receiver+'.blank::call();')),/E_INVOKE_ZERO/);
  }
});

test('explicit references preserve fieldless method resolution and stage order',async()=>{
  await equivalent(local+'const f=o.reflect::ref;const g=inc::ref;const h=f::and_then g;return h(x);','inc(new Ops().reflect(x))');
  await equivalent(local+'const f=o.diff::ref;const g=f::partial $,5;return g(x);','new Ops().diff(x,5)');
  for(const ref of ['o.hidden','o.alt','o.flag','missing.dec','o.missing','o.dec ::ref','inc ::ref','inc:: ref']){
    const path=ref.includes('::')?ref:ref+'::ref';
    assert.throws(()=>compile(src(local+'const f='+path+';return f(x);')),e=>e.name==='ProgramCompileError');
  }
});
