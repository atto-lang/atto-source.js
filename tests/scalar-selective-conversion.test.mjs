import test from 'node:test';
import assert from 'node:assert/strict';
import {compile,compileUntrusted,IncrementalSemanticScalarSession} from '../src/compiler.mjs';
const decls=['fnc f(int x):int{return x+39;}','fnc g():int{return f(1)+1;}','pub fnc main():int{return g()+1;}','fnc unused():int{return 0;}'];
const source=decls.join(' ');
const load=code=>import('data:text/javascript;base64,'+Buffer.from(code).toString('base64'));
const same=(session,src,options={})=>{
 const warm=session.build(src,options);
 assert.equal(warm.code,options.metered?compileUntrusted(src):compile(src));
 return warm;
};
test('localized edits reuse parser-to-IR conversion and symbolic emission',async()=>{
 const s=new IncrementalSemanticScalarSession();
 assert.equal(same(s,source).converted,4);
 let r=same(s,source.replace('x+39','x+40'));
 assert.equal(r.converted,1);assert.equal(r.conversionReused,3);
 assert.equal(r.emitted,1);assert.equal(r.reused,3);
 assert.equal((await load(r.code)).main(),43n);
 r=same(s,source.replace('x+39','x+40'));
 assert.equal(r.converted,0);assert.equal(r.conversionReused,4);
});
test('numeric slot shifts invalidate only dependent conversions, not templates',()=>{
 const s=new IncrementalSemanticScalarSession();same(s,source);
 let r=same(s,[...decls].reverse().join(' '));
 assert.equal(r.converted,2);assert.equal(r.conversionReused,2);
 assert.equal(r.emitted,0);assert.equal(r.reused,4);
 r=same(s,'fnc inserted():int{return 9;} '+[...decls].reverse().join(' '));
 assert.equal(r.converted,3);assert.equal(r.conversionReused,2);
 assert.equal(r.emitted,1);assert.equal(r.reused,4);
});
test('changed arity, missing names and global cycles reject with cold diagnostics and roll back',()=>{
 const s=new IncrementalSemanticScalarSession();same(s,source);
 const bad=[source.replace('int x','int x,int y'),source.replace(decls[0],''),source.replace('x+39','main()')];
 for(const src of bad){
   let expected;try{compile(src)}catch(e){expected=e.message}
   assert.ok(expected);
   assert.throws(()=>s.build(src),e=>e.message===expected);
   const r=same(s,source);assert.equal(r.conversionReused,4);assert.equal(r.reused,4);
 }
});
test('parameter rebinding, profile change and cold mode retain full checks',()=>{
 const s=new IncrementalSemanticScalarSession();same(s,source);
 const renamed=source.replace('int x','int y').replace('x+39','y+39');
 let r=same(s,renamed);assert.equal(r.converted,1);assert.equal(r.conversionReused,3);
 r=same(s,renamed,{metered:true});assert.equal(r.conversionReused,4);assert.equal(r.emitted,4);
 r=same(s,renamed,{cold:true});assert.equal(r.converted,4);assert.equal(r.emitted,4);
});
