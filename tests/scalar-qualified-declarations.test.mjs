import test from 'node:test';
import assert from 'node:assert/strict';
import {compile} from '../src/compiler.mjs';
import {canonicalDeclId as legacyEncode} from '../src/incremental-decl-id.mjs';
import {describeQualifiedScalarSource as describe} from '../src/scalar-incremental-plan.mjs';
const p='workspace:shop',file='src/main.atto';
const decls=['fnc f():int{return 40;}','fnc g():int{return f()+1;}','pub fnc main():int{return g()+1;}'];
const source=decls.join(' ');
const get=(d,n)=>d.declarations.find(x=>x.name===n);
test('qualified dependencies are based on validated compiler declarations',async()=>{
 const a=describe(source,p,file),b=describe([...decls].reverse().join(' '),p,file);
 assert.deepEqual(a,b);
 assert.deepEqual(get(a,'g').dependencies,[get(a,'f').id]);
 assert.deepEqual(get(a,'main').dependencies,[get(a,'g').id]);
 const edited=source.replace('return 40','return 41'),c=describe(edited,p,file);
 assert.equal(get(a,'f').id,get(c,'f').id);
 assert.notDeepEqual(get(a,'f').semanticBody,get(c,'f').semanticBody);
 assert.deepEqual(get(a,'g'),get(c,'g'));
 const code=compile(edited);
 assert.equal((await import('data:text/javascript;base64,'+Buffer.from(code).toString('base64'))).main(),43n);
});
test('independent files and pinned package instances cannot alias',()=>{
 const a=describe(source,p,file);
 for(const b of [describe(source,p,'src/other.atto'),describe(source,'pin:other',file)]){
   const ids=new Set(a.declarations.map(x=>x.id));
   assert.ok(b.declarations.every(x=>!ids.has(x.id)));
 }
 const one=describe('fnc send(int x):int{return x;}',p,'src/a.atto');
 assert.equal(get(one,'send').id,'6174746f2e696e6372656d656e74616c2e6465636c2d69642e7631000000000e776f726b73706163653a73686f70460000000a7372632f612e6174746f000000000000000866756e6374696f6e0000000473656e6400000000');
});
test('bad source and invalid identity contexts fail closed',()=>{
 assert.throws(()=>describe(source.replace('f()+1','missing()+1'),p,file));
 assert.throws(()=>describe(source.replace('return 40','return main()'),p,file));
 for(const [pkg,path] of [['',file],[p,'../main.atto'],[p,'/main.atto'],[p,'a\\b.atto']])assert.throws(()=>describe(source,pkg,path));
});

test('direct declaration encoder preserves legacy adapter identity and diagnostics',()=>{
 for(const [pkg,path] of [[p,file],['pin:other','src/other.atto'],[p,'src/é.atto']]){
   const actual=describe(source,pkg,path);
   for(const d of actual.declarations){
     const expected=legacyEncode({package_instance:pkg,scope_kind:'file',scope:path,
       enclosing:[],kind:'function',name:d.name,overload:[]});
     assert.equal(d.id,Buffer.from(expected).toString('hex'));
   }
   assert.deepEqual(get(actual,'main').dependencies,[get(actual,'g').id]);
   assert.deepEqual(get(actual,'g').dependencies,[get(actual,'f').id]);
 }
 for(const [pkg,path] of [['',file],[p,'../main.atto'],[p,'/main.atto']]){
   let expected;
   try{legacyEncode({package_instance:pkg,scope_kind:'file',scope:path,
     enclosing:[],kind:'function',name:'f',overload:[]});}catch(e){expected=e;}
   assert.ok(expected instanceof TypeError);
   assert.throws(()=>describe(source,pkg,path),{name:expected.name,message:expected.message});
 }
});
