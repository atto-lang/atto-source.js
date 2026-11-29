import test from 'node:test';
import assert from 'node:assert/strict';
import {compile,compileScalarConsumer,compileUntrusted} from '../src/compiler.mjs';
import {buildScalarGraph} from '../src/build-scalar-graph.node.mjs';
const sig=[{name:'answer',params:['x'],resultType:'int'}];
const source='pub fnc main():int{return answer(40);}';
const ns=code=>import('data:text/javascript;base64,'+Buffer.from(code).toString('base64'));
test('separately bound compiled scalar functions preserve independent provider slots',async()=>{
 const out=compileScalarConsumer(source,sig);
 const module=await ns(out.moduleSource);
 const bindings=[x=>x+2n];
 const first=module.bindProvider(bindings);
 bindings[0]=x=>x+3n;
 const second=module.bindProvider(bindings);
 assert.equal(first.main(),42n);assert.equal(second.main(),43n);assert.equal(first.main(),42n);
 assert.ok(Object.isFrozen(first));assert.equal(Object.getPrototypeOf(first),null);
 assert.deepEqual(Object.keys(first),['main']);
 assert.equal(Object.keys(module).join(','),'bindProvider');
 assert.ok(Object.isFrozen(out.publicInterface[0].params));
});
test('provider arguments and return values are checked at signed i64 boundaries',async()=>{
 const m=await ns(compileScalarConsumer('pub fnc main(int x):int{return answer(x);}',sig).moduleSource);
 const a=m.bindProvider([x=>BigInt.asIntN(64,x+2n)]);
 for(const x of [-(1n<<63n),-1n,0n,40n,(1n<<63n)-1n])assert.equal(a.main(x),BigInt.asIntN(64,x+2n));
 assert.throws(()=>a.main(42),/signed i64/);
 assert.throws(()=>a.main(1n<<63n),/signed i64/);
 for(const wrong of ['42',42,1n<<63n,undefined])assert.throws(()=>m.bindProvider([()=>wrong]).main(1n),/signed i64/);
});
test('provider slot table is captured by descriptors, not mutable or accessor-backed reads',async()=>{
 const m=await ns(compileScalarConsumer(source,sig).moduleSource);
 let reads=0;
 const bad=[x=>x+2n];Object.defineProperty(bad,'0',{get(){reads++;throw Error('getter ran');}});
 for(const v of [bad,Array(1),[],[1],[()=>1n,()=>2n],Object.assign([()=>1n],{extra:true})])assert.throws(()=>m.bindProvider(v),/provider binding/);
 assert.equal(reads,0);
 const proxy=new Proxy([x=>x+2n],{get(){reads++;throw Error('getter ran');}});
 assert.equal(m.bindProvider(proxy).main(),42n);assert.equal(reads,0);
});
test('closed source never resolves external names and consumer admission retains all guarantee gates',()=>{
 assert.throws(()=>compile(source),/unresolved identifier/);
 assert.throws(()=>compileUntrusted(source),/unresolved identifier/);
 for(const [s,entries] of [
 ['pub fnc main():int{return answer();}',sig],
 ['pub fnc main():int{return missing(40);}',sig],
 ['fnc answer(int x):int{return x;} pub fnc main():int{return answer(40);}',sig],
 ['@nocopy pub fnc main():int{return answer(40);}',sig],
 ['@noalloc pub fnc main():int{return answer(40);}',sig],
 ['fnc main():int{return answer(40);}',sig],
 [source,[]],[source,Array(1)]
 ])assert.throws(()=>compileScalarConsumer(s,entries));
});
test('canonical graph build uses numeric dependency slots and no provider source',async()=>{
 const a={packageId:'alpha',publicInterface:sig,imports:[{alias:'left',exportName:'answer'}]};
 const b={packageId:'beta',publicInterface:sig,imports:[{alias:'right',exportName:'answer'}]};
 const source='pub fnc main():int{return left(20)+right(19);}';
 const first=buildScalarGraph({source,providers:[a,b]});
 assert.deepEqual(first,buildScalarGraph({source,providers:[b,a]}));
 const manifest=JSON.parse(first.manifestJson);
 const m=await ns(first.moduleSource);
 assert.equal(m.dependencySha256,manifest.dependencySha256);
 assert.equal(m.bindProvider([x=>x+1n,x=>x+2n]).main(),42n);
 assert.throws(()=>buildScalarGraph({source,providers:[a,{...b,imports:[{alias:'left',exportName:'answer'}]}]}),/ambiguous import/);
});
