// Portable compile-time-only core linker for the experimental program-v2
// integer dialect. The GENERATED ESM has no host imports. This compiler module
// has no filesystem reads, fetches, host grants or dynamic loaders. Supply trusted source bytes.
// This is a narrow adapter; the canonical cross-backend module resolver and
// dependency/effect closure are not yet implemented.
import {compileToLinkedFreestandingIR} from './freestanding-core-link.mjs';
import {compileProgramIRV2} from './program-v2.mjs';
import {bundledCoreUnit} from './shared-core-units.mjs';

export class CoreLinkError extends Error {
  constructor(message) {
    super('error: core linker: '+message);
    this.name='CoreLinkError';
  }
}

// The directive must be the first non-comment source content. No arbitrary
// path resolution or transitive package imports are admitted in this profile.
// Each compilation admits one registered core unit. Legacy core and std/core
// remain input spellings for the numeric unit. The compiler consumes trusted
// source bytes from its host and emits a guest without runtime imports.
const CORE_DIRECTIVE=/^import[ \t]+module[ \t]+core[ \t]+from[ \t]+(?:core\.numeric|"(?:core\.numeric|atto\.core\/numeric(?:\.atto)?|core|std\/core)")[ \t]*;/;
const BUNDLED_DIRECTIVE=/^import[ \t]+module[ \t]+([a-z][a-z0-9_]*)[ \t]+from[ \t]+(?:"([^"\r\n]+)"|core\.([a-z][a-z0-9_]*))[ \t]*;/;
const DIRECTIVE_COUNT=262144;
function leadingTrivia(source) {
  let i=0;
  while(i<source.length){
    if(/\s/.test(source[i])){i++;continue;}
    if(source.startsWith('//',i)){
      const end=source.indexOf('\n',i+2);
      i=end<0?source.length:end+1;
      continue;
    }
    if(source.startsWith('/*',i)){
      i+=2;let depth=1;
      while(i<source.length&&depth>0){
        if(source.startsWith('/*',i)){
          if(++depth>64)throw new CoreLinkError('comment nesting exceeded');
          i+=2;
        }else if(source.startsWith('*/',i)){depth--;i+=2;}
        else i++;
      }
      if(depth)throw new CoreLinkError('unterminated source comment');
      continue;
    }
    break;
  }
  return i;
}
function coreLinkedImport(source) {
  const start=leadingTrivia(source);
  const tail=source.slice(start);
  const bundled=BUNDLED_DIRECTIVE.exec(tail);
  if(bundled && bundledCoreUnit(bundled[1])) {
    const name=bundled[1];
    const selector=bundled[2]??'core.'+bundled[3];
    if(['core.'+name,'core/'+name,'core/'+name+'.atto',
        'atto.core/'+name,'atto.core/'+name+'.atto'].includes(selector))
      return {moduleName:name,end:start+bundled[0].length};
  }
  const core=CORE_DIRECTIVE.exec(tail);
  if(core) return {moduleName:'core',end:start+core[0].length};
  throw new CoreLinkError('expected leading registered compiler-owned core import;');
}

export function coreLinkedModuleName(source) {
  return coreLinkedImport(source).moduleName;
}

export function compileToCoreLinkedIR(applicationSource,coreSource) {
  if(typeof applicationSource!=='string'||typeof coreSource!=='string')
    throw new CoreLinkError('source inputs must be strings');
  // The standard parser enforces byte budgets, strict declarations, exact
  // signatures, duplicate-module rejection and typed call resolution.
  if(applicationSource.length+coreSource.length>DIRECTIVE_COUNT || new TextEncoder().encode(applicationSource).length+new TextEncoder().encode(coreSource).length>DIRECTIVE_COUNT)
    throw new CoreLinkError('combined source exceeds linker size budget');
  const {moduleName,end}=coreLinkedImport(applicationSource);
  const body=applicationSource.slice(end);
  if(!body.trim())throw new CoreLinkError('application has no declarations');

  // Preserve the current stricter closed-world linker after normalizing the header.
  return compileToLinkedFreestandingIR({
    coreSource, moduleName, appSource:'import module '+moduleName+' from "'+moduleName+'";\n'+body
  });
}
export function compileCoreLinkedProgram(applicationSource,coreSource) {
  return compileProgramIRV2(compileToCoreLinkedIR(applicationSource,coreSource));
}
export function checkCoreLinkedProgram(applicationSource,coreSource) {
  compileCoreLinkedProgram(applicationSource,coreSource);
  return true;
}
