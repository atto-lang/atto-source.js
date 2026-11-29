// Trusted host only; each source unit/namespace slot has an independent key.
// The scalar frontend accepts explicit provider aliases, not general Atto
// namespace imports. Cache hits depend on reviewed interface digests, not
// compatible provider implementation bytes. Runtime release pins are separate.
import {installationDigest} from './compiler-cache-identity.node.mjs';
import {snapshotIRData} from './ir-data-snapshot.mjs';
import {parseStrictJsonReport} from './parity-json-strict.mjs';
import {createHash} from 'node:crypto';
import {buildScalarGraph,planScalarGraph,scalarGraphExternalEntries,assembleScalarGraph} from './build-scalar-graph.node.mjs';
import {prepareScalarConsumer,checkedScalarProviderEntries} from './compiler.mjs';
import {persistChecked} from './compiler-checked-ir-cache.node.mjs';
import {persistPrepared} from './compiler-fragment-cache.node.mjs';
import {scalarInterface} from './scalar-package-interface.mjs';
import {encodeCacheKey,admitLedgerRecord} from './compiler-cache-envelope.node.mjs';
import {TrustedArtifactStore} from './compiler-artifact-store.node.mjs';
const hash=b=>createHash('sha256').update(b).digest('hex');
export function scalarGraphCompilerClosureSha256(){return installationDigest('graph');}
function checkedArtifact(value,source,plan){
 if(!value||Object.keys(value).sort().join(',')!=='manifestJson,moduleSource'||
    typeof value.manifestJson!=='string'||typeof value.moduleSource!=='string')throw Error('E_CACHE_GRAPH: malformed artifact');
 if(!value.moduleSource.isWellFormed()||Buffer.byteLength(value.moduleSource)>4194304)throw Error('E_CACHE_GRAPH: invalid module');
 const m=parseStrictJsonReport(value.manifestJson,65536,'cache graph manifest');
 if(!m||Object.keys(m).sort().join(',')!=='dependencies,dependencySha256,interfaceSha256,moduleSha256,publicInterface,schemaVersion,sourceSha256,target'||
    m.schemaVersion!==2||m.target!=='edge-js'||m.sourceSha256!==hash(source)||m.moduleSha256!==hash(value.moduleSource)||
    m.dependencySha256!==plan.sha256||JSON.stringify(m.dependencies)!==JSON.stringify(plan.dependencies))throw Error('E_CACHE_GRAPH: artifact does not match key');
 const abi=scalarInterface(m.publicInterface,'edge-js');
 if(abi.sha256!==m.interfaceSha256||JSON.stringify(abi.entries)!==JSON.stringify(m.publicInterface))throw Error('E_CACHE_GRAPH: invalid interface');
 return Object.freeze({manifestJson:value.manifestJson,moduleSource:value.moduleSource});
}
export function buildCachedScalarGraph({root,source,providers,owner,unit,expectedCompilerSha256,
 scope,ledgerRecord,ledgerPin,master,cold=false}={}){
 if(typeof cold!=='boolean')throw Error('E_CACHE_INPUT: invalid cold flag');
 providers=snapshotIRData(providers,()=>{throw Error('E_CACHE_GRAPH: invalid provider metadata');},{maxNodes:100000,maxDepth:8,requireEnumerableArrayElements:true});
 const plan=planScalarGraph({source,providers});
 const admitted=admitLedgerRecord(scope,ledgerRecord,ledgerPin,master);admitted.fill(0);
 const compiler=scalarGraphCompilerClosureSha256();
 if(compiler!==expectedCompilerSha256)throw Error('E_CACHE_COMPILER: graph installation digest mismatch');
 const key=encodeCacheKey({stage:'scalar-consumer-esm',owner,unitKind:'namespace',unit,compiler,
   toolchain:hash(JSON.stringify([process.versions,process.platform,process.arch])),
   target:hash('edge-js'),configuration:hash('bound-scalar-i64-wrap-v1'),
   sources:hash(source),bindings:plan.sha256,generated:null,
   dependencies:plan.dependencies.map(d=>({identity:d.packageId,digest:d.interfaceSha256}))});
 const store=new TrustedArtifactStore(root),auth=[scope,ledgerRecord,ledgerPin,master];
 if(!cold){
   const hit=store.load(key,...auth);
   if(hit!==null){
     const artifact=checkedArtifact(parseStrictJsonReport(new TextDecoder('utf-8',{fatal:true}).decode(hit),4194304,'cache graph envelope'),source,plan);
     return {key,artifact,emitted:0,reused:1,retained:true};
   }
 }
 const artifact=checkedArtifact(buildScalarGraph({source,providers}),source,plan);
 const bytes=Buffer.from(JSON.stringify(artifact),'utf8');
 let retained=false;
 if(bytes.length<=4*1024*1024){
   try{store.publish(key,bytes,...auth);retained=true;}
   catch(e){if(!String(e.message).startsWith('E_CACHE_BUSY:'))throw e;}
 }
 return {key,artifact,emitted:1,reused:0,retained};
}

// Opt-in function-fragment generation for a verified package dependency plan.
// A body edit may reuse exact numeric fragments. Any package ID, alias, export,
// ordered ABI, compiler or target change fences the persistent generation.
// Never publish before manifest and public ABI admission succeeds.
export function buildCachedScalarGraphFragments({root,source,providers,owner,unit,expectedCompilerSha256,
 scope,ledgerRecord,ledgerPin,master,cold=false,stable=false}={}){
 if(typeof cold!=='boolean'||typeof stable!=='boolean')throw Error('E_CACHE_INPUT: invalid fragment options');
 providers=snapshotIRData(providers,()=>{throw Error('E_CACHE_GRAPH: invalid provider metadata');},{maxNodes:100000,maxDepth:8,requireEnumerableArrayElements:true});
 const plan=planScalarGraph({source,providers});
 const p=prepareScalarConsumer(source,scalarGraphExternalEntries(plan));
 const {code,...result}=persistPrepared({root,owner,unit,expectedCompilerSha256,scope,ledgerRecord,ledgerPin,master,
   cold,metered:false,stable,ir:p.ir,externalCount:p.externalCount,graphPlan:plan,
   finalize:moduleSource=>checkedArtifact(assembleScalarGraph(source,plan,{moduleSource,publicInterface:p.publicInterface}),source,plan)});
 return Object.freeze(result);
}

// Exact-source checked IR for a canonical verified package dependency plan.
export function buildCachedCheckedScalarGraphIR({root,source,providers,owner,unit,expectedCompilerSha256,
 scope,ledgerRecord,ledgerPin,master,cold=false,fragments=false}={}){
 if(typeof cold!=='boolean')throw Error('E_CACHE_INPUT: invalid cold flag');
 providers=snapshotIRData(providers,()=>{throw Error('E_CACHE_GRAPH: invalid provider metadata');},{maxNodes:100000,maxDepth:8,requireEnumerableArrayElements:true});
 const plan=planScalarGraph({source,providers});
 const entries=checkedScalarProviderEntries(scalarGraphExternalEntries(plan));
 const {code,publicInterface,...result}=persistChecked({root,source,owner,unit,expectedCompilerSha256,scope,ledgerRecord,ledgerPin,master,cold,metered:false,entries,graphPlan:plan,fragments,
   finalize:compiled=>checkedArtifact(assembleScalarGraph(source,plan,compiled),source,plan)});
 return Object.freeze(result);
}
