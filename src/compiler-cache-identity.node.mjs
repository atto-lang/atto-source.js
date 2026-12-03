// Explicit, auditable trusted installation closure. Not a provenance proof.
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
export const SCALAR_CACHE_FILES=Object.freeze([
 'compiler.mjs','compile-error.mjs','scalar-emission-internal.mjs','scalar-ir.mjs','portable-unicode-identifier-v1.mjs',
 'bang-keyword-separator.mjs','execution-domain-admission.mjs',
 'http-actor-admission.mjs','string-literal-syntax.mjs','core-future-ownership.mjs',
 'entry-metering-v1.mjs','ir-data-snapshot.mjs',
 'compiler-cache-envelope.node.mjs','compiler-artifact-store.node.mjs',
 'compiler-cache-identity.node.mjs','compile-cached-scalar-unit.node.mjs',
 'compiler-fragment-cache.node.mjs','parity-json-strict.mjs','scalar-incremental-plan.mjs','incremental-decl-id.mjs','incremental-declaration-id.mjs'
].sort());
export const GRAPH_CACHE_FILES=Object.freeze([
 ...SCALAR_CACHE_FILES,'build-scalar-graph.node.mjs','build-cached-scalar-graph.node.mjs',
 'scalar-dependency-plan.mjs','scalar-package-interface.mjs','host-bridge.mjs',
 'package-entrypoint.mjs'
].sort());
const hash=b=>createHash('sha256').update(b).digest('hex');
export function installationDigest(profile){
 const files=profile==='scalar'?SCALAR_CACHE_FILES:profile==='graph'?GRAPH_CACHE_FILES:null;
 if(!files)throw Error('E_CACHE_COMPILER: unknown profile');
 const entries=files.map(name=>[name,hash(readFileSync(new URL(name,import.meta.url)))]);
 return hash(JSON.stringify(['atto-js-cache-install-v2',profile,entries]));
}
