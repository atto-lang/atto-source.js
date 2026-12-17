// Trusted immutable Node host only; the existing authenticated store and
// independently current ledger pin are mandatory. A malicious signing host
// is outside this contract. No raw memo is accepted by the package API.
// Closed scalar emission only, not persistent type checking or native AOT.
import {createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {compileToIR,CompileError} from './compiler.mjs';
import {emitScalarValidated} from './scalar-emission-internal.mjs';
import {scalarCompilerClosureSha256} from './compile-cached-scalar-unit.node.mjs';
import {encodeCacheKey,admitLedgerRecord} from './compiler-cache-envelope.node.mjs';
import {TrustedArtifactStore} from './compiler-artifact-store.node.mjs';
const hash=b=>createHash('sha256').update(b).digest('hex');
const LIMIT=4*1024*1024;
export function scalarFragmentCompilerClosureSha256(){
 return hash(JSON.stringify(['atto-js-scalar-fragment-install-v1',scalarCompilerClosureSha256(),
   hash(readFileSync(new URL(import.meta.url)))]));
}
function invalid(){throw Error('E_CACHE_FRAGMENT: invalid generation');}
function decode(bytes){
 if(bytes.length>LIMIT)invalid();
 let value,text;
 try{text=new TextDecoder('utf-8',{fatal:true}).decode(bytes);value=JSON.parse(text);}
 catch{invalid();}
 if(!Array.isArray(value)||value.length>512)invalid();
 const memo=new Map();
 for(const entry of value){
   if(!Array.isArray(entry)||entry.length!==2||
      typeof entry[0]!=='string'||typeof entry[1]!=='string'||
      !entry[0].isWellFormed()||!entry[1].isWellFormed()||
      memo.has(entry[0]))invalid();
   memo.set(entry[0],entry[1]);
 }
 // Require exact compiler-produced canonical encoding, not permissive JSON.
 if(JSON.stringify([...memo])!==text)invalid();
 return memo;
}
export function compileCachedRelocatableScalarFragments({root,source,owner,unit,
 expectedCompilerSha256,scope,ledgerRecord,ledgerPin,master,cold=false}={}){
 if(typeof cold!=='boolean')throw Error('E_CACHE_INPUT: invalid cold option');
 // Full source admission precedes reads and writes. No source checking is skipped.
 const ir=compileToIR(source);
 const secret=admitLedgerRecord(scope,ledgerRecord,ledgerPin,master);secret.fill(0);
 const compiler=scalarFragmentCompilerClosureSha256();
 if(compiler!==expectedCompilerSha256)throw Error('E_CACHE_COMPILER: installation digest mismatch');
 const key=encodeCacheKey({stage:'scalar-relocatable-fragment-generation-v1',owner,unitKind:'source-unit',unit,compiler,
   toolchain:hash(JSON.stringify([process.versions,process.platform,process.arch])),
   target:hash('node-esm'),configuration:hash('closed-scalar-i64-wrap-reloc-v1'),
   sources:hash('generation-by-current-validated-template-v1'),bindings:hash('no-imports'),
   generated:null,dependencies:[]});
 const store=new TrustedArtifactStore(root),auth=[scope,ledgerRecord,ledgerPin,master];
 const hit=cold?null:store.load(key,...auth);
 const prior=hit===null?new Map():decode(hit);
 const result=emitScalarValidated(ir,prior,false,true,CompileError);
 const bytes=Buffer.from(JSON.stringify([...result.next]),'utf8');
 let retained=false;
 // Retain only generations admitted by the same bounded reader.
 if(bytes.length<=LIMIT){
   decode(bytes);
   try{
     if(hit===null||!hit.equals(bytes))store.publish(key,bytes,...auth);
     retained=true;
   }catch(e){if(!String(e.message).startsWith('E_CACHE_BUSY:'))throw e;}
 }
 return Object.freeze({key,code:result.code,emitted:result.emitted,reused:result.reused,retained});
}
