// Trusted immutable Node installation and independently pinned ledger only.
// The signer is trusted to publish genuine frontend results. Format validation
// alone does not establish correspondence between arbitrary source and IR.
// This is exact-source scalar IR reuse, not a general ownership or AOT proof.
import {createHash} from 'node:crypto';
import {compileToIR} from './compiler.mjs';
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
 if(typeof cold!=='boolean'||typeof metered!=='boolean')throw Error('E_CACHE_INPUT: invalid checked IR options');
 if(typeof source!=='string'||!source.isWellFormed()||source.length>262144||Buffer.byteLength(source)>262144)
   throw Error('E_CACHE_INPUT: invalid source');
 const admitted=admitLedgerRecord(scope,ledgerRecord,ledgerPin,master);admitted.fill(0);
 const compiler=installationDigest('scalar');
 if(compiler!==expectedCompilerSha256)throw Error('E_CACHE_COMPILER: installation digest mismatch');
 const sourceDigest=hash(source);
 const key=encodeCacheKey({stage:'checked-scalar-ir-v1',owner,unitKind:'source-unit',unit,compiler,
   toolchain:hash(JSON.stringify([process.versions,process.platform,process.arch])),
   target:hash('node-esm'),configuration:hash(metered?'metered-scalar-i64-wrap-v1':'closed-scalar-i64-wrap-v1'),
   sources:sourceDigest,bindings:hash('no-imports'),generated:null,dependencies:[]});
 const store=new TrustedArtifactStore(root),auth=[scope,ledgerRecord,ledgerPin,master];
 const hit=cold?null:store.load(key,...auth);
 if(hit!==null){
   const ir=readChecked(hit,sourceDigest);
   const code=emitValidated(ir,new Map(),metered).code;
   return Object.freeze({key,code,frontendRuns:0,checkedIRHits:1,retained:true});
 }
 const ir=compileToIR(source);
 // Validate/lower before publishing a successful frontend receipt.
 const code=emitValidated(ir,new Map(),metered).code;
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
 return Object.freeze({key,code,frontendRuns:1,checkedIRHits:0,retained});
}
