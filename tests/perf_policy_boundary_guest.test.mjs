import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {compileFreestandingCore} from '../src/freestanding-core.mjs';
import {compileProgramV2} from '../src/program-v2.mjs';

const MAX=(1n<<63n)-1n, MIN=-(1n<<63n), CAP=65536n, DROP=2147483647n;
const load=source=>import('data:text/javascript,'+encodeURIComponent(source));
const sha=source=>createHash('sha256').update(source).digest('hex');
const source=async path=>readFile(new URL(path,import.meta.url),'utf8');

test('compiled module and namespace agree with independent i64 policy oracle',async()=>{
 const a=await source('../core/perf_policy.atto'),b=await source('../core/perf_policy_namespace.atto');
 const moduleCode=compileFreestandingCore(a), namespaceCode=compileProgramV2(b);
 for(const code of [moduleCode,namespaceCode])assert.doesNotMatch(code,/^\s*import\s/m);
 const mod=(await load(moduleCode)).core, ns=await load(namespaceCode);
 let vectors=0;
 function verify(name,args,want){
  const x=mod[name](...args),y=ns[name](...args);
  assert.equal(x,want,name+' module '+args.join(','));
  assert.equal(y,want,name+' namespace '+args.join(','));
  vectors++;
 }
 for(let d=1n;d<=CAP;d++)for(const x of [0n,1n,d-1n,d,d+1n,MAX-1n,MAX])
  verify('perf_should_sample',[x,d],x%d===0n);
 for(const d of [MIN,-1n,0n,CAP+1n,MAX])for(const x of [MIN,-1n,0n,1n,MAX])
  verify('perf_should_sample',[x,d],false);
 for(const d of [1n,2n,CAP])for(const x of [MIN,-1n])
  verify('perf_should_sample',[x,d],false);
 for(const id of [MIN,-1n,0n,1n,23n,29n,DROP-1n,DROP,DROP+1n,MAX])
  verify('perf_valid_probe',[id],id>=1n&&id<=DROP);
 for(const start of [MIN,-1n,0n,1n,42n,MAX-1n,MAX])
  for(const stop of [MIN,-1n,0n,1n,42n,MAX-1n,MAX])
   verify('perf_duration_ns',[start,stop],start<=0n||stop<start?0n:stop-start);
 for(const enabled of [false,true])
  for(const n of [MIN,-1n,0n,1n,CAP-1n,CAP,MAX])
   for(const cap of [MIN,-1n,0n,1n,CAP-1n,CAP,CAP+1n,MAX])
    verify('perf_can_record',[enabled,n,cap],enabled&&cap>=1n&&cap<=CAP&&n>=0n&&n<cap);
 for(const n of [MIN,-1n,0n,1n,DROP-1n,DROP,DROP+1n,MAX])
  verify('perf_next_dropped',[n],n<0n?0n:n>=DROP?DROP:n+1n);
 assert.equal(vectors,458962);
 console.log(JSON.stringify({kind:'compiled_js_policy_boundary_matrix',vectors,executions:2*vectors,
  module_source_sha256:sha(a),namespace_source_sha256:sha(b),
  module_guest_sha256:sha(moduleCode),namespace_guest_sha256:sha(namespaceCode)}));
});
