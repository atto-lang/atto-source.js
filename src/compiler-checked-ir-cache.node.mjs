// Trusted immutable Node installation and independently pinned ledger only.
// The signer is trusted to publish genuine frontend results. Format validation
// alone does not establish correspondence between arbitrary source and IR.
// This is exact-source scalar IR reuse, not a general ownership or AOT proof.
import {createHash} from 'node:crypto';
import {compileToIR,prepareScalarConsumer,checkedScalarProviderEntries,prepareScalarResolution} from './compiler.mjs';
import {validateScalarIR} from './scalar-ir.mjs';
import {emitValidated} from './scalar-emission-internal.mjs';
import {installationDigest} from './compiler-cache-identity.node.mjs';
import {encodeCacheKey,admitLedgerRecord} from './compiler-cache-envelope.node.mjs';
import {TrustedArtifactStore} from './compiler-artifact-store.node.mjs';
import {parseStrictJsonReport} from './parity-json-strict.mjs';
const hash=b=>createHash('sha256').update(b).digest('hex');
const LIMIT=4*1024*1024;
function readChecked(bytes,sourceDigest){
 const value=parseStrictJsonReport(new TextDecoder('utf-8',{fatal:true}).decode(bytes),LIMIT,'checked scalar IR');
 if(!value||Object.keys(value).sort().join(',')!=='ir,schema,sourceDigest'||
    value.schema!==1||value.sourceDigest!==sourceDigest)throw Error('E_CHECKED_IR: invalid snapshot identity');
 const ir=validateScalarIR(value.ir);
 const canonical=Buffer.from(JSON.stringify({schema:1,sourceDigest,ir}),'utf8');
 if(!canonical.equals(bytes))throw Error('E_CHECKED_IR: noncanonical snapshot');
 return ir;
}
// A single authenticated generation keeps IR and symbolic fragments together.
function readGeneration(bytes){
 const value=parseStrictJsonReport(new TextDecoder('utf-8',{fatal:true}).decode(bytes),LIMIT,'checked fragment generation');
 if(!value||Object.keys(value).sort().join(',')!=='context,fragments,ir,keys,schema,sourceDigest'||
    value.schema!==2||typeof value.sourceDigest!=='string'||!/^[a-f0-9]{64}$/.test(value.sourceDigest)||
    !Array.isArray(value.fragments)||value.fragments.length>512)throw Error('E_CHECKED_IR: invalid combined generation');
 const ir=validateScalarIR(value.ir),prior=new Map();
 const context=JSON.stringify(ir.functions.map(f=>[f.name,f.params.length]));
 if(!Array.isArray(value.keys)||!(value.context===null&&value.keys.length===0||value.context===context&&value.keys.length===ir.functions.length&&value.keys.every(k=>k===null||typeof k==='string'&&k.length<=65536)))throw Error('E_CHECKED_IR: invalid resolution metadata');
 for(const e of value.fragments){
   if(!Array.isArray(e)||e.length!==2||typeof e[0]!=='string'||typeof e[1]!=='string'||prior.has(e[0]))
     throw Error('E_CHECKED_IR: invalid combined fragment');
   prior.set(e[0],e[1]);
 }
 if(!Buffer.from(JSON.stringify({schema:2,sourceDigest:value.sourceDigest,ir,context:value.context,keys:value.keys,fragments:[...prior]}),'utf8').equals(bytes))
   throw Error('E_CHECKED_IR: noncanonical combined generation');
 return {sourceDigest:value.sourceDigest,ir,prior,context:value.context,keys:value.keys};
}
export function compileCachedCheckedScalarIR({root,source,owner,unit,expectedCompilerSha256,
 scope,ledgerRecord,ledgerPin,master,cold=false,metered=false,fragments=false}={}){
 return persistChecked({root,source,owner,unit,expectedCompilerSha256,scope,ledgerRecord,ledgerPin,master,cold,metered,fragments});
}
export function compileCachedCheckedScalarConsumerIR({root,source,providerEntries,owner,unit,expectedCompilerSha256,
 scope,ledgerRecord,ledgerPin,master,cold=false,fragments=false}={}){
 const entries=checkedScalarProviderEntries(providerEntries);
 const {code,publicInterface,...stats}=persistChecked({root,source,owner,unit,expectedCompilerSha256,scope,ledgerRecord,ledgerPin,master,cold,metered:false,entries,fragments});
 return Object.freeze({...stats,moduleSource:code,publicInterface});
}
// Internal trusted-module adapter for graph integration. The graph wrapper owns
// canonical plan creation and manifest admission; no arbitrary guest memo input.
export function persistChecked({root,source,owner,unit,expectedCompilerSha256,
 scope,ledgerRecord,ledgerPin,master,cold,metered,entries=null,graphPlan=null,finalize=null,fragments=false}){
 if(typeof cold!=='boolean'||typeof metered!=='boolean'||typeof fragments!=='boolean')throw Error('E_CACHE_INPUT: invalid checked IR options');
 if(typeof source!=='string'||!source.isWellFormed()||source.length>262144||Buffer.byteLength(source)>262144)
   throw Error('E_CACHE_INPUT: invalid source');
 const admitted=admitLedgerRecord(scope,ledgerRecord,ledgerPin,master);admitted.fill(0);
 const compiler=installationDigest(graphPlan?'graph':'scalar');
 if(compiler!==expectedCompilerSha256)throw Error('E_CACHE_COMPILER: installation digest mismatch');
 const sourceDigest=hash(source);
 const externalCount=entries?.length??0;
 const bindings=graphPlan?graphPlan.sha256:entries?hash(JSON.stringify(entries)):hash('no-imports');
 const key=encodeCacheKey({stage:fragments?(graphPlan?'checked-graph-fragments-v1':entries?'checked-consumer-fragments-v1':'checked-closed-fragments-v1'):graphPlan?'checked-scalar-graph-ir-v1':entries?'checked-scalar-consumer-ir-v1':'checked-scalar-ir-v1',owner,unitKind:graphPlan?'namespace':'source-unit',unit,compiler,
   toolchain:hash(JSON.stringify([process.versions,process.platform,process.arch])),
   target:hash(graphPlan?'edge-js':'node-esm'),configuration:hash(graphPlan?'bound-scalar-i64-wrap-v1':entries?'consumer-scalar-i64-wrap-v1':metered?'metered-scalar-i64-wrap-v1':'closed-scalar-i64-wrap-v1'),
   sources:fragments?hash('checked-ir-symbolic-fragment-generation-v1'):sourceDigest,bindings,generated:null,dependencies:graphPlan?graphPlan.dependencies.map(d=>({identity:d.packageId,digest:d.interfaceSha256})):[]});
 let nextMemo;
 function emit(ir,prior=new Map()){
   let publicInterface;
   if(entries){
     const headers=ir.functions.slice(0,externalCount).map(({name,params,resultType})=>({name,params,resultType}));
     if(JSON.stringify(headers)!==JSON.stringify(entries))throw Error('E_CHECKED_IR: provider header mismatch');
     publicInterface=Object.freeze(ir.functions.slice(externalCount).filter(f=>f.pub).map(({name,params,resultType})=>Object.freeze({name,params:Object.freeze([...params]),resultType})));
     if(!publicInterface.length)throw Error('E_CHECKED_IR: missing public entrypoint');
   }
   const lowered=emitValidated(ir,prior,metered,externalCount,fragments);
   const code=lowered.code;nextMemo=lowered.next;
   const artifact=finalize?finalize({moduleSource:code,publicInterface}):null;
   return {code,...(fragments?{emitted:lowered.emitted,reused:lowered.reused}:{}),...(entries?{publicInterface}:{}),...(finalize?{artifact}:{})};
 }
 const store=new TrustedArtifactStore(root),auth=[scope,ledgerRecord,ledgerPin,master];
 const hit=cold?null:store.load(key,...auth);
 if(fragments){
   const old=hit===null?null:readGeneration(hit);
   const exact=old!==null&&old.sourceDigest===sourceDigest;
   const resolution=exact?{ir:old.ir,context:old.context,keys:old.keys,resolved:0,reused:0}:prepareScalarResolution(source,entries,old);
   const {ir,context,keys}=resolution;
   const result=emit(ir,old?.prior??new Map());
   const bytes=Buffer.from(JSON.stringify({schema:2,sourceDigest,ir,context,keys,fragments:[...nextMemo]}),'utf8');
   let retained=false;
   if(bytes.length<=LIMIT){
     let cacheable=true;
     try{readGeneration(bytes);}catch{cacheable=false;}
     if(cacheable){
       try{if(hit===null||!hit.equals(bytes))store.publish(key,bytes,...auth);retained=true;}
       catch(e){if(!String(e.message).startsWith('E_CACHE_BUSY:'))throw e;}
     }
   }
   return Object.freeze({key,...result,frontendRuns:exact?0:1,checkedIRHits:exact?1:0,resolvedFunctions:resolution.resolved,reusedResolutions:resolution.reused,retained});
 }
 if(hit!==null){
   const ir=readChecked(hit,sourceDigest);
   return Object.freeze({key,...emit(ir),frontendRuns:0,checkedIRHits:1,retained:true});
 }
 const ir=entries?prepareScalarConsumer(source,entries).ir:compileToIR(source);
 // Validate/lower and finalize public manifest before publishing.
 const result=emit(ir);
 const bytes=Buffer.from(JSON.stringify({schema:1,sourceDigest,ir}),'utf8');
 let retained=false;
 if(bytes.length<=LIMIT){
   // The strict receipt parser has a smaller complexity budget than the
   // frontend. Valid but unretainable modules must still compile normally.
   let cacheable=true;
   try{readChecked(bytes,sourceDigest);}catch{cacheable=false;}
   if(cacheable){
     try{store.publish(key,bytes,...auth);retained=true;}
     catch(e){if(!String(e.message).startsWith('E_CACHE_BUSY:'))throw e;}
   }
 }
 return Object.freeze({key,...result,frontendRuns:1,checkedIRHits:0,retained});
}
