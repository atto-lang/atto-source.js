import test from 'node:test';
import assert from 'node:assert/strict';
import {compile} from '../src/compiler.mjs';
import {describeQualifiedScalarSource as describe,planScalarSourceChanges as plan} from '../src/scalar-incremental-plan.mjs';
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

test('exhaustive four-node ordered DAG edits match independent union reachability',()=>{
 const names=['a','b','c','main'];
 const edges=[[1,0],[2,0],[2,1],[3,0],[3,1],[3,2]];
 const graphs=Array.from({length:64},(_,mask)=>{
   const calls=names.map(()=>[]);
   edges.forEach(([from,to],bit)=>{if(mask&(1<<bit))calls[from].push(to);});
   const source=names.map((name,i)=>(i===3?'pub ':'')+'fnc '+name+'():int{return '+[String(i+1),...calls[i].map(j=>names[j]+'()')].join('+')+';}').join(' ');
   return {calls,source};
 });
 let worlds=0,negativeWitnesses=0;
 for(const old of graphs)for(const next of graphs){
   const changed=names.filter((_,i)=>old.calls[i].join(',')!==next.calls[i].join(',')).sort();
   const reach=names.map((_,i)=>names.map((_,j)=>i===j||old.calls[i].includes(j)||next.calls[i].includes(j)));
   for(let k=0;k<4;k++)for(let i=0;i<4;i++)for(let j=0;j<4;j++)reach[i][j] ||= reach[i][k]&&reach[k][j];
   const expected=names.filter((_,i)=>names.some((n,j)=>changed.includes(n)&&reach[i][j])).sort();
   const directOnly=names.filter((n,i)=>changed.includes(n)||[...old.calls[i],...next.calls[i]].some(j=>changed.includes(names[j]))).sort();
   if(directOnly.join(',')!==expected.join(','))negativeWitnesses++;
   const actual=plan(old.source,next.source);
   assert.deepEqual(actual.bodyChanged,changed);
   assert.deepEqual(actual.behaviorImpact,expected);
   assert.deepEqual(actual.interfaceImpact,[]);
   assert.deepEqual(actual.fragmentChanged,changed);
   assert.deepEqual(actual.reverseDependencies,names.slice().sort().map(n=>[n,names.filter((_,i)=>next.calls[i].includes(names.indexOf(n))).sort()]));
   worlds++;
 }
 assert.equal(worlds,4096);
 assert.ok(negativeWitnesses>0,'the direct-only negative control must fail');
 console.log('DEPENDENCY_DAG_MODEL|worlds='+worlds+'|direct_only_counterexamples='+negativeWitnesses);
});
test('removed and added callees propagate through the union of old and new graphs',()=>{
 const before='fnc a():int{return 1;} fnc b():int{return a();} pub fnc main():int{return b();}';
 const after='fnc c():int{return 1;} fnc b():int{return c();} pub fnc main():int{return b();}';
 const result=plan(before,after);
 assert.deepEqual(result.removed,['a']);
 assert.deepEqual(result.added,['c']);
 assert.deepEqual(result.bodyChanged,['b']);
 assert.deepEqual(result.interfaceImpact,['a','b','c','main']);
 assert.deepEqual(result.behaviorImpact,['a','b','c','main']);
});
