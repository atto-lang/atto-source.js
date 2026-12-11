import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync,readFileSync,statSync,writeFileSync,unlinkSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {spawnSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {compile,compileUntrusted} from '../src/compiler.mjs';
import {compileCachedUnifiedScalar as build} from '../src/compiler-fragment-cache.node.mjs';
import {installationDigest} from '../src/compiler-cache-identity.node.mjs';
import {makeLedgerRecord} from '../src/compiler-cache-envelope.node.mjs';
const master=Buffer.alloc(32,7),scope='tenant/unified',ledgerRecord=makeLedgerRecord(scope,1n,master),ledgerPin=createHash('sha256').update(ledgerRecord).digest();
const decls=['fnc f(int x):int{return x+39;}','fnc g():int{return f(1)+1;}','pub fnc main():int{return g()+1;}','fnc unused():int{return 0;}'];
const source=decls.join(' '),reversed=[...decls].reverse().join(' ');
const base={source,owner:'workspace:shop',unit:'main.atto',master,scope,ledgerRecord,ledgerPin,expectedCompilerSha256:installationDigest('scalar')};
const load=code=>import('data:text/javascript;base64,'+Buffer.from(code).toString('base64'));
async function scratch(fn){const root=mkdtempSync(join(tmpdir(),'atto-unified-'));try{return await fn(root)}finally{rmSync(root,{recursive:true,force:true});}}
function same(opts){
 const r=build(opts);
 assert.equal(r.code,opts.metered?compileUntrusted(opts.source):compile(opts.source));
 return r;
}
function counts(r){return [r.converted,r.conversionReused,r.emitted,r.reused,r.retained];}
test('one generation survives process restart and relocates both conversion and emission',async()=>{
 if(process.env.ATTO_UNIFIED_CHILD){
   const r=same({...base,root:process.env.ATTO_UNIFIED_CHILD,source:reversed});
   assert.deepEqual(counts(r),[0,4,0,4,true]);
   assert.equal((await load(r.code)).main(),42n);
   console.log('UNIFIED_CHILD_CONVERSION_4_EMISSION_4');return;
 }
 await scratch(async root=>{
   const opts={...base,root},a=same(opts);
   assert.deepEqual(counts(a),[4,0,4,0,true]);
   const file=join(root,'slot-'+a.key[0]),before=readFileSync(file),inode=statSync(file,{bigint:true}).ino;
   const env={...process.env,ATTO_UNIFIED_CHILD:root};delete env.NODE_TEST_CONTEXT;
   const child=spawnSync(process.execPath,['--test','--test-name-pattern=one generation survives',new URL(import.meta.url).pathname],{env,encoding:'utf8',timeout:60000});
   assert.equal(child.status,0,child.stdout+child.stderr);assert.match(child.stdout,/UNIFIED_CHILD_CONVERSION_4_EMISSION_4/);
   assert.deepEqual(readFileSync(file),before);
   assert.equal(statSync(file,{bigint:true}).ino,inode);
   const b=same({...opts,source:reversed.replace('x+39','x+40')});
   assert.deepEqual(counts(b),[1,3,1,3,true]);
   assert.equal((await load(b.code)).main(),43n);
 });
});
test('all permutations retain one identical canonical generation',()=>scratch(root=>{
 const opts={...base,root},a=same(opts),file=join(root,'slot-'+a.key[0]);
 const before=readFileSync(file),inode=statSync(file,{bigint:true}).ino;
 function* permutations(xs){
   if(!xs.length){yield [];return;}
   for(const x of xs)for(const tail of permutations(xs.filter(y=>y!==x)))yield [x,...tail];
 }
 for(const order of permutations(decls)){
   const r=same({...opts,source:order.join(' ')});
   assert.deepEqual(counts(r),[0,4,0,4,true]);
   assert.deepEqual(readFileSync(file),before);
   assert.equal(statSync(file,{bigint:true}).ino,inode);
 }
}));
test('failed source and cooperative writer contention leave both stages committed together',async()=>scratch(async root=>{
 const opts={...base,root},a=same(opts),file=join(root,'slot-'+a.key[0]),before=readFileSync(file);
 for(const source of [reversed.replace('f(1)','missing(1)'),reversed.replace('int x','int x,int y'),reversed.replace('x+39','main()')]){
   let message;try{compile(source)}catch(e){message=e.message}
   assert.ok(message);assert.throws(()=>build({...opts,source}),e=>e.message===message);
   assert.deepEqual(readFileSync(file),before);
 }
 const pending=join(root,'.pending-slot-'+a.key[0]);writeFileSync(pending,'busy',{mode:0o600,flag:'wx'});
 const source=reversed.replace('x+39','x+40');
 const busy=same({...opts,source});
 assert.deepEqual(counts(busy),[1,3,1,3,false]);
 assert.equal((await load(busy.code)).main(),43n);
 assert.deepEqual(readFileSync(file),before);
 unlinkSync(pending);
 assert.deepEqual(counts(same(opts)),[0,4,0,4,true]);
 assert.deepEqual(counts(same({...opts,source})),[1,3,1,3,true]);
 assert.deepEqual(counts(same({...opts,source,cold:true})),[4,0,4,0,true]);
}));
test('profile identity and cold admission stay distinct',()=>scratch(root=>{
 const opts={...base,root},a=same(opts),b=same({...opts,metered:true});
 assert.notEqual(a.key,b.key);assert.deepEqual(counts(b),[4,0,4,0,true]);
 assert.deepEqual(counts(same({...opts,metered:true})),[0,4,0,4,true]);
 assert.throws(()=>build({...opts,expectedCompilerSha256:'0'.repeat(64)}),/installation digest mismatch/);
 assert.notEqual(same({...opts,owner:'workspace:other'}).key,a.key);
}));

test('distinct package instances sharing a bounded slot cannot reuse one another',()=>scratch(root=>{
 const seen=new Map();let pair;
 for(let i=0;i<17;i++){
   const opts={...base,root,owner:'workspace:eviction-'+i};
   const r=same(opts);assert.deepEqual(counts(r),[4,0,4,0,true]);
   const prior=seen.get(r.key[0]);
   if(prior){pair=[prior,opts];break;}
   seen.set(r.key[0],opts);
 }
 assert.ok(pair,'17 distinct keys must share one of 16 slots');
 const [a,b]=pair;
 const ra=same(a);assert.deepEqual(counts(ra),[4,0,4,0,true]);
 assert.deepEqual(counts(same(a)),[0,4,0,4,true]);
 const rb=same(b);assert.notEqual(rb.key,ra.key);assert.equal(rb.key[0],ra.key[0]);
 assert.deepEqual(counts(rb),[4,0,4,0,true]);
 assert.deepEqual(counts(same(a)),[4,0,4,0,true]);
}));

test('bounded edit histories match cold compiler and preserve generation on rejection',async()=>{
 const variants=[
   {source,expected:42n},
   {source:source.replace('x+39','x+40'),expected:43n},
   {source:decls.slice(0,3).join(' '),expected:42n},
   {source:source.replace('fnc f(','fnc h(').replace('f(1)','h(1)'),expected:42n},
 ];
 const invalid='pub fnc main():int{return missing();}';
 let diagnostic;
 try{compile(invalid)}catch(e){diagnostic=e.message;}
 assert.ok(diagnostic);
 let histories=0,comparisons=0,rejections=0;
 for(const a of variants)for(const b of variants)for(const c of variants){
   await scratch(async root=>{
     const opts={...base,root},initial=same(opts);
     assert.ok(initial.retained);
     assert.equal((await load(initial.code)).main(),42n);
     const file=join(root,'slot-'+initial.key[0]);
     for(const v of [a,b,c]){
       const before=readFileSync(file);
       assert.throws(()=>build({...opts,source:invalid}),e=>e.message===diagnostic);
       assert.deepEqual(readFileSync(file),before);
       rejections++;
       const current=same({...opts,source:v.source});
       assert.equal(current.key,initial.key);
       assert.ok(current.retained);
       assert.equal((await load(current.code)).main(),v.expected);
       comparisons++;
     }
   });
   histories++;
 }
 assert.deepEqual([histories,comparisons,rejections],[64,192,192]);
 console.log('UNIFIED_EDIT_HISTORY_PASS histories=64 cold_guest_comparisons=192 rollback_checks=192');
});
