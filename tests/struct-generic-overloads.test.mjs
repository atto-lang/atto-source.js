import {strict as assert} from 'node:assert';
import test from 'node:test';
import {compileAttachedStruct as compile} from '../src/attached-struct-v1.mjs';
const settings={genericOverloads:true};
const alphabet=['i','b'];
const literals={i:'42',b:'false'},keywords={i:'int',b:'bool'};
const words=(n,letters)=>n===0?['']:words(n-1,letters).flatMap(w=>letters.map(l=>w+l));
const pattern=word=>{
 const instances=new Set();
 for(const t of alphabet)for(const u of alphabet)instances.add(word.replaceAll('t',t).replaceAll('u',u));
 return {word,instances};
};
function method({word},result,names=['T','U']){
 const substitutions={...keywords,t:names[0],u:names[1]};
 const vars=['t','u'].filter(k=>word.includes(k)).map(k=>substitutions[k]);
 const params=[...word].map((k,i)=>substitutions[k]+' arg'+i).join(',');
 return 'mtd f'+(vars.length?'<'+vars.join(',')+'>':'')+'('+params+'):int{return '+result+';}';
}
const program=(members,argumentTypes)=>'define struct A {int x;} with {constructor(){self.x=9;} '+members+'} fnc main():int{const A a=A::make();return '+(argumentTypes===null?'a.x':'a.f('+[...argumentTypes].map(k=>literals[k]).join(',')+')')+';}';
const stats={declarationOverlap:0,disjoint:0,dispatch:0,noMatch:0,disabled:0,malformed:0};

async function check(kind,source,expect,options=settings){
 stats[kind]++;
   if(expect===null)assert.throws(()=>compile(source,options),e=>/^E_ATTACHED_STRUCT:/.test(e.message)&&(kind!=='declarationOverlap'||/overlapping generic signature|duplicate method signature/.test(e.message)),'unexpected acceptance');
   else{
     const code=compile(source,options);
     const mod=await import('data:text/javascript;base64,'+Buffer.from(code).toString('base64'));
     assert.equal(mod.main(),BigInt(expect));
   }

}
async function pair(left,right){
 const members=method(left,11)+method(right,22,['X','Y']);
 const collide=[...left.instances].some(w=>right.instances.has(w));
 // Use no call when checking declarations so an ambiguous call cannot satisfy the test.
 if(collide){await check('declarationOverlap',program(members,null),null);return}
 await check('disjoint',program(members,null),9);
 const arities=new Set([left.word.length,right.word.length]);
 for(const arity of arities)for(const call of words(arity,alphabet)){
   const expected=left.instances.has(call)?11:right.instances.has(call)?22:null;
   await check(expected===null?'noMatch':'dispatch',program(members,call),expected);
 }
}
test('bounded scalar substitution agrees with independently enumerated call sets',async()=>{
for(const n of [1,2,3]){
 const inputs=words(n,['i','b','t']).map(pattern);
 if(n===2)inputs.push(pattern('tu'));
 if(n===3)for(const w of ['ttu','tut','tuu','tui','tub','itu','btu'])inputs.push(pattern(w));
 for(const a of inputs){
   if(a.word.includes('t')){
     const single=method(a,33);
     await check('disabled',program(single,null),null,{genericOverloads:false});
     for(const call of [...words(n,alphabet),'','iiii']){
       const hit=a.instances.has(call);
       await check(hit?'dispatch':'noMatch',program(single,call),hit?33:null);
     }
   }
   for(const b of inputs)if(a.word.includes('t')||b.word.includes('t'))await pair(a,b);
 }
}
for(const [a,b] of [['t','tt'],['tt','t'],['i','tti'],['tit','ib'],['ttb','tb'],['t','itb']])await pair(pattern(a),pattern(b));
for(const bad of ['f<>(int x)','f<T,T>(T x)','f<T>(U x)','f<T>(T x,T x)','f<T>(T)','f<int>(int x)','f<T,>(T x)','f<T>(T x, U y)']){
 await check('malformed',program('mtd '+bad+':int{return 1;}',null),null);
}
assert.deepEqual(stats,{declarationOverlap:631,disjoint:556,dispatch:2232,noMatch:2428,disabled:33,malformed:8});
});

const build=source=>compile(source,{genericOverloads:true,omissionDefaults:true});
const run=async src=>(await import('data:text/javascript,'+encodeURIComponent(build(src)))).main();
const box=`define struct Box<T> as
  T value;
end
define constructor on Box<T> with (T value) { self.value=value; }
define mtd on Box<T> read():T{return self.value;}
fnc main():int{
  const Box<int> a=Box<int>::make(value:42);
  const b:Box<bool> =Box<bool>::make{false};
  return a.read();
}`;

