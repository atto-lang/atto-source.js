// Trusted Node-only persistent one-generation function memo. The host owns
// the installation, current ledger pin and signing authority. No raw map or
// caller executable text enters the public portable compiler API.
// A valid HMAC is not proof of compiler provenance against a malicious signer.
import {createHash} from 'node:crypto';
import {compileToIR,prepareScalarConsumer} from './compiler.mjs';
import {emitValidated} from './scalar-emission-internal.mjs';
import {installationDigest} from './compiler-cache-identity.node.mjs';
import {encodeCacheKey,admitLedgerRecord} from './compiler-cache-envelope.node.mjs';
import {TrustedArtifactStore} from './compiler-artifact-store.node.mjs';
import {parseStrictJsonReport} from './parity-json-strict.mjs';
const hash=b=>createHash('sha256').update(b).digest('hex');
const LIMIT=4194304;
function decodeMemo(bytes){
 const entries=parseStrictJsonReport(new TextDecoder('utf-8',{fatal:true}).decode(bytes),LIMIT,'fragment generation');
 if(!Array.isArray(entries)||entries.length>512)throw Error('E_CACHE_FRAGMENT: invalid generation');
 const prior=new Map();
 for(const e of entries){
   if(!Array.isArray(e)||e.length!==2||typeof e[0]!=='string'||typeof e[1]!=='string'||
      !e[0].isWellFormed()||!e[1].isWellFormed()||prior.has(e[0]))
     throw Error('E_CACHE_FRAGMENT: invalid entry');
   prior.set(e[0],e[1]);
 }
 return prior;
}
export function compileCachedScalarFragments({root,source,owner,unit,expectedCompilerSha256,
 scope,ledgerRecord,ledgerPin,master,cold=false,metered=false,stable=false}={}){
 if(typeof stable!=='boolean'||typeof cold!=='boolean'||typeof metered!=='boolean')throw Error('E_CACHE_INPUT: invalid fragment options');
 // Validate the entire source first. No cache mutation for invalid source.
 const ir=compileToIR(source);
 return persistPrepared({root,owner,unit,expectedCompilerSha256,scope,ledgerRecord,ledgerPin,master,cold,metered,stable,ir,externalCount:0});
}
// Provider descriptors are snapshotted and fully checked before reading any
// persistent generation. The ordered ABI is part of the container identity;
// generated bindings and the public interface are always rebuilt.
export function compileCachedScalarConsumerFragments({root,source,providerEntries,owner,unit,expectedCompilerSha256,
 scope,ledgerRecord,ledgerPin,master,cold=false,metered=false,stable=false}={}){
 if(typeof stable!=='boolean'||typeof cold!=='boolean'||metered!==false)throw Error('E_CACHE_INPUT: invalid consumer fragment options');
 const {ir,externalCount,publicInterface}=prepareScalarConsumer(source,providerEntries);
 const {code,...stats}=persistPrepared({root,owner,unit,expectedCompilerSha256,scope,ledgerRecord,ledgerPin,master,cold,metered:false,stable,ir,externalCount});
 return Object.freeze({...stats,moduleSource:code,publicInterface});
}
// Internal trusted-module boundary, not a public guest or package API.
// All callers must prepare current checked IR and trusted graph metadata first.
// A finalizer may reject output (e.g. manifest limits) before any publication.
export function persistPrepared({root,owner,unit,expectedCompilerSha256,scope,ledgerRecord,ledgerPin,master,cold,metered,ir,externalCount,graphPlan=null,finalize=null,stable=false}){
 const admitted=admitLedgerRecord(scope,ledgerRecord,ledgerPin,master);admitted.fill(0);
 const compiler=installationDigest(graphPlan?'graph':'scalar');
 if(compiler!==expectedCompilerSha256)throw Error('E_CACHE_COMPILER: installation digest mismatch');
 const bindings=graphPlan?graphPlan.sha256:externalCount?hash(JSON.stringify(ir.functions.slice(0,externalCount).map(({name,params,resultType})=>[name,params,resultType]))):hash('no-imports');
 const key=encodeCacheKey({stage:graphPlan?'scalar-graph-fragment-generation-v1':externalCount?'scalar-consumer-fragment-generation-v1':'scalar-fragment-generation-v1',owner,unitKind:graphPlan?'namespace':'source-unit',unit,compiler,
   toolchain:hash(JSON.stringify([process.versions,process.platform,process.arch])),
   target:hash(graphPlan?'edge-js':'node-esm'),configuration:hash(graphPlan?'bound-scalar-i64-wrap-v1':externalCount?'consumer-scalar-i64-wrap-v1':metered?'metered-scalar-i64-wrap-v1':'closed-scalar-i64-wrap-v1'),
   sources:hash(stable?'generation-by-symbolic-relocation-v1':'generation-by-validated-fragment-v1'),bindings,generated:null,dependencies:graphPlan?graphPlan.dependencies.map(d=>({identity:d.packageId,digest:d.interfaceSha256})):[]});
 const store=new TrustedArtifactStore(root),auth=[scope,ledgerRecord,ledgerPin,master];
 const hit=cold?null:store.load(key,...auth);
 const prior=hit===null?new Map():decodeMemo(hit);
 // The container key deliberately survives source edits; each selected
 // fragment must still match the complete current validated emission key.
 const result=emitValidated(ir,prior,metered,externalCount,stable);
 const artifact=finalize?finalize(result.code):null;
 const bytes=Buffer.from(JSON.stringify([...result.next]),'utf8');
 let retained=false;
 if(bytes.length<=LIMIT){
   try{
     // Avoid needless writes and fsync on unchanged verified generations.
     if(hit===null||!hit.equals(bytes))store.publish(key,bytes,...auth);
     retained=true;
   }catch(e){if(!String(e.message).startsWith('E_CACHE_BUSY:'))throw e;}
 }
 return Object.freeze({key,code:result.code,emitted:result.emitted,reused:result.reused,retained,...(finalize?{artifact}:{})});
}
