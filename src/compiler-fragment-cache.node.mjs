// Trusted Node-only persistent one-generation function memo. The host owns
// the installation, current ledger pin and signing authority. No raw map or
// caller executable text enters the public portable compiler API.
// A valid HMAC is not proof of compiler provenance against a malicious signer.
import {createHash} from 'node:crypto';
import {compileToIR} from './compiler.mjs';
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
      !e[0].length||!e[1].length||!e[0].isWellFormed()||!e[1].isWellFormed()||prior.has(e[0]))
     throw Error('E_CACHE_FRAGMENT: invalid entry');
   prior.set(e[0],e[1]);
 }
 return prior;
}
export function compileCachedScalarFragments({root,source,owner,unit,expectedCompilerSha256,
 scope,ledgerRecord,ledgerPin,master,cold=false,metered=false}={}){
 if(typeof cold!=='boolean'||typeof metered!=='boolean')throw Error('E_CACHE_INPUT: invalid fragment options');
 // Validate the entire source first. No cache mutation for invalid source.
 const ir=compileToIR(source);
 const admitted=admitLedgerRecord(scope,ledgerRecord,ledgerPin,master);admitted.fill(0);
 const compiler=installationDigest('scalar');
 if(compiler!==expectedCompilerSha256)throw Error('E_CACHE_COMPILER: installation digest mismatch');
 const key=encodeCacheKey({stage:'scalar-fragment-generation-v1',owner,unitKind:'source-unit',unit,compiler,
   toolchain:hash(JSON.stringify([process.versions,process.platform,process.arch])),
   target:hash('node-esm'),configuration:hash(metered?'metered-scalar-i64-wrap-v1':'closed-scalar-i64-wrap-v1'),
   sources:hash('generation-by-validated-fragment-v1'),bindings:hash('no-imports'),generated:null,dependencies:[]});
 const store=new TrustedArtifactStore(root),auth=[scope,ledgerRecord,ledgerPin,master];
 const hit=cold?null:store.load(key,...auth);
 const prior=hit===null?new Map():decodeMemo(hit);
 // The container key deliberately survives source edits; each selected
 // fragment must still match the complete current validated emission key.
 const result=emitValidated(ir,prior,metered);
 const bytes=Buffer.from(JSON.stringify([...result.next]),'utf8');
 let retained=false;
 if(bytes.length<=LIMIT){
   try{
     // Avoid needless writes and fsync on unchanged verified generations.
     if(hit===null||!hit.equals(bytes))store.publish(key,bytes,...auth);
     retained=true;
   }catch(e){if(!String(e.message).startsWith('E_CACHE_BUSY:'))throw e;}
 }
 return Object.freeze({key,code:result.code,emitted:result.emitted,reused:result.reused,retained});
}
