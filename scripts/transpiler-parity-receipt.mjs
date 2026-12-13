#!/usr/bin/env node
/**
 * Source-local Node ESM execution receipt for the JS program-v2 candidate corpus.
 * This is not a cross-backend, browser, Java, LLVM, Wasm, Cranelift or .NET receipt.
 */
import {lstat, open, realpath} from 'node:fs/promises';
import {constants} from 'node:fs';
import {createHash} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import {resolve,join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {TextDecoder} from 'node:util';

const ROOT=resolve(fileURLToPath(new URL('../',import.meta.url)));
const APPROVED_GRAPH=Object.freeze({
  "src/program-v2.mjs": {
    "sha": "36dcdf4fd8a2a7022374d8bfc26a72b479d5a175",
    "imports": [
      "./shared-return-lifetime-v1.mjs",
      "./wasm-i64-kernel-v1.mjs",
      "./contextual-scalar-v1.mjs",
      "./portable-unicode-identifier-v1.mjs",
      "./closed-named-stage.mjs",
      "./verified-quantity-source.mjs",
      "./measure-prelude.mjs",
      "./bang-keyword-separator.mjs",
      "./program-ir-v2.mjs",
      "./compiler-owned-testing-scalar.mjs",
      "./execution-domain-admission.mjs",
      "./http-actor-admission.mjs",
      "./automatic-prelude.mjs",
      "./core-boolean-intrinsics.mjs"
    ]
  },
  "src/parity-json-strict.mjs": {
    "sha": "d5f6697c663913232eb346fd5a2ae65d526b4035",
    "imports": []
  },
  "src/wasm-i64-kernel-v1.mjs": {
    "sha": "6fdc1891fb2c20170fdd6e056dc033a3a932620c",
    "imports": []
  },
  "src/shared-return-lifetime-v1.mjs": {
    "sha": "7b3ef282796f0a48d3d58f2285c6a2196c4ef8f9",
    "imports": [
      "./lifetime-regions-v1.mjs"
    ]
  },
  "src/contextual-scalar-v1.mjs": {
    "sha": "337c6fd3ed578f9102df584c54c51af3b24859be",
    "imports": []
  },
  "src/portable-unicode-identifier-v1.mjs": {
    "sha": "7292c531d0e15569398f65a02d1045c037290adc",
    "imports": []
  },
  "src/closed-named-stage.mjs": {
    "sha": "c81a000c0f38c051a56a1943c7a85f8819e3cbc8",
    "imports": []
  },
  "src/verified-quantity-source.mjs": {
    "sha": "02e4035ccdf35b01adadaa5482693c64bc4695d0",
    "imports": []
  },
  "src/measure-prelude.mjs": {
    "sha": "53e107f4333299ca3b86af5d2a26e15f7aeb0c9a",
    "imports": []
  },
  "src/bang-keyword-separator.mjs": {
    "sha": "4f411b621d4abc27ddb3931e41b52838ef3a67c2",
    "imports": []
  },
  "src/program-ir-v2.mjs": {
    "sha": "d75a6cf610a6d11360ce170b576000e5e3248343",
    "imports": [
      "./ir-data-snapshot.mjs",
      "./portable-unicode-identifier-v1.mjs",
      "./closed-named-stage.mjs"
    ]
  },
  "src/compiler-owned-testing-scalar.mjs": {
    "sha": "851c70ab1a136a4669363380c27561a5032541d4",
    "imports": []
  },
  "src/execution-domain-admission.mjs": {
    "sha": "f3f3aafa86d152571cae870e98353b0d6cd474bf",
    "imports": []
  },
  "src/http-actor-admission.mjs": {
    "sha": "68e5c40ed87b963b4f3eac3634ae9e2879d13076",
    "imports": []
  },
  "src/automatic-prelude.mjs": {
    "sha": "d31b0dfba5c904cce0bd304e384477905b4cfbd4",
    "imports": []
  },
  "src/core-boolean-intrinsics.mjs": {
    "sha": "b5e07b0ef31049f0e5eb7bef4f9b24096a66f8d6",
    "imports": []
  },
  "src/lifetime-regions-v1.mjs": {
    "sha": "8bfe2211125d13cf114b9a1cc73b47fa14fe361c",
    "imports": []
  },
  "src/ir-data-snapshot.mjs": {
    "sha": "50529a0b404ea1f531be405f1e59955d989ac16c",
    "imports": []
  }
});
const INPUTS=Object.freeze([
  "src/program-v2.mjs",
  "src/parity-json-strict.mjs",
  "src/wasm-i64-kernel-v1.mjs",
  "src/shared-return-lifetime-v1.mjs",
  "src/contextual-scalar-v1.mjs",
  "src/portable-unicode-identifier-v1.mjs",
  "src/closed-named-stage.mjs",
  "src/verified-quantity-source.mjs",
  "src/measure-prelude.mjs",
  "src/bang-keyword-separator.mjs",
  "src/program-ir-v2.mjs",
  "src/compiler-owned-testing-scalar.mjs",
  "src/execution-domain-admission.mjs",
  "src/http-actor-admission.mjs",
  "src/automatic-prelude.mjs",
  "src/core-boolean-intrinsics.mjs",
  "src/lifetime-regions-v1.mjs",
  "src/ir-data-snapshot.mjs",
  "scripts/transpiler-parity-receipt.mjs",
  "scripts/sealed-module-graph.mjs",
  "verification/sealed-module-graph.test.mjs",
  "contracts/v1/transpiler-parity-candidates.json",
  "tests/transpiler-admission-audit.test.mjs",
  "tests/transpiler-strict-ir-matrix.test.mjs",
  "tests/transpiler-program-v2-matrix.test.mjs",
  "tests/transpiler-parity-candidates.test.mjs",
  "tests/transpiler-receipt-security.test.mjs"
]);
const LOADER_SHA='e340232e049060d463fa14f66254db733f1d7495';
const sha256 = input=>createHash('sha256').update(input).digest('hex');
const verifiedModuleUrl = bytes => 'data:text/javascript;base64,'+bytes.toString('base64');

// Do not trust PATH-provided Git binaries, inherited Git directories,
// unreviewed global/system config, or an executable fsmonitor hook.
const git = (...args)=>execFileSync('/usr/bin/git',
  ['-C',ROOT,'-c','core.fsmonitor=false','-c','core.untrackedCache=false',...args],{
    encoding:'utf8',maxBuffer:1024*1024,
    env:{PATH:'/usr/bin:/bin',LANG:'C',GIT_CONFIG_NOSYSTEM:'1',
         GIT_CONFIG_GLOBAL:'/dev/null'}
  }).trim();

async function verifyPhysicalBlob(file) {
  if(!/^(?:src|scripts|tests|contracts|verification)\/[A-Za-z0-9_./-]+$/.test(file) ||
     file.includes('..'))throw Error('invalid receipt input path');
  const committed=git('rev-parse','HEAD:'+file);
  if(!/^[0-9a-f]{40}$/.test(committed))throw Error('missing HEAD blob '+file);
  if(git('ls-tree','HEAD','--',file)!=='100644 blob '+committed+'\t'+file)
    throw Error('non-regular Git-tree entry '+file);
  if(git('ls-files','--stage','--',file)!=='100644 '+committed+' 0\t'+file)
    throw Error('index differs from HEAD '+file);
  let current=ROOT;
  const segments=file.split('/');
  for(let i=0;i<segments.length;i++){
    current=join(current,segments[i]);
    const st=await lstat(current);
    if(st.isSymbolicLink()||(i===segments.length-1?!st.isFile():!st.isDirectory()))
      throw Error('symlink or nonregular receipt input path '+file);
  }
  // O_NONBLOCK prevents a concurrently substituted FIFO from hanging open().
  if(!Number.isInteger(constants.O_NOFOLLOW)||!Number.isInteger(constants.O_NONBLOCK))
    throw Error('O_NOFOLLOW and O_NONBLOCK are required for receipts');
  const handle=await open(current,constants.O_RDONLY|constants.O_NOFOLLOW|constants.O_NONBLOCK);
  let bytes;
  try {
    const stat=await handle.stat();
    if(!stat.isFile()||!Number.isSafeInteger(stat.size)||
       stat.size<0||stat.size>(Object.hasOwn(APPROVED_GRAPH,file)?524288:262144))
      throw Error('unbounded or nonregular receipt input '+file);
    // Read only the approved size, rather than using readFile() on a growing
    // file. Verify EOF and inode metadata before accepting the snapshot.
    bytes=Buffer.alloc(stat.size);
    let at=0;
    while(at<bytes.length){
      const {bytesRead}=await handle.read(bytes,at,bytes.length-at,at);
      if(bytesRead===0)throw Error('changing receipt input '+file);
      at+=bytesRead;
    }
    const extra=Buffer.alloc(1);
    if((await handle.read(extra,0,1,bytes.length)).bytesRead!==0)
      throw Error('changing receipt input '+file);
    const after=await handle.stat();
    if(!after.isFile()||after.size!==stat.size||
       after.dev!==stat.dev||after.ino!==stat.ino||
       after.mtimeMs!==stat.mtimeMs||after.ctimeMs!==stat.ctimeMs)
      throw Error('changing receipt input '+file);
  } finally {await handle.close();}
  // Git SHA-1 object identity hashes exact bytes; unlike hash-object --path,
  // this is not normalized by clean filters and cannot follow final symlinks.
  const physical=createHash('sha1')
    .update('blob '+bytes.length+'\0').update(bytes).digest('hex');
  if(physical!==committed)throw Error('physical Git blob mismatch '+file);
  return {sha:committed,bytes};
}

function requireCorpus(manifest) {
  if(!manifest||typeof manifest!=='object'||Array.isArray(manifest)||
     manifest.schemaVersion!==1||
     manifest.integerModel!=='signed-i64-checked-provisional'||
     !Array.isArray(manifest.cases)||manifest.cases.length!==50)
    throw Error('invalid JS parity candidate manifest header');
  const ids=new Set();
  let values=0,overflows=0;
  for(const item of manifest.cases){
    if(!item||typeof item!=='object'||Array.isArray(item)||
       Object.keys(item).sort().join(',')!=='expected,id,source'||
       typeof item.id!=='string'||!/^[a-z][a-z0-9-]{0,79}$/.test(item.id)||
       ids.has(item.id)||typeof item.source!=='string'||
       !/^\/\/ oreslang:checked-i64-v1\npub fnc main\(\): int \{return [0-9()+* -]+;\}\n$/.test(item.source)||
       !item.expected||typeof item.expected!=='object'||
       !['checked-overflow','value'].includes(item.expected.kind))
      throw Error('invalid parity candidate entry');
    if(item.expected.kind==='value'){
      if(Object.keys(item.expected).sort().join(',')!=='kind,value'||
         typeof item.expected.value!=='string'||
         !/^(?:0|[1-9][0-9]*|-[1-9][0-9]*)$/.test(item.expected.value))
        throw Error('invalid expected value');
      values++;
    }else{
      if(Object.keys(item.expected).join(',')!=='kind')
        throw Error('unexpected checked-overflow metadata');
      overflows++;
    }
    ids.add(item.id);
  }
  if(values!==37||overflows!==13)throw Error('unexpected candidate outcome inventory');
}

async function main(){
  // The receipt binds to a clean source-local checkout, not a branch name.
  if(process.platform!=='linux'&&process.platform!=='darwin')
    throw Error('receipt currently requires a POSIX runner with /usr/bin/git');
  if(resolve(process.cwd())!==ROOT ||
     resolve(await realpath(ROOT))!==ROOT ||
     resolve(git('rev-parse','--show-toplevel'))!==ROOT)
    throw Error('receipt must execute from its own canonical Git checkout root');
  const head=git('rev-parse','--verify','HEAD');
  const tree=git('rev-parse','HEAD^{tree}');
  if(!/^[0-9a-f]{40}$/.test(head)||!/^[0-9a-f]{40}$/.test(tree))
    throw Error('missing exact Git commit/tree');
  if(git('status','--porcelain=v1','--untracked-files=all')!=='')
    throw Error('dirty checkout; exact-head evidence not admissible');
  if(Number(process.versions.node.split('.')[0])<22)
    throw Error('Node 22 or newer required for JS execution receipt');
  const physicalBlobs=Object.create(null);
  const verifiedModules=Object.create(null);
  let manifestBytes,loaderBytes,graphBytes=0;
  for(const file of INPUTS){
    const {sha,bytes}=await verifyPhysicalBlob(file);
    physicalBlobs[file]=sha;
    if(Object.hasOwn(APPROVED_GRAPH,file)){
      if(APPROVED_GRAPH[file].sha!==sha)throw Error('approved dependency graph blob mismatch: '+file);
      if((graphBytes+=bytes.length)>2097152)throw Error('sealed graph byte budget exceeded');
      verifiedModules[file]=bytes;
    }
    if(file==='scripts/sealed-module-graph.mjs'){
      if(sha!==LOADER_SHA)throw Error('approved dependency graph loader mismatch');
      loaderBytes=bytes;
    }
    if(file==='contracts/v1/transpiler-parity-candidates.json')manifestBytes=bytes;
  }
  if(manifestBytes[0]===0xef&&manifestBytes[1]===0xbb&&manifestBytes[2]===0xbf)
    throw Error('BOM-bearing candidate JSON is forbidden');
  const {loadSealedModules}=await import(verifiedModuleUrl(loaderBytes));
  const modules=await loadSealedModules(verifiedModules,APPROVED_GRAPH,
    ['src/program-v2.mjs','src/parity-json-strict.mjs']);
  const {parseStrictJsonReport}=modules['src/parity-json-strict.mjs'];
  const json=new TextDecoder('utf-8',{fatal:true}).decode(manifestBytes);
  const manifest=parseStrictJsonReport(json,65536,'JS transpiler candidates');
  requireCorpus(manifest);
  const {compileToProgramIRV2,compileProgramIRV2}=modules['src/program-v2.mjs'];
  const results=[];
  for(const item of manifest.cases){
    let observed_kind='compile-error',observed_value=null,emitted_sha256=null;
    try{
      const ir=compileToProgramIRV2(item.source);
      if(ir.integerModel!==manifest.integerModel)
        throw Error('unexpected numeric model');
      const emitted=compileProgramIRV2(ir);
      emitted_sha256=sha256(Buffer.from(emitted,'utf8'));
      observed_kind='esm-import-error';
      const ns=await import('data:text/javascript;charset=utf-8,'+
        encodeURIComponent(emitted));
      if(typeof ns.main!=='function')throw Error('missing public main');
      observed_kind='guest-error';
      try{
        const value=ns.main();
        if(typeof value!=='bigint')throw Error('non-BigInt guest result');
        observed_kind='value';
        observed_value=value.toString();
      }catch(error){
        if(error instanceof RangeError&&
           /ORES_I64_OVERFLOW/.test(error.message))
          observed_kind='checked-overflow';
      }
    }catch{
      // Preserve the stage classification without promoting host failures.
    }
    const passed=observed_kind===item.expected.kind&&
      (observed_kind!=='value'||observed_value===item.expected.value);
    results.push({
      id:item.id,source_sha256:sha256(Buffer.from(item.source,'utf8')),
      expected_kind:item.expected.kind,
      expected_value:item.expected.value??null,
      observed_kind,observed_value,emitted_sha256,pass:passed
    });
  }
  // Read-back catches post-check mutation; this is still not an OS sandbox.
  for(const file of INPUTS){
    const again=await verifyPhysicalBlob(file);
    if(again.sha!==physicalBlobs[file])
      throw Error('receipt input changed after execution: '+file);
  }
  if(git('rev-parse','--verify','HEAD')!==head ||
     git('rev-parse','HEAD^{tree}')!==tree)
    throw Error('Git HEAD or tree changed during guest execution');
  if(git('status','--porcelain=v1','--untracked-files=all')!=='')
    throw Error('checkout changed during guest execution');
  const passed=results.filter(r=>r.pass).length;
  const receipt={
    format:'oreslang-js-program-v2-node-execution-v1',
    scope:'source-local-node-esm-only',
    cross_backend_parity_verified:false,
    java_graal_execution_verified:false,
    llvm_execution_verified:false,
    cranelift_execution_verified:false,
    wasm_execution_verified:false,
    dotnet_execution_verified:false,
    git_head:head,git_tree:tree,
    physically_verified_git_blobs:physicalBlobs,
    node_version:process.version,
    manifest_sha256:sha256(manifestBytes),
    integer_model:manifest.integerModel,
    expected_cases:50,passed_cases:passed,failed_cases:results.length-passed,
    results
  };
  process.stdout.write(JSON.stringify(receipt,null,2)+'\n');
  if(passed!==50)process.exitCode=1;
}

await main();
