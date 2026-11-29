import test from 'node:test';
import assert from 'node:assert/strict';
import {compile,SymbolicIncrementalSession} from '../src/compiler.mjs';
const declarations=[
 'fnc f():int{return 40;}',
 'fnc g():int{return 1;}',
 'fnc sum():int{return f()+g()+g();}',
 'pub fnc main():int{return sum();}'
];
const source=declarations.join(' ');
const load=code=>import('data:text/javascript;base64,'+Buffer.from(code).toString('base64'));
function* permutations(xs){
 if(!xs.length){yield [];return;}
 for(const x of xs)for(const tail of permutations(xs.filter(y=>y!==x)))yield [x,...tail];
}
test('all slot permutations reuse four templates with identical cold ESM',async()=>{
 const session=new SymbolicIncrementalSession();
 assert.equal(session.build(source).emitted,4);
 for(const order of permutations(declarations)){
  const current=order.join(' '),result=session.build(current);
  assert.equal(result.emitted,0);
  assert.equal(result.reused,4);
  assert.equal(result.code,compile(current));
  assert.equal((await load(result.code)).main(),42n);
 }
});
test('insertion and removal relocate without regenerating unaffected templates',async()=>{
 const s=new SymbolicIncrementalSession();s.build(source);
 const added='fnc unused():int{return 7;} '+source;
 const first=s.build(added);
 assert.equal(first.emitted,1);assert.equal(first.reused,4);
 assert.equal(first.code,compile(added));
 const second=s.build(source);
 assert.equal(second.emitted,0);assert.equal(second.reused,4);
 assert.equal(second.code,compile(source));
 assert.equal((await load(second.code)).main(),42n);
});
test('leaf edit and call rebinding regenerate only changed templates',async()=>{
 const s=new SymbolicIncrementalSession();s.build(source);
 const edited=source.replace('return 40','return 41');
 const a=s.build(edited);
 assert.equal(a.emitted,1);assert.equal(a.reused,3);
 assert.equal(a.code,compile(edited));assert.equal((await load(a.code)).main(),43n);
 const rebound=edited.replace('f()+g()+g()','g()+g()+g()');
 const b=s.build(rebound);
 assert.equal(b.emitted,1);assert.equal(b.code,compile(rebound));
 assert.equal((await load(b.code)).main(),3n);
});
test('invalid edit preserves prior templates and cold mode regenerates',()=>{
 const s=new SymbolicIncrementalSession();s.build(source);
 assert.throws(()=>s.build(source.replace('return 40','return missing()')));
 assert.equal(s.build(source).emitted,0);
 const cold=s.build(source,{cold:true});
 assert.equal(cold.emitted,4);assert.equal(cold.code,compile(source));
});
