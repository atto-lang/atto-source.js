// Trusted Node-only persistent one-generation function memo. The host owns
// the installation, current ledger pin and signing authority. No raw map or
// caller executable text enters the public portable compiler API.
// A valid HMAC is not proof of compiler provenance against a malicious signer.
import {createHash} from 'node:crypto';
import {compileToIR,prepareScalarConsumer} from './compiler.mjs';
import {describeQualifiedScalarIR} from './scalar-incremental-plan.mjs';
import {emitValidated} from './scalar-emission-internal.mjs';
import {installationDigest} from './compiler-cache-identity.node.mjs';
import {encodeCacheKey,admitLedgerRecord} from './compiler-cache-envelope.node.mjs';
import {TrustedArtifactStore} from './compiler-artifact-store.node.mjs';
import {parseStrictJsonReport} from './parity-json-strict.mjs';
const hash=b=>createHash('sha256').update(b).digest('hex');
const LIMIT=4194304;
function decodeEntries(entries){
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
function decodeMemo(bytes){
 return decodeEntries(parseStrictJsonReport(new TextDecoder('utf-8',{fatal:true}).decode(bytes),LIMIT,'fragment generation'));
}
function qualifiedRows(ir,owner,unit){
 const {declarations}=describeQualifiedScalarIR(ir,owner,unit);
 return declarations.map(d=>[d.id,hash(JSON.stringify(d.signature)),hash(JSON.stringify(d.semanticBody)),d.dependencies]);
}
function checkedRows(rows){
 if(!Array.isArray(rows)||rows.length>512)throw Error('E_CACHE_FRAGMENT: invalid declaration evidence');
 const ids=new Set();
 const isId=s=>typeof s==='string'&&s.length>0&&s.length<=131072&&/^(?:[0-9a-f]{2})+$/.test(s);
 const isHash=s=>typeof s==='string'&&/^[0-9a-f]{64}$/.test(s);
 let last='';
 for(const r of rows){
   if(!Array.isArray(r)||r.length!==4||!isId(r[0])||r[0]<=last||!isHash(r[1])||!isHash(r[2])||!Array.isArray(r[3])||r[3].length>512||
      r[3].some((d,i)=>!isId(d)||(i>0&&r[3][i-1]>=d)))throw Error('E_CACHE_FRAGMENT: invalid declaration evidence');
   ids.add(r[0]);last=r[0];
 }
 for(const r of rows)if(r[3].some(d=>!ids.has(d)))throw Error('E_CACHE_FRAGMENT: missing declaration dependency');
 return rows;
}
function changes(previous,current){
 const before=new Map(previous.map(r=>[r[0],r])),after=new Map(current.map(r=>[r[0],r]));
 const added=[],removed=[],interfaceChanged=[],bodyChanged=[];
 for(const [id,row] of after){
   const old=before.get(id);
   if(!old)added.push(id);
   else{
     if(old[1]!==row[1])interfaceChanged.push(id);
     if(old[2]!==row[2]||JSON.stringify(old[3])!==JSON.stringify(row[3]))bodyChanged.push(id);
   }
 }
 for(const id of before.keys())if(!after.has(id))removed.push(id);
 const reverse=new Map();
 for(const rows of [previous,current])for(const [id,,,deps] of rows)for(const dep of deps){
   if(!reverse.has(dep))reverse.set(dep,new Set());
   reverse.get(dep).add(id);
 }
 const seen=new Set([...added,...removed,...interfaceChanged,...bodyChanged]),queue=[...seen];
 for(let i=0;i<queue.length;i++)for(const id of reverse.get(queue[i])??[])if(!seen.has(id)){seen.add(id);queue.push(id);}
 return Object.freeze({added:Object.freeze(added),removed:Object.freeze(removed),interfaceChanged:Object.freeze(interfaceChanged),
   bodyChanged:Object.freeze(bodyChanged),behaviorImpact:Object.freeze([...seen].sort())});
}
// Opt-in closed scalar profile: persist diagnostic fingerprints alongside
// emission templates in the same authenticated artifact. Full source checking
// remains mandatory and historical evidence never authorizes compilation.
export function compileCachedQualifiedScalarFragments({root,source,owner,unit,expectedCompilerSha256,
 scope,ledgerRecord,ledgerPin,master,cold=false,metered=false}={}){
 if(typeof cold!=='boolean'||typeof metered!=='boolean')throw Error('E_CACHE_INPUT: invalid fragment options');
 const ir=compileToIR(source);
 return persistPrepared({root,owner,unit,expectedCompilerSha256,scope,ledgerRecord,ledgerPin,master,cold,metered,ir,externalCount:0,qualified:true});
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
function persistPrepared({root,owner,unit,expectedCompilerSha256,scope,ledgerRecord,ledgerPin,master,cold,metered,ir,externalCount,qualified=false}){
 const admitted=admitLedgerRecord(scope,ledgerRecord,ledgerPin,master);admitted.fill(0);
 const compiler=installationDigest('scalar');
 if(compiler!==expectedCompilerSha256)throw Error('E_CACHE_COMPILER: installation digest mismatch');
 const bindings=externalCount?hash(JSON.stringify(ir.functions.slice(0,externalCount).map(({name,params,resultType})=>[name,params,resultType]))):hash('no-imports');
 const key=encodeCacheKey({stage:qualified?'scalar-qualified-fragment-generation-v1':externalCount?'scalar-consumer-fragment-generation-v1':'scalar-fragment-generation-v1',owner,unitKind:'source-unit',unit,compiler,
   toolchain:hash(JSON.stringify([process.versions,process.platform,process.arch])),
   target:hash('node-esm'),configuration:hash(externalCount?'consumer-scalar-i64-wrap-v1':metered?'metered-scalar-i64-wrap-v1':'closed-scalar-i64-wrap-v1'),
   sources:hash('generation-by-validated-fragment-v1'),bindings,generated:null,dependencies:[]});
 const store=new TrustedArtifactStore(root),auth=[scope,ledgerRecord,ledgerPin,master];
 const hit=cold?null:store.load(key,...auth);
 let prior=new Map(),previous=[],current;
 if(qualified){
   current=checkedRows(qualifiedRows(ir,owner,unit));
   if(hit!==null){
     const doc=parseStrictJsonReport(new TextDecoder('utf-8',{fatal:true}).decode(hit),LIMIT,'qualified fragment generation');
     if(!Array.isArray(doc)||doc.length!==3||doc[0]!=='atto-qualified-fragments-v1')throw Error('E_CACHE_FRAGMENT: invalid qualified generation');
     prior=decodeEntries(doc[1]);previous=checkedRows(doc[2]);
   }
 }else if(hit!==null)prior=decodeMemo(hit);
 // The container key deliberately survives source edits; each selected
 // fragment must still match the complete current validated emission key.
 const result=emitValidated(ir,prior,metered,externalCount);
 const bytes=Buffer.from(JSON.stringify(qualified?['atto-qualified-fragments-v1',[...result.next],current]:[...result.next]),'utf8');
 let retained=false;
 if(bytes.length<=LIMIT){
   try{
     // Avoid needless writes and fsync on unchanged verified generations.
     if(hit===null||!hit.equals(bytes))store.publish(key,bytes,...auth);
     retained=true;
   }catch(e){if(!String(e.message).startsWith('E_CACHE_BUSY:'))throw e;}
 }
 return Object.freeze({key,code:result.code,emitted:result.emitted,reused:result.reused,retained,...(qualified?{changes:changes(previous,current)}:{})});
}
