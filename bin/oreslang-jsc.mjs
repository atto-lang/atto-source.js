#!/usr/bin/env node
import {open, writeFile, link, lstat, unlink} from 'node:fs/promises';
import {constants} from 'node:fs';
import {basename, dirname, join, resolve, isAbsolute} from 'node:path';
import {randomBytes,createHash} from 'node:crypto';
import {TextDecoder} from 'node:util';
import {fileURLToPath} from 'node:url';
import {argumentsWithoutPthreads} from '../src/pthreads-option.mjs';
import {ProgramIRError} from '../src/program-ir-v2.mjs';
import {compile, check, compileUntrusted, checkPortableUnresolvedName} from '../src/compiler.mjs';
import {compileCountedReadyV1} from '../src/counted-select-ready-compiler.mjs';
import {staticFactsV0} from '../src/static-facts-v0.node.mjs';
import {compileProgramV2, checkProgramV2, compileAttoScalarV1, checkAttoScalarV1} from '../src/program-v2.mjs';
import {compileReadonlyReferenceV1} from '../src/readonly-reference-v1.mjs';
import {compileClassMethodsV1,checkClassMethodsV1} from '../src/class-methods-v1.mjs';
import {compileFreestandingCore,checkFreestandingCore} from '../src/freestanding-core.mjs';
import {compileLinkedFreestandingCore,checkLinkedFreestandingCore} from '../src/freestanding-core-link.mjs';
import {compileCoreLinkedProgram,checkCoreLinkedProgram,coreLinkedModuleName} from '../src/core-static-link.mjs';

// CLI writes must observe backpressure and surface pipe errors. Node may
// invoke the write callback AND emit an 'error' event (notably EPIPE); handling
// only the callback turns an otherwise caught failure into an uncaught crash.
// Keep one listener for the CLI lifetime so the event cannot outlive a write.
let stdoutError = null;
process.stdout.on('error', error => {
  stdoutError ??= error;
  process.exitCode = 1;
});
async function writeStdout(data) {
  if (stdoutError) throw stdoutError;
  await new Promise((resolve, reject) => {
    process.stdout.write(data, error => error ? reject(error) : resolve());
  });
  if (stdoutError) throw stdoutError;
}

const MAX_SOURCE_BYTES=262144;
const BUNDLED_CMP=fileURLToPath(new URL('../stdlib/core/cmp.atto',import.meta.url));
const BUNDLED_CMP_SHA256='1b3e3fcc85d2abf34c0cf0402b617959e3367ef34bfa82baba76e2a9a70e11a5';
async function readSource(path, {rejectBom = false} = {}) {
  // The pre-open check rejects symlinks on platforms lacking O_NOFOLLOW.
  // O_NOFOLLOW protects against final-component replacement on supporting hosts.
  const before=await lstat(path);
  if (!before.isFile() || before.isSymbolicLink() || before.size > MAX_SOURCE_BYTES)
    throw Error('input must be a regular non-symlink file <= 262144 bytes');
  const flags=constants.O_RDONLY | (constants.O_NOFOLLOW || 0) | (constants.O_NONBLOCK || 0);
  const file=await open(path,flags);
  try {
    const st=await file.stat();
    if (!st.isFile() || st.size > MAX_SOURCE_BYTES ||
        (before.ino !== st.ino || before.dev !== st.dev))
      throw Error('input changed or is not a bounded regular file');
    const chunks=[];let size=0;
    while (size<=MAX_SOURCE_BYTES) {
      const buf=Buffer.allocUnsafe(Math.min(65536,MAX_SOURCE_BYTES+1-size));
      const {bytesRead}=await file.read(buf,0,buf.length,null);
      if (bytesRead===0)break;
      size+=bytesRead;
      if (size>MAX_SOURCE_BYTES)throw Error('input grew beyond 262144 bytes');
      chunks.push(buf.subarray(0,bytesRead));
    }
    // Fatal UTF-8 is essential: invalid bytes inside comments must not be ignored.
    const bytes=Buffer.concat(chunks,size);
    if (rejectBom && bytes.length>=3 && bytes[0]===0xef &&
        bytes[1]===0xbb && bytes[2]===0xbf)
      throw Error('BOM-bearing source rejected to preserve exact byte identity');
    return new TextDecoder('utf-8',{fatal:true}).decode(bytes);
  } finally {await file.close();}
}

