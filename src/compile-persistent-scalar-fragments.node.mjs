// Trusted Node host only. The signing master grants cache publication authority;
// never provide it to guest code. This is not a JS sandbox or executable verifier.
import {createHash} from 'node:crypto';
import {compileToIR} from './compiler.mjs';
import {emitValidated} from './scalar-emitter-internal.mjs';
import {installationDigest} from './compiler-cache-identity.node.mjs';
import {encodeCacheKey,admitLedgerRecord} from './compiler-cache-envelope.node.mjs';
import {TrustedArtifactStore} from './compiler-artifact-store.node.mjs';
import {parseStrictJsonReport} from './parity-json-strict.mjs';
const MAX=4194304;
const hash=s=>createHash('sha256').update(s).digest('hex');
const fail=()=>{throw Error('E_CACHE_FRAGMENTS: invalid authenticated memo');};
function readMemo(bytes){
 const x=parseStrictJsonReport(new TextDecoder('utf-8',{fatal:true}).decode(bytes),MAX,'fragment memo');
 if(!x||Object.keys(x).sort().join(',')!=='entries,version'||x.version!==1||
    !Array.isArray(x.entries)||x.entries.length>512)fail();
 const memo=new Map();
 for(const e of x.entries){
   if(!Array.isArray(e)||e.length!==2||typeof e[0]!=='string'||!e[0].length||
      typeof e[1]!=='string'||!e[1].length||!e[1].isWellFormed()||memo.has(e[0]))fail();
   memo.set(e[0],e[1]);
 }
 return memo;
}
export function compilePersistentScalarFragments({root,source,owner,unit,expectedCompilerSha256,
 scope,ledgerRecord,ledgerPin,master,cold=false,metered=false}={}){
 if(typeof cold!=='boolean'||typeof metered!=='boolean')throw Error('E_CACHE_INPUT: invalid fragment profile');
 // Source admission and full IR validation must never be bypassed by a hit.
 const ir=compileToIR(source);
 const admitted=admitLedgerRecord(scope,ledgerRecord,ledgerPin,master);admitted.fill(0);
 const compiler=installationDigest('scalar');
 if(compiler!==expectedCompilerSha256)throw Error('E_CACHE_COMPILER: installation digest mismatch');
 // Stable unit memo identity intentionally excludes source bytes; every
 // fragment is separately keyed by validated numeric body, arity and slot.
 // Metering is bound both here and in the emitter. A whole-source artifact
 // uses a different stage and source identity.
 const key=encodeCacheKey({stage:'scalar-fragment-memo-v1',owner,unitKind:'source-unit',unit,compiler,
   toolchain:hash(JSON.stringify([process.versions,process.platform,process.arch])),
   target:hash('node-esm'),configuration:hash(metered?'metered-i64-v1':'closed-i64-v1'),
   sources:hash('per-fragment-validated-ir'),bindings:hash('closed-no-imports'),generated:null,dependencies:[]});
 const store=new TrustedArtifactStore(root),auth=[scope,ledgerRecord,ledgerPin,master];
 const payload=cold?null:store.load(key,...auth);
 const prior=payload===null?new Map():readMemo(payload);
 const result=emitValidated(ir,prior,metered);
 // No write on validation or emission failure. Store one bounded generation.
 const bytes=Buffer.from(JSON.stringify({version:1,entries:[...result.next]}),'utf8');
 let retained=false;
 if(bytes.length<=MAX){
   try{store.publish(key,bytes,...auth);retained=true;}
   catch(e){if(!String(e.message).startsWith('E_CACHE_BUSY:'))throw e;}
 }
 return Object.freeze({key,code:result.code,emitted:result.emitted,reused:result.reused,retained});
}
