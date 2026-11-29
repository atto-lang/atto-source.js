// Trusted immutable Node installation and independently pinned ledger only.
// The signer is trusted to publish genuine frontend results. Format validation
// alone does not establish correspondence between arbitrary source and IR.
// This is exact-source scalar IR reuse, not a general ownership or AOT proof.
import {createHash} from 'node:crypto';
import {compileToIR,prepareScalarConsumer,checkedScalarProviderEntries} from './compiler.mjs';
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
export function compileCachedCheckedScalarIR({root,source,owner,unit,expectedCompilerSha256,
 scope,ledgerRecord,ledgerPin,master,cold=false,metered=false}={}){
 return persistChecked({root,source,owner,unit,expectedCompilerSha256,scope,ledgerRecord,ledgerPin,master,cold,metered});
}
export function compileCachedCheckedScalarConsumerIR({root,source,providerEntries,owner,unit,expectedCompilerSha256,
 scope,ledgerRecord,ledgerPin,master,cold=false}={}){
 const entries=checkedScalarProviderEntries(providerEntries);
 const {code,publicInterface,...stats}=persistChecked({root,source,owner,unit,expectedCompilerSha256,scope,ledgerRecord,ledgerPin,master,cold,metered:false,entries});
 return Object.freeze({...stats,moduleSource:code,publicInterface});
}
// Internal trusted-module adapter for graph integration. The graph wrapper owns
// canonical plan creation and manifest admission; no arbitrary guest memo input.
export function persistChecked({root,source,owner,unit,expectedCompilerSha256,
 scope,ledgerRecord,ledgerPin,master,cold,metered,entries=null,graphPlan=null,finalize=null}){
 if(typeof cold!=='boolean'||typeof metered!=='boolean')throw Error('E_CACHE_INPUT: invalid checked IR options');
 if(typeof source!=='string'||!source.isWellFormed()||source.length>262144||Buffer.byteLength(source)>262144)
   throw Error('E_CACHE_INPUT: invalid source');
 const admitted=admitLedgerRecord(scope,ledgerRecord,ledgerPin,master);admitted.fill(0);
 const compiler=installationDigest(graphPlan?'graph':'scalar');
 if(compiler!==expectedCompilerSha256)throw Error('E_CACHE_COMPILER: installation digest mismatch');
 const sourceDigest=hash(source);
 const externalCount=entries?.length??0;
 const bindings=graphPlan?graphPlan.sha256:entries?hash(JSON.stringify(entries)):hash('no-imports');
 const key=encodeCacheKey({stage:graphPlan?'checked-scalar-graph-ir-v1':entries?'checked-scalar-consumer-ir-v1':'checked-scalar-ir-v1',owner,unitKind:graphPlan?'namespace':'source-unit',unit,compiler,
   toolchain:hash(JSON.stringify([process.versions,process.platform,process.arch])),
   target:hash(graphPlan?'edge-js':'node-esm'),configuration:hash(graphPlan?'bound-scalar-i64-wrap-v1':entries?'consumer-scalar-i64-wrap-v1':metered?'metered-scalar-i64-wrap-v1':'closed-scalar-i64-wrap-v1'),
   sources:sourceDigest,bindings,generated:null,dependencies:graphPlan?graphPlan.dependencies.map(d=>({identity:d.packageId,digest:d.interfaceSha256})):[]});
 function emit(ir){
   let publicInterface;
   if(entries){
     const headers=ir.functions.slice(0,externalCount).map(({name,params,resultType})=>({name,params,resultType}));
     if(JSON.stringify(headers)!==JSON.stringify(entries))throw Error('E_CHECKED_IR: provider header mismatch');
     publicInterface=Object.freeze(ir.functions.slice(externalCount).filter(f=>f.pub).map(({name,params,resultType})=>Object.freeze({name,params:Object.freeze([...params]),resultType})));
     if(!publicInterface.length)throw Error('E_CHECKED_IR: missing public entrypoint');
   }
   const code=emitValidated(ir,new Map(),metered,externalCount).code;
   const artifact=finalize?finalize({moduleSource:code,publicInterface}):null;
   return {code,...(entries?{publicInterface}:{}),...(finalize?{artifact}:{})};
 }
 const store=new TrustedArtifactStore(root),auth=[scope,ledgerRecord,ledgerPin,master];
 const hit=cold?null:store.load(key,...auth);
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
