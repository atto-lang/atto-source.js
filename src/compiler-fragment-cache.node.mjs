// Trusted Node-only persistent one-generation function memo. The host owns
// the installation, current ledger pin and signing authority. No raw map or
// caller executable text enters the public portable compiler API.
// A valid HMAC is not proof of compiler provenance against a malicious signer.
import {createHash} from 'node:crypto';
import {SCALAR_CONVERSION_SNAPSHOT,SCALAR_EMISSION_SNAPSHOT} from './scalar-conversion-cache-internal.mjs';
import {compileToIR,prepareScalarConsumer,IncrementalSemanticScalarSession} from './compiler.mjs';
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
// Separate format and key domain: symbolic templates never enter the
// numeric fragment cache. Only authenticated, compiler-produced generations.
function decodeSymbolicMemo(bytes){
 const entries=parseStrictJsonReport(new TextDecoder('utf-8',{fatal:true}).decode(bytes),LIMIT,'symbolic template generation');
 return admitSymbolicEntries(entries);
}
function admitSymbolicEntries(entries){
 if(!Array.isArray(entries)||entries.length>512)throw Error('E_CACHE_FRAGMENT: invalid symbolic generation');
 const prior=new Map();
 let references=0;
 for(const e of entries){
   if(!Array.isArray(e)||e.length!==2||typeof e[0]!=='string'||prior.has(e[0]))
     throw Error('E_CACHE_FRAGMENT: invalid symbolic entry');
   const t=e[1];
   if(!t||Array.isArray(t)||typeof t!=='object'||Object.keys(t).length!==2||
      !Object.hasOwn(t,'chunks')||!Object.hasOwn(t,'names')||
      !Array.isArray(t.chunks)||!Array.isArray(t.names)||t.names.length<1||
      t.chunks.length!==t.names.length+1||
      !t.chunks.every(x=>typeof x==='string')||
      !t.names.every(x=>typeof x==='string'&&x.length>0&&x.length<=128))
     throw Error('E_CACHE_FRAGMENT: invalid symbolic template');
   references+=t.names.length;
   if(references>30512)throw Error('E_CACHE_FRAGMENT: symbolic reference budget');
   prior.set(e[0],{chunks:t.chunks,names:t.names});
 }
 return prior;
}
export function compileCachedRelocatableScalarFragments({root,source,owner,unit,expectedCompilerSha256,
 scope,ledgerRecord,ledgerPin,master,cold=false,metered=false}={}){
 if(typeof cold!=='boolean'||typeof metered!=='boolean')throw Error('E_CACHE_INPUT: invalid symbolic fragment options');
 const ir=compileToIR(source);
 return persistPrepared({root,owner,unit,expectedCompilerSha256,scope,ledgerRecord,ledgerPin,master,cold,metered,ir,externalCount:0,relocatable:true});
}
// Trusted persistent conversion pilot. Loaded symbolic data is independently
// checked against the current parser tree; cached node counts, dependencies
// and numeric slots are deliberately absent. Emission uses a fresh memo.
function decodeConversionSnapshot(bytes){
 const entries=parseStrictJsonReport(new TextDecoder('utf-8',{fatal:true}).decode(bytes),LIMIT,'scalar conversion snapshot');
 return admitConversionEntries(entries);
}
function admitConversionEntries(entries){
 if(!Array.isArray(entries)||entries.length>512)throw Error('E_CACHE_CONVERSION: invalid snapshot');
 const seen=new Set();
 for(const e of entries){
   if(!Array.isArray(e)||e.length!==3||typeof e[0]!=='string'||!e[0].length||e[0].length>128||
      seen.has(e[0])||!Array.isArray(e[1])||e[1].length>128||
      !e[1].every(p=>typeof p==='string'&&p.length>0&&p.length<=128)||
      !e[2]||typeof e[2]!=='object'||Array.isArray(e[2]))
     throw Error('E_CACHE_CONVERSION: invalid entry');
   seen.add(e[0]);
 }
 return entries;
}
export function compileCachedSemanticScalar({root,source,owner,unit,expectedCompilerSha256,
 scope,ledgerRecord,ledgerPin,master,cold=false,metered=false}={}){
 if(typeof cold!=='boolean'||typeof metered!=='boolean')throw Error('E_CACHE_INPUT: invalid conversion options');
 const admitted=admitLedgerRecord(scope,ledgerRecord,ledgerPin,master);admitted.fill(0);
 const compiler=installationDigest('scalar');
 if(compiler!==expectedCompilerSha256)throw Error('E_CACHE_COMPILER: installation digest mismatch');
 const key=encodeCacheKey({stage:'scalar-verified-symbolic-conversion-v1',owner,unitKind:'source-unit',unit,compiler,
   toolchain:hash(JSON.stringify([process.versions,process.platform,process.arch])),
   target:hash('node-esm'),configuration:hash(metered?'metered-scalar-i64-wrap-v1':'closed-scalar-i64-wrap-v1'),
   sources:hash('generation-by-verified-conversion-v1'),bindings:hash('no-imports'),generated:null,dependencies:[]});
 const store=new TrustedArtifactStore(root),auth=[scope,ledgerRecord,ledgerPin,master];
 const hit=cold?null:store.load(key,...auth);
 const session=new IncrementalSemanticScalarSession();
 if(hit!==null)session[SCALAR_CONVERSION_SNAPSHOT](decodeConversionSnapshot(hit));
 const result=session.build(source,{cold,metered});
 const bytes=Buffer.from(JSON.stringify(session[SCALAR_CONVERSION_SNAPSHOT]()),'utf8');
 let retained=false,admissible=bytes.length<=LIMIT;
 if(admissible){try{decodeConversionSnapshot(bytes);}catch{admissible=false;}}
 if(admissible){
   try{
     if(hit===null||!hit.equals(bytes))store.publish(key,bytes,...auth);
     retained=true;
   }catch(e){if(!String(e.message).startsWith('E_CACHE_BUSY:'))throw e;}
 }
 return Object.freeze({...result,key,retained});
}
// A generation is published once, only after both conversion and emission
// complete. One bounded authenticated payload, not two independently updated
// slots. A cache miss (including eviction) never changes compilation semantics.
// The conversion relation is checked anew; executable templates still require
// the existing trusted compiler/signer provenance assumption.
function decodeUnifiedGeneration(bytes){
 const value=parseStrictJsonReport(new TextDecoder('utf-8',{fatal:true}).decode(bytes),LIMIT,'unified scalar generation');
 if(!Array.isArray(value)||value.length!==3||value[0]!==1)
   throw Error('E_CACHE_GENERATION: invalid version or shape');
 return {conversion:admitConversionEntries(value[1]),emission:admitSymbolicEntries(value[2])};
}
const ordered=entries=>entries.sort((a,b)=>a[0]<b[0]?-1:a[0]>b[0]?1:0);
export function compileCachedUnifiedScalar({root,source,owner,unit,expectedCompilerSha256,
 scope,ledgerRecord,ledgerPin,master,cold=false,metered=false}={}){
 if(typeof cold!=='boolean'||typeof metered!=='boolean')throw Error('E_CACHE_INPUT: invalid unified options');
 const admitted=admitLedgerRecord(scope,ledgerRecord,ledgerPin,master);admitted.fill(0);
 const compiler=installationDigest('scalar');
 if(compiler!==expectedCompilerSha256)throw Error('E_CACHE_COMPILER: installation digest mismatch');
 const key=encodeCacheKey({stage:'scalar-unified-generation-v1',owner,unitKind:'source-unit',unit,compiler,
   toolchain:hash(JSON.stringify([process.versions,process.platform,process.arch])),
   target:hash('node-esm'),configuration:hash(metered?'metered-scalar-i64-wrap-v1':'closed-scalar-i64-wrap-v1'),
   sources:hash('generation-by-verified-conversion-and-symbolic-template-v1'),bindings:hash('no-imports'),generated:null,dependencies:[]});
 const store=new TrustedArtifactStore(root),auth=[scope,ledgerRecord,ledgerPin,master];
 const hit=cold?null:store.load(key,...auth);
 const session=new IncrementalSemanticScalarSession();
 if(hit!==null){
   const prior=decodeUnifiedGeneration(hit);
   session[SCALAR_CONVERSION_SNAPSHOT](prior.conversion);
   session[SCALAR_EMISSION_SNAPSHOT](prior.emission);
 }
 const result=session.build(source,{cold,metered});
 const bytes=Buffer.from(JSON.stringify([1,
   ordered(session[SCALAR_CONVERSION_SNAPSHOT]()),
   ordered(session[SCALAR_EMISSION_SNAPSHOT]())]),'utf8');
 let retained=false,admissible=bytes.length<=LIMIT;
 if(admissible){try{decodeUnifiedGeneration(bytes);}catch{admissible=false;}}
 if(admissible){
   try{
     if(hit===null||!hit.equals(bytes))store.publish(key,bytes,...auth);
     retained=true;
   }catch(e){if(!String(e.message).startsWith('E_CACHE_BUSY:'))throw e;}
 }
 return Object.freeze({...result,key,retained});
}
export function compileCachedScalarFragments({root,source,owner,unit,expectedCompilerSha256,
 scope,ledgerRecord,ledgerPin,master,cold=false,metered=false}={}){
 if(typeof cold!=='boolean'||typeof metered!=='boolean')throw Error('E_CACHE_INPUT: invalid fragment options');
 // Validate the entire source first. No cache mutation for invalid source.
 const ir=compileToIR(source);
 return persistPrepared({root,owner,unit,expectedCompilerSha256,scope,ledgerRecord,ledgerPin,master,cold,metered,ir,externalCount:0});
}
// Provider descriptors are snapshotted and fully checked before reading any
// persistent generation. The ordered ABI is part of the container identity;
// generated bindings and the public interface are always rebuilt.
export function compileCachedScalarConsumerFragments({root,source,providerEntries,owner,unit,expectedCompilerSha256,
 scope,ledgerRecord,ledgerPin,master,cold=false,metered=false}={}){
 if(typeof cold!=='boolean'||metered!==false)throw Error('E_CACHE_INPUT: invalid consumer fragment options');
 const {ir,externalCount,publicInterface}=prepareScalarConsumer(source,providerEntries);
 const {code,...stats}=persistPrepared({root,owner,unit,expectedCompilerSha256,scope,ledgerRecord,ledgerPin,master,cold,metered:false,ir,externalCount});
 return Object.freeze({...stats,moduleSource:code,publicInterface});
}
function persistPrepared({root,owner,unit,expectedCompilerSha256,scope,ledgerRecord,ledgerPin,master,cold,metered,ir,externalCount,relocatable=false}){
 const admitted=admitLedgerRecord(scope,ledgerRecord,ledgerPin,master);admitted.fill(0);
 const compiler=installationDigest('scalar');
 if(compiler!==expectedCompilerSha256)throw Error('E_CACHE_COMPILER: installation digest mismatch');
 const bindings=externalCount?hash(JSON.stringify(ir.functions.slice(0,externalCount).map(({name,params,resultType})=>[name,params,resultType]))):hash('no-imports');
 const key=encodeCacheKey({stage:relocatable?'scalar-symbolic-template-generation-v1':externalCount?'scalar-consumer-fragment-generation-v1':'scalar-fragment-generation-v1',owner,unitKind:'source-unit',unit,compiler,
   toolchain:hash(JSON.stringify([process.versions,process.platform,process.arch])),
   target:hash('node-esm'),configuration:hash(externalCount?'consumer-scalar-i64-wrap-v1':metered?'metered-scalar-i64-wrap-v1':'closed-scalar-i64-wrap-v1'),
   sources:hash('generation-by-validated-fragment-v1'),bindings,generated:null,dependencies:[]});
 const store=new TrustedArtifactStore(root),auth=[scope,ledgerRecord,ledgerPin,master];
 const hit=cold?null:store.load(key,...auth);
 const prior=hit===null?new Map():relocatable?decodeSymbolicMemo(hit):decodeMemo(hit);
 // The container key deliberately survives source edits; each selected
 // fragment must still match the complete current validated emission key.
 const result=emitValidated(ir,prior,metered,externalCount,relocatable);
 const bytes=Buffer.from(JSON.stringify([...result.next]),'utf8');
 let retained=false;
 // Never retain a symbolic generation that its own bounded reader rejects.
 let admissible=bytes.length<=LIMIT;
 if(admissible&&relocatable){try{decodeSymbolicMemo(bytes);}catch{admissible=false;}}
 if(admissible){
   try{
     // Avoid needless writes and fsync on unchanged verified generations.
     if(hit===null||!hit.equals(bytes))store.publish(key,bytes,...auth);
     retained=true;
   }catch(e){if(!String(e.message).startsWith('E_CACHE_BUSY:'))throw e;}
 }
 return Object.freeze({key,code:result.code,emitted:result.emitted,reused:result.reused,retained});
}
