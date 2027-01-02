// Host-neutral freestanding entrypoint for the verified pure integer core subset.
// Importing this module must never load Node, OS, filesystem or Worker adapters.
import {compileToProgramIRV2,compileProgramIRV2} from './program-v2.mjs';
import {isProtectedPreludeIdentity} from './automatic-prelude.mjs';
import {bundledCoreUnit,coreModuleSource} from './shared-core-units.mjs';

export class FreestandingCoreError extends Error {
  constructor(message) {
    super('error: freestanding core: '+message);
    this.name='FreestandingCoreError';
  }
}

// Modules that can be compiled alone, without an application around them.
const STANDALONE_MODULES = ['core', 'perf_policy'];

export function compileFreestandingCore(source, moduleName = 'core') {
  if (typeof source !== 'string')
    throw new FreestandingCoreError('core source must be a string');
  if (!STANDALONE_MODULES.includes(moduleName) && !bundledCoreUnit(moduleName))
    throw new FreestandingCoreError('unsupported freestanding core unit');
  const ir=compileToProgramIRV2(coreModuleSource(source,moduleName),{freestandingCore:true});
  // Guard the same compiler-owned ADT/collection names as Java and Rust.
  // This does not grant any new allocation, borrowing or generic lowering.
  if (ir.functions.some(f => isProtectedPreludeIdentity(f.name))) {
    throw new FreestandingCoreError('E_PRELUDE_SPOOF: source function cannot replace compiler-owned prelude identity');
  }
  // A namespace is a file-level identity, not a runtime module. Core libraries
  // may therefore export functions directly from `namespace core;` without
  // manufacturing a `core` object. Keep legacy `define module core` working.
  const moduleCore = ir.sourceNamespace === null &&
    ir.modules.length === 1 && ir.modules[0] === moduleName;
  const namespaceCore = moduleName === 'core' && ir.sourceNamespace === 'core' && ir.modules.length === 0;
  if ((!moduleCore && !namespaceCore) || !ir.functions.length ||
      ir.functions.some(f => f.kind !== 'fnc' ||
        f.module !== (moduleCore ? moduleName : null)) ||
      (ir.classes?.length ?? 0) !== 0 || (ir.generators?.length ?? 0) !== 0)
    throw new FreestandingCoreError(
      moduleName === 'core' ? 'requires one core module or namespace core with source-only functions'
        : 'requires one ' + moduleName + ' module with source-only functions');
  // The validated program-v2 dialect has no imports, host access, FFI,
  // allocations, clocks, networking, OS handles, dynamic loaders or reflection.
  // This is a deliberately narrow *source-effect* admission proof, not a
  // general Oreslang core tier classifier or a JS no-GC guarantee.
  return compileProgramIRV2(ir);
}

// Additive closed-world parser for Atto Core math, written either as
// 'define module math' (the shared source) or in the file namespace atto.core.math.
// Callers provide explicitly trusted source bytes. 'use namespace' is NOT a
// package import grant, a filesystem path, or a dynamic JS runtime global.
export function compileOwnedCoreMath(source) {
  const ir=compileToProgramIRV2(source,{freestandingCore:true});
  const inModule=ir.sourceNamespace===null && ir.modules.length===1 && ir.modules[0]==='math';
  const inNamespace=ir.sourceNamespace==='atto.core.math' && ir.modules.length===0;
  if((!inModule && !inNamespace) ||
     !ir.functions.length || !ir.functions.some(f=>f.pub) ||
     ir.functions.some(f=>f.module!==(inModule?'math':null)||f.kind!=='fnc') ||
     (ir.classes?.length??0) || (ir.generators?.length??0) ||
     (ir.fileExports?.length??0))
    throw new FreestandingCoreError('math requires only public top-level functions in define module math or use namespace atto.core.math');
  // Internal checked-IR export adapter: the caller-verified lexical namespace
  // is represented as the existing frozen 'math' ESM API for compatibility.
  // Both pre- and post-adaptation IR go through the production validator.
  const adapted={...ir,sourceNamespace:null,modules:['math'],
    functions:ir.functions.map(f=>({...f,module:'math'}))};
  return compileProgramIRV2(adapted);
}

// Production parser + typed-IR + checked-ESM path for the *pure* backend-owned
// core/cell policy. This compiles integer/bool admission predicates, NOT a
// Cell<T>, RefCell<T>, loan token, lock or mutable memory capability. The
// caller supplies trusted bytes; this function grants no import authority.
// Require the complete reviewed interface: a spoofed or partially linked
// module must not acquire a trusted-looking "cell" export.
export function compileOwnedCoreCellPolicy(source) {
  const ir=compileToProgramIRV2(source,{freestandingCore:true});
  const signatures=new Map([
    ['can_borrow_read','bool'],['can_borrow_write','bool'],
    ['readers_after_acquire','int'],['readers_after_release','int'],
    ['valid_loan_state','bool'],['can_owner_read','bool'],
    ['can_owner_write','bool'],['can_move_owner','bool'],
    ['can_suspend_unpinned','bool']
  ]);
  if(ir.sourceNamespace!==null || ir.modules.length!==1 ||
     ir.modules[0]!=='cell' || ir.functions.length!==signatures.size ||
     (ir.classes?.length??0)!==0 || (ir.generators?.length??0)!==0 ||
     (ir.fileExports?.length??0)!==0)
    throw new FreestandingCoreError('cell policy requires one complete pure compiler-owned module');
  const seen=new Set();
  for(const fn of ir.functions) {
    if(!signatures.has(fn.name) || seen.has(fn.name) ||
       fn.module!=='cell' || fn.kind!=='fnc' || !fn.pub ||
       (fn.returnType??'int')!==signatures.get(fn.name) ||
       fn.params.length!==2 ||
       fn.paramTypes?.[0]!=='int' || fn.paramTypes?.[1]!=='bool')
      throw new FreestandingCoreError('cell policy declaration/signature mismatch');
    seen.add(fn.name);
  }
  // The full ESM generator receives only the validated, resolved source IR.
  // Its output is pure arithmetic/boolean code, never host-resource imports.
  return compileProgramIRV2(ir);
}


export function checkFreestandingCore(source, moduleName) {
  compileFreestandingCore(source, moduleName);
  return true;
}