let temp=null;
try {
  const rawArgs=argumentsWithoutPthreads();
  if(rawArgs[0]==='--permission-check=runtime') {
    // Exact check-only transport into the already admitted canonical scalar profile.
    // No guest execution, output files, or scope/mode overrides.
    process.exitCode=2;
    if(rawArgs.length!==3||rawArgs[1]!=='--check'||rawArgs[2].startsWith('-')||!rawArgs[2].endsWith('.atto')){
      console.error('E_ARGS: runtime-policy transport requires exactly one .atto check input');
    } else {
      try {
        const source=await readSource(resolve(rawArgs[2]),{rejectBom:true});
        checkAttoScalarV1(source);
        await writeStdout('OK\n');
        process.exitCode=0;
      } catch(error) {
        // The legacy IR validator has no typed code for this observed diagnostic.
        // Classify only this exact existing semantic failure; other errors are
        // no-verdict until a structured diagnostic mapping is available.
        if(error instanceof ProgramIRError&&error.message==='error: program IR: boolean value cannot be used as non-bool'){
          process.exitCode=1;
        }
        console.error(error instanceof Error?error.message:'E_CHECK: no verdict');
      }
    }
  } else if(rawArgs[0]==='--diagnostic-format=jsonl') {
    const failure=(code,phase,message)=>({exitCode:2,record:{schemaVersion:1,code,severity:'error',phase,message,subject:null,primary:null,related:[],fixes:[]}});
    let result;
    if(rawArgs.length!==3||rawArgs[1]!=='--check'||rawArgs[2].startsWith('-'))
      result=failure('ATTO-E-CAPABILITY-UNSUPPORTED','capability','Portable diagnostic mode requires a single check input.');
    else {
      try {
        const source=await readSource(resolve(rawArgs[2]),{rejectBom:true});
        result=checkPortableUnresolvedName(source,basename(rawArgs[2]));
      } catch {result=failure('ATTO-E-IO','io','Source input unavailable.');}
    }
    process.exitCode=result.exitCode;
    if(result.record) {
      // An incomplete stream is not semantic rejection evidence.
      process.stderr.on('error',()=>{process.exitCode=2;});
      await new Promise(done=>process.stderr.write(JSON.stringify(result.record)+'\n',error=>{if(error)process.exitCode=2;done();}));
    }
  } else if(rawArgs.includes('--venv-compiler-facts-v1')) {
    if(rawArgs.length!==1) throw Error('--venv-compiler-facts-v1 must be used alone');
    const {readFile}=await import('node:fs/promises');
    const pkg=JSON.parse(await readFile(new URL('../package.json',import.meta.url),'utf8'));
    if(typeof pkg.version!=='string'||!/^[0-9]+\.[0-9]+\.[0-9]+$/.test(pkg.version)) throw Error('invalid package version');
    const arch=({x64:'x86_64',arm64:'aarch64',ia32:'x86'})[process.arch]??'unknown';
    const os=({linux:'linux',win32:'windows',darwin:'macos',freebsd:'freebsd'})[process.platform]??'unknown';
    await writeStdout(`atto-compiler-facts-v1\nbackend=js\nversion=${pkg.version}\ncompiler_host_arch=${arch}\ncompiler_host_os=${os}\noutput_family=esm-subset\nsource_commit=unverified\nartifact_sha256=unverified\nruntime_abi=unverified\nmemory_abi=unverified\nmemory_enforcement=unverified\nguest_aot=unverified\nguest_zero_gc=unverified\ncompiler_execution=not-authorized\n`);
  } else if(rawArgs[0]==='--index-facts-v1'||rawArgs[0]==='--index-call-graph-v1'||rawArgs[0]==='--index-cfg-v1'){
    if(rawArgs.length!==3||!rawArgs[1].endsWith('.atto')||rawArgs[1].startsWith('-'))
      throw Error('usage: oreslang-jsc --index-facts-v1|--index-call-graph-v1|--index-cfg-v1 SOURCE.atto LOGICAL.atto');
    const {indexFactsV1,indexCallGraphV1,indexCfgV1}=await import('../src/index-facts-v1.node.mjs');
    const source=await readSource(resolve(rawArgs[1]),{rejectBom:true});
    await writeStdout((rawArgs[0]==='--index-cfg-v1'?indexCfgV1:rawArgs[0]==='--index-call-graph-v1'?indexCallGraphV1:indexFactsV1)(source,rawArgs[2]));
  } else {
  // Explicit experimental dialect flag. Default scalar-v1 behavior stays stable
  // until cross-backend semantics and host ABI have been independently validated.
  const meteredScalar=rawArgs[0]==='--entry-metered-scalar';
  const liveSelect=rawArgs[0]==='--live-select-v1';
  const compileLiveSelectV1=liveSelect?(await import('../src/live-select-compiler-v1.mjs')).compileLiveSelectV1:null;
  const countedReady=rawArgs[0]==='--counted-ready-v1';
  const selectArms=rawArgs[0]==='--select-arms-v1';
  const lowerSelectArmsV1=selectArms?(await import('../src/select-arms-v1.mjs')).lowerSelectArmsV1:null;
  const readonly=rawArgs[0]==='--readonly-reference-v1';
  const dense=rawArgs[0]==='--dense-fp64';
  const denseBackend=dense?await import('../src/dense-fp64.mjs'):null;
  const compileDense=source=>denseBackend.compileDenseFP64(source,message=>console.error(message));
  const extended=rawArgs[0]==='--program-v2';
  const attoScalar=rawArgs[0]==='--atto-scalar-v1';
  const methodOnly=rawArgs[0]==='--class-methods-v1';
  const freestanding=rawArgs[0]==='--freestanding-core';
  const linkedCore=rawArgs[0]==='--linked-core';
  const coreLinked=rawArgs[0]==='--core-linked';
  let args=(meteredScalar||liveSelect||countedReady||selectArms||readonly||dense||extended||attoScalar||methodOnly||freestanding||linkedCore||coreLinked)?rawArgs.slice(1):rawArgs;
  let coreInput=null,coreSha256=null;
  if(linkedCore) {
    if(!args[0]?.startsWith('--core=')||args[0].length<8)
      throw Error('linked-core requires --core=/path/to/core.ores before app input');
    coreInput=args[0].slice('--core='.length);
    args=args.slice(1);
    if(args[0]?.startsWith('--core-sha256=')) {
      coreSha256=args[0].slice('--core-sha256='.length);
      if(!/^[a-f0-9]{64}$/.test(coreSha256))
        throw Error('core-sha256 requires 64 lowercase hex digits');
      args=args.slice(1);
    }
  }
  const checkOnly=args[0]==='--check';
  const factOnly=args[0]==='--static-facts';
  if (factOnly && (meteredScalar||liveSelect||countedReady||selectArms||readonly||dense||extended||attoScalar||methodOnly||freestanding||linkedCore||coreLinked)) throw Error('facts mode does not admit alternate dialects');
  const input=checkOnly||factOnly?args[1]:args[0];
  let extras=args.slice(checkOnly||factOnly?2:1);
  if(coreLinked){
    const opts=extras.filter(x=>x.startsWith('--core-source='));
    if(opts.length>1)throw Error('--core-linked accepts at most one --core-source=/absolute/core.ores');
    if(opts.length===1){
      coreInput=opts[0].slice('--core-source='.length);
      if(!isAbsolute(coreInput))throw Error('--core-source requires an absolute path');
      extras=extras.filter(x=>x!==opts[0]);
    }
  }
  if (!input || input.startsWith('--') || extras.length>1 ||
      (extras.length && !extras[0].startsWith('--out=')))
    throw Error('usage: oreslang-jsc [--entry-metered-scalar|--live-select-v1|--counted-ready-v1|--select-arms-v1|--readonly-reference-v1|--dense-fp64|--program-v2|--atto-scalar-v1|--class-methods-v1|--freestanding-core|--linked-core --core=/absolute/core.ores [--core-sha256=HEX]|--core-linked] [--check] input.ores [--core-source=/absolute/core.ores] [--out=/absolute/output.mjs]');
  if ((checkOnly||factOnly) && extras.length) throw Error('check/facts modes do not accept --out');
  const source=await readSource(resolve(input), {rejectBom:factOnly});
  if(coreLinked && coreLinkedModuleName(source)==='cmp'){
    if(coreInput!==null)throw Error('atto.core/cmp uses compiler-owned source');
    coreInput=BUNDLED_CMP;
    coreSha256=BUNDLED_CMP_SHA256;
  }
  if(coreLinked && coreInput===null)
    throw Error('--core-linked requires exactly one --core-source=/absolute/core.ores for numeric core');
  const coreSource=(linkedCore||coreLinked)?await readSource(resolve(coreInput),{rejectBom:coreLinked}):null;
  if(coreSha256!==null &&
     createHash('sha256').update(coreSource,'utf8').digest('hex')!==coreSha256)
    throw Error('linked core SHA-256 mismatch');
  if (factOnly) {
    await writeStdout(JSON.stringify(staticFactsV0(source))+'\n');
  } else if (checkOnly) {
    if (liveSelect) compileLiveSelectV1(source);
    else if (countedReady) compileCountedReadyV1(source);
    else if (selectArms) checkProgramV2(lowerSelectArmsV1(source));
    else if (readonly) compileReadonlyReferenceV1(source);
    else if (linkedCore) checkLinkedFreestandingCore({coreSource,appSource:source});
    else if (coreLinked) checkCoreLinkedProgram(source,coreSource);
    else if (freestanding) checkFreestandingCore(source);
    else if (dense) compileDense(source);
    else if (extended) checkProgramV2(source);
    else if (attoScalar) checkAttoScalarV1(source);
    else if (methodOnly) checkClassMethodsV1(source);
    else if (meteredScalar) compileUntrusted(source);
    else check(source);
    await writeStdout('OK\n');
  } else {
    const output=liveSelect?compileLiveSelectV1(source):countedReady?compileCountedReadyV1(source):selectArms?compileProgramV2(lowerSelectArmsV1(source)):readonly?compileReadonlyReferenceV1(source):linkedCore?compileLinkedFreestandingCore({coreSource,appSource:source}):coreLinked?compileCoreLinkedProgram(source,coreSource):
      freestanding?compileFreestandingCore(source):
      dense?compileDense(source):
      extended?compileProgramV2(source):
      attoScalar?compileAttoScalarV1(source):
      methodOnly?compileClassMethodsV1(source):meteredScalar?compileUntrusted(source):compile(source);
    if (!extras.length) await writeStdout(output);
    else {
      const outputPath=extras[0].slice('--out='.length);
      if (!outputPath || !isAbsolute(outputPath))
        throw Error('--out requires an absolute destination path');
      const dest=resolve(outputPath);
      if (await lstat(dest).then(()=>true).catch(e=>{if(e.code==='ENOENT')return false;throw e;}))
        throw Error('refusing to replace existing output');
      temp=join(dirname(dest),'.'+basename(dest)+'.'+randomBytes(12).toString('hex')+'.tmp');
      await writeFile(temp,output,{flag:'wx',mode:0o600});
      // Publish without replacing an existing destination, including race writers.
      await link(temp,dest);
      await unlink(temp);
      temp=null;
    }
  }
  }
} catch(e) {
  console.error(e instanceof Error?e.message:String(e));
  process.exitCode=1;
} finally {
  if(temp)await unlink(temp).catch(()=>{});
}

