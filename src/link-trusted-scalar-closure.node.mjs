// Runtime-only transitive linker. Trusted precompiled scalar ESM only.
// All supplied bytes and the exact release lock are admitted before evaluation.
// This is not a sandbox, signature verifier, hot upgrade or unload mechanism.
import {canonicalDependencyPlan,hashText} from './scalar-dependency-plan.mjs';
import {resolveScalarClosure} from './scalar-transitive-plan.mjs';
import {scalarInterface} from './scalar-package-interface.mjs';
import {readVerifiedPackage} from './package-admission.mjs';
import {snapshotIRData} from './ir-data-snapshot.mjs';
import {parseStrictJsonReport} from './parity-json-strict.mjs';
const SHA=/^[a-f0-9]{64}$/;
const fail=m=>{throw Error('E_SCALAR_CLOSURE_LINK: '+m);};
const pin=v=>typeof v==='string'&&SHA.test(v);
const KEYS='dependencies,dependencySha256,interfaceSha256,moduleSha256,publicInterface,schemaVersion,sourceSha256,target';
const ID=/^[A-Za-z0-9][A-Za-z0-9._@/-]{0,127}$/;
const id=v=>typeof v==='string'&&ID.test(v)&&v.split('/').every(p=>p&&p!=='.'&&p!=='..');
const exact=(v,keys)=>v!==null&&typeof v==='object'&&!Array.isArray(v)&&Object.keys(v).sort().join(',')===keys;
const i64=v=>{if(typeof v!=='bigint'||v<-(1n<<63n)||v>(1n<<63n)-1n)fail('invalid signed i64');return v;};
async function importNamespace(base64){
  const spec='data:text/javascript;base64,'+base64;
  const wrapper='export * as ns from '+JSON.stringify(spec)+';';
  // Never resolve an async function with the target namespace itself: its
  // callable then would be assimilated again. Return the inert wrapper.
  return import('data:text/javascript;base64,'+Buffer.from(wrapper).toString('base64'));
}
function admitConsumer(p){
  if(!exact(p.artifact,'manifestJson,moduleSource')||![p.expectedManifestSha256,p.expectedModuleSha256,p.expectedDependencySha256].every(pin))fail('invalid consumer pins');
  const {manifestJson,moduleSource}=p.artifact;
  if(typeof manifestJson!=='string'||!manifestJson.isWellFormed()||manifestJson.length>65536||Buffer.byteLength(manifestJson)>65536||
     typeof moduleSource!=='string'||!moduleSource.isWellFormed()||moduleSource.length>4194304||Buffer.byteLength(moduleSource)>4194304||
     hashText(manifestJson)!==p.expectedManifestSha256||hashText(moduleSource)!==p.expectedModuleSha256)fail('consumer digest or size mismatch');
  const m=parseStrictJsonReport(manifestJson,65536,'closure consumer');
  if(!m||Object.keys(m).sort().join(',')!==KEYS||m.schemaVersion!==2||m.target!=='edge-js'||
     m.moduleSha256!==p.expectedModuleSha256||!pin(m.sourceSha256)||m.dependencySha256!==p.expectedDependencySha256)fail('consumer manifest mismatch');
  const plan=canonicalDependencyPlan(m.dependencies),abi=scalarInterface(m.publicInterface,'edge-js');
  if(plan.sha256!==m.dependencySha256||JSON.stringify(plan.dependencies)!==JSON.stringify(m.dependencies)||
     abi.sha256!==m.interfaceSha256||JSON.stringify(abi.entries)!==JSON.stringify(m.publicInterface))fail('noncanonical consumer manifest');
  return {dependencies:plan.dependencies,publicInterface:abi.entries,dependencySha256:plan.sha256,base64:Buffer.from(moduleSource).toString('base64')};
}
export async function linkTrustedScalarClosure(input={}){
  // Snapshot the complete release request before the first await. No ordinary
  // reads or spread of unverified options; descriptor Proxy traps can execute.
  const request=snapshotIRData(input,fail,{maxNodes:4096,maxDepth:6,requireEnumerableArrayElements:true});
  if(!exact(request,'expectedLockSha256,packages,root'))fail('invalid release request');
  const {root,packages:records,expectedLockSha256}=request;
  if(!id(root)||!pin(expectedLockSha256)||!Array.isArray(records)||records.length<1||records.length>64)fail('invalid release inventory or lock pin');
  const seen=new Set();
  for(const p of records){
    if(!p||!id(p.packageId)||seen.has(p.packageId))fail('duplicate or invalid package identity');
    seen.add(p.packageId);
    if(p.kind==='leaf'){
      if(!exact(p,'kind,options,packageId')||
         !exact(p.options,'directory,expectedCompilerSha,expectedInterfaceSha256,expectedManifestSha256,expectedModuleSha256,expectedSourceSha256,target')||
         typeof p.options.directory!=='string'||!p.options.directory||p.options.target!=='edge-js'||
         typeof p.options.expectedCompilerSha!=='string'||!/^[0-9a-f]{40}$/.test(p.options.expectedCompilerSha)||
         ![p.options.expectedInterfaceSha256,p.options.expectedManifestSha256,p.options.expectedModuleSha256,p.options.expectedSourceSha256].every(pin))fail('invalid leaf pins');
    }else if(p.kind==='consumer'){
      if(!exact(p,'artifact,expectedDependencySha256,expectedManifestSha256,expectedModuleSha256,kind,packageId'))fail('invalid consumer record');
    }else fail('invalid package kind');
  }
  const admitted=new Map(),inventory=[];
  let bytes=0;
  for(const p of records){
    if(typeof p.packageId!=='string'||admitted.has(p.packageId))fail('duplicate or invalid package identity');
    let v,manifestSha256,moduleSha256;
    if(p.kind==='leaf'){
      const o=p.options;
      if(!o||o.target!=='edge-js'||!pin(o.expectedInterfaceSha256))fail('invalid leaf pins');
      const a=await readVerifiedPackage(o);
      if(a.manifest.schemaVersion!==2)fail('legacy leaf forbidden');
      v={dependencies:[],publicInterface:a.manifest.publicInterface,base64:a.moduleBase64};
      manifestSha256=o.expectedManifestSha256;moduleSha256=o.expectedModuleSha256;
    }else if(p.kind==='consumer'){
      v=admitConsumer(p);manifestSha256=p.expectedManifestSha256;moduleSha256=p.expectedModuleSha256;
    }else fail('invalid package kind');
    bytes+=v.base64.length;
    if(bytes>33554432)fail('closure snapshot budget exceeded');
    admitted.set(p.packageId,{...v,kind:p.kind});
    inventory.push({packageId:p.packageId,manifestSha256,moduleSha256,publicInterface:v.publicInterface,dependencies:v.dependencies});
  }
  const closure=resolveScalarClosure(root,inventory);
  if(closure.lockSha256!==expectedLockSha256)fail('release lock mismatch');
  const bound=new Map();
  for(const id of closure.order){
    const v=admitted.get(id),{ns}=await importNamespace(v.base64);
    let api=ns;
    if(v.kind==='consumer'){
      const binder=Object.getOwnPropertyDescriptor(ns,'bindProvider')?.value;
      if(Object.getOwnPropertyNames(ns).sort().join(',')!=='bindProvider,dependencySha256'||
         typeof binder!=='function'||binder.length!==1||Object.getOwnPropertyDescriptor(ns,'dependencySha256')?.value!==v.dependencySha256)fail('consumer exports mismatch');
      const bindings=v.dependencies.flatMap(d=>d.imports.map(i=>bound.get(d.packageId)[i.exportName]));
      api=binder(Object.freeze(bindings));
      if(!api||Object.getPrototypeOf(api)!==null||!Object.isFrozen(api)||Reflect.ownKeys(api).length!==v.publicInterface.length)fail('bound exports mismatch');
    }else if(Object.getOwnPropertyNames(ns).length!==v.publicInterface.length)fail('leaf exports mismatch');
    const checked=Object.create(null);
    for(const e of v.publicInterface){
      const d=Object.getOwnPropertyDescriptor(api,e.name);
      if(!d||typeof d.value!=='function'||d.value.length!==e.params.length)fail('public signature mismatch');
      const fn=d.value;
      checked[e.name]=(...args)=>{
        if(args.length!==e.params.length)fail('invocation arity mismatch');
        // Stay in the already-reviewed scalar ABI. No JSON encode/decode or
        // intermediate argument array per dependency call. JS rest/BigInt
        // storage still prevents a zero-GC engine guarantee.
        for(let i=0;i<args.length;i++)i64(args[i]);
        return i64(fn(...args));
      };
    }
    bound.set(id,Object.freeze(checked));
  }
  return bound.get(root);
}
