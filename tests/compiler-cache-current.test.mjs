import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync,mkdtempSync,rmSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createHash} from 'node:crypto';
import {SCALAR_CACHE_FILES,GRAPH_CACHE_FILES,installationDigest} from '../src/compiler-cache-identity.node.mjs';
import {buildCachedScalarGraph,scalarGraphCompilerClosureSha256} from '../src/build-cached-scalar-graph.node.mjs';
import {buildScalarGraph} from '../src/build-scalar-graph.node.mjs';
import {makeLedgerRecord} from '../src/compiler-cache-envelope.node.mjs';
test('current installation lists include every relative static module import in both profiles',()=>{
 for(const files of [SCALAR_CACHE_FILES,GRAPH_CACHE_FILES]){
   assert.equal(new Set(files).size,files.length);
   assert.deepEqual([...files].sort(),files);
   for(const name of files){
     const source=readFileSync(new URL('../src/'+name,import.meta.url),'utf8');
     // Audit current source conventions, not a general ECMAScript parser.
     for(const m of source.matchAll(/^\s*(?:import|export)\s+[^\n]*?from\s*['"]\.\/([^'"]+)['"]/gm))
       assert.ok(files.includes(m[1]),name+' omits '+m[1]);
   }
 }
 assert.notEqual(installationDigest('scalar'),installationDigest('graph'));
});
test('all fingerprint members change cache identity in a disposable fixture installation',async()=>{
 const root=mkdtempSync(join(tmpdir(),'atto-fingerprint-'));
 try{
   for(const name of GRAPH_CACHE_FILES)writeFileSync(join(root,name),readFileSync(new URL('../src/'+name,import.meta.url)));
   const {pathToFileURL}=await import('node:url');
   const m=await import(pathToFileURL(join(root,'compiler-cache-identity.node.mjs')).href);
   const s=m.installationDigest('scalar'),g=m.installationDigest('graph');
   for(const name of GRAPH_CACHE_FILES){
     const p=join(root,name),before=readFileSync(p);
     try{
       writeFileSync(p,Buffer.concat([before,Buffer.from('\n// edit')]));
       assert.notEqual(m.installationDigest('graph'),g);
       if(SCALAR_CACHE_FILES.includes(name))assert.notEqual(m.installationDigest('scalar'),s);
       else assert.equal(m.installationDigest('scalar'),s);
     }finally{writeFileSync(p,before);}
   }
   assert.equal(m.installationDigest('scalar'),s);assert.equal(m.installationDigest('graph'),g);
 }finally{rmSync(root,{recursive:true,force:true});}
});
test('compiled graph cold/warm equivalence, signature invalidation and stable provider snapshots',async()=>{
 const root=mkdtempSync(join(tmpdir(),'atto-cache-graph-current-'));
 const scope='tenant/graph',master=Buffer.alloc(32,7),ledgerRecord=makeLedgerRecord(scope,1n,master);
 const ledgerPin=createHash('sha256').update(ledgerRecord).digest();
 const source='pub fnc main():int{return answer(40);}';
 const p={packageId:'pkg@1',publicInterface:[{name:'value',params:['x'],resultType:'int'}],imports:[{alias:'answer',exportName:'value'}]};
 const base={root,scope,master,ledgerRecord,ledgerPin,source,owner:'example@1',unit:'main.atto',expectedCompilerSha256:scalarGraphCompilerClosureSha256()};
 try{
   let reads=0;
   const proxy=new Proxy(p,{get(){reads++;throw Error('unexpected metadata reread');}});
   const a=buildCachedScalarGraph({...base,providers:[proxy]});
   assert.equal(reads,0);assert.equal(a.emitted,1);
   assert.deepEqual(a.artifact,buildScalarGraph({source,providers:[p]}));
   const b=buildCachedScalarGraph({...base,providers:[p]});
   assert.equal(b.reused,1);assert.equal(a.key,b.key);assert.deepEqual(a.artifact,b.artifact);
   const c=buildCachedScalarGraph({...base,providers:[p],cold:true});
   assert.equal(c.emitted,1);assert.deepEqual(c.artifact,a.artifact);
   const module=await import('data:text/javascript;base64,'+Buffer.from(b.artifact.moduleSource).toString('base64'));
   assert.equal(module.bindProvider([x=>x+2n]).main(),42n);
   assert.equal(module.bindProvider([x=>x+3n]).main(),43n);
   const changed={...p,publicInterface:[{name:'value',params:['y'],resultType:'int'}]};
   const d=buildCachedScalarGraph({...base,providers:[changed]});
   assert.notEqual(d.key,a.key);assert.equal(d.emitted,1);
   assert.throws(()=>buildCachedScalarGraph({...base,providers:[p],cold:'yes'}),/invalid cold flag/);
   assert.throws(()=>buildCachedScalarGraph({...base,providers:[p],expectedCompilerSha256:'0'.repeat(64)}),/installation digest mismatch/);
 }finally{rmSync(root,{recursive:true,force:true});}
});