test('generic ownership stays nominal across both construction paths',async()=>{
  assert.equal(await run(box),42n);
  assert.equal(await run(box.replace('Box<int>::make(value:42)','make Box<int>(42)')),42n);
  for(const bad of [box.replace('Box<int> a','Box<bool> a'),box.replace('make{false}','make{0}'),
      box.replace('value:42','value:true'),box.replace('Box<int>::make','Box::make'),
      box.replace('constructor on Box<T>','constructor on Box<U>')])
    assert.throws(()=>build(bad),/E_ATTACHED_STRUCT/);
  assert.throws(()=>compile(box),/profile disabled/);
});
test('an unused specialization cannot hide an overloaded constructor collision',()=>{
  const src=`define struct Tag<T> { int n; } with {
    constructor(T x){self.n=1;}
    constructor(bool y){self.n=2;}
  } fnc main():int{let a=Tag<int>::make(1);return a.n;}`;
  assert.throws(()=>build(src),/duplicate constructor/);
});
test('method type variables are scoped, inferred and checked identically out of line',async()=>{
  const src=`define struct A { int x; } with {
    constructor(int n){self.x=n;}
    mtd pick<T>(T a,T b):T{return a;}
  }
  define mtd on A pick(int a,bool b):int{return 9;}
  fnc main():int { let x=A(0);return x.pick(b:0,a:33)+x.pick(0,true); }`;
  assert.equal(await run(src),42n);
  assert.throws(()=>build(src.replace('bool b','int b')),/overlapping generic signature/);
  assert.throws(()=>build(src.replace('pick<T>','pick<T,U>')),/uninferable/);
  assert.throws(()=>build(src.replace('return a;','return a+1;')),/operand types/);
  assert.throws(()=>build(src.replace('pick(0,true)','pick(true,0)')),/argument type/);
});
test('field-only owners reject contextual constructor operands before label lookup',async()=>{
  for(const [decl,type] of [['Box<T> { T x; }','Box<int>'],['Box { int x; }','Box']]){
    const prefix='define struct '+decl+' fnc main():int{const '+type+' b='+type+'::make';
    const program=args=>prefix+args+';return b.x;}';
    for(const args of ['(x:make {n:42})','(42)','()'])
      assert.throws(()=>build(program(args)),/^Error: E_ATTACHED_STRUCT: constructor identity/);
    assert.equal(await run(program('{42}')),42n);
  }
});
test('nested scalar specialization preserves nominal identity and shape bypass',async()=>{
  const src=`define struct Box<T>{T x;} with {constructor(T x){self.x=x;}}
    define struct Pair<U>{Box<U> item;}
    fnc main():int{
      const Pair<bool> q=Pair<bool>::make{Box<bool>::make{false}};
      const Pair<int> p=Pair<int>::make{Box<int>::make{42}};
      return p.item.x;
    }`;
  assert.equal(await run(src),42n);
  for(const bad of [src.replace('Box<int>::make{42}','Box<bool>::make{true}'),
      src.replace('Box<U>', 'Box<V>'),src.replace('Box<U>', 'Box<Box<U>>')])
    assert.throws(()=>build(bad),/E_ATTACHED_STRUCT/);
  const bypass='define struct Tag<T>{int n;} with {constructor(int x){self.n=1;}} fnc main():int{let a=Tag<bool>::make(41);let b=Tag<bool>::make{41};return a.n+b.n;}';
  assert.equal(await run(bypass),42n);
});
test('same variable spelling in separate overloads has independent scope',()=>{
  const src='define struct A {int n;} with {mtd pick<T>(T a,int b):int{return b;} mtd pick<T>(bool a,T b):int{return 1;}} fnc main():int{return 0;}';
  assert.throws(()=>build(src),/overlapping generic signature/);
});
test('generic dispatch at the 64-member budget is declaration-order independent',async()=>{
  const suffixes=words(6,alphabet);
  const members=suffixes.map((s,i)=>method({word:'t'+s},i));
  const call='b'+suffixes[62];
  // The constructor uses one of the 64 member slots.
  for(const order of [members.slice(0,63),members.slice(0,63).reverse()])
    assert.equal(await run(program(order.join(''),call)),62n);
  assert.throws(()=>build(program(members.join(''),call)),/member limit/);
});
