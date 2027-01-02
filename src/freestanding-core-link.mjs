// Closed-world pure core linker for the experimental signed-i64 program-v2.
// It is intentionally NOT a general Oreslang import resolver or std linker.
// The caller supplies both complete source strings; no filesystem/network.
import {compileToProgramIRV2,compileProgramIRV2} from './program-v2.mjs';
import {checkFreestandingCore,FreestandingCoreError} from './freestanding-core.mjs';
import {bundledCoreUnit,coreModuleSource} from './shared-core-units.mjs';

const HEADER=/^import[ \t]+module[ \t]+core[ \t]+from[ \t]+"(core|std\/core)"[ \t]*;[ \t]*(?:\r?\n|$)/;
const BUNDLED_HEADER=/^import[ \t]+module[ \t]+([a-z][a-z0-9_]*)[ \t]+from[ \t]+"([a-z][a-z0-9_]*)"[ \t]*;[ \t]*(?:\r?\n|$)/;
const MAX_COMBINED_BYTES=262144;

export function compileToLinkedFreestandingIR({coreSource,appSource,moduleName='core'}) {
  if(typeof coreSource!=='string'||typeof appSource!=='string')
    throw new FreestandingCoreError('core and application sources must be strings');
  // One explicit import at the first byte, rather than magically importing
  // a standard library or scanning arbitrary comments for what looks like it.
  if(moduleName!=='core' && !bundledCoreUnit(moduleName))
    throw new FreestandingCoreError('unsupported freestanding core unit');
  const match=(moduleName==='core'?HEADER:BUNDLED_HEADER).exec(appSource);
  if(!match || (moduleName!=='core' && (match[1]!==moduleName || match[2]!==moduleName)))throw new FreestandingCoreError(
    moduleName==='core' ? 'application must begin with import module core from "core"; (legacy "std/core" is accepted)'
      : 'application must begin with import module '+moduleName+' from "'+moduleName+'";');
  const userSource=appSource.slice(match[0].length);
  if(!userSource.trim())throw new FreestandingCoreError('empty application source');
  // All core source is independently checked before any application symbols
  // are admitted. Do not trust its name or directory path as proof of purity.
  checkFreestandingCore(coreSource,moduleName);
  // Embed one already-validated core module in the same source compilation.
  // The standard program-v2 resolver now sees both sets of actual functions,
  // validates visibility, signature arities and call graph, and refuses host
  // calls or unknown imports. No runtime JS 'import' is introduced.
  const moduleSource=coreModuleSource(coreSource,moduleName);
  const combined=moduleSource+'\n'+userSource;
  if(new TextEncoder().encode(combined).length>MAX_COMBINED_BYTES)
    throw new FreestandingCoreError('combined source budget exceeded');
  const ir=compileToProgramIRV2(combined,{freestandingCore:true});
  if(ir.sourceNamespace!==null||ir.modules.length!==1||ir.modules[0]!==moduleName)
    throw new FreestandingCoreError('application may not declare another module or namespace');
  // Validate the application as well as the supplied core unit.
  if(ir.classes?.length||ir.generators?.length)
    throw new FreestandingCoreError('E_CORE_LAYER: linked application requires pure file functions');
  const coreIR=compileToProgramIRV2(moduleSource,{freestandingCore:true});
  const count=coreIR.functions.length;
  if(ir.functions.length<=count || ir.functions.slice(0,count).some(f=>f.module!==moduleName) ||
     ir.functions.slice(count).some(f=>f.module!==null))
    throw new FreestandingCoreError('application may only declare pure file functions');
  if(!ir.functions.slice(count).some(f=>f.pub))
    throw new FreestandingCoreError('application requires a public entrypoint');
  return ir;
}

export function compileLinkedFreestandingCore(sources) {
  return compileProgramIRV2(compileToLinkedFreestandingIR(sources));
}

export function checkLinkedFreestandingCore(sources) {
  compileLinkedFreestandingCore(sources);
  return true;
}
