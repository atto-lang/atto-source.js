// Host-only facts-v1 declaration pilot. Not full semantic or source-span parity.
import {createHash} from 'node:crypto';
import {compileIndexDeclarationIR} from './compiler.mjs';
import {validIndexUnitPath} from './index-unit-path-v1.mjs';

const identifier = /^[A-Za-z_][A-Za-z_0-9]{0,127}$/u;

export function indexDeclarationsV1(source, unit) {
  if (!validIndexUnitPath(unit)) throw Error('invalid logical .atto unit path');
  if (typeof source !== 'string' || source.charCodeAt(0) === 0xfeff)
    throw Error('exact source bytes require a string without BOM');
  // Compiler validates UTF-16, byte limits, parsing, call resolution and IR.
  // No source regex is used to recover declaration metadata.
  const ir = compileIndexDeclarationIR(source);
  const records = [{
    kind:'unit', schema:'atto-index-facts-v1', unit,
    source_sha256:createHash('sha256').update(source,'utf8').digest('hex'),
    compiler:'atto-source.js', compiler_version:'js-scalar-declarations-v1',
    compiler_git_sha:null, outcome:'accepted', diagnostic:null,
    precision:'none', lines:source.length ? source.split('\n').length - (source.endsWith('\n') ? 1 : 0) : 0
  }];
  if (!ir.functions.length || ir.functions.length > 512) throw Error('invalid declaration inventory size');
  const seen = new Set();
  for (const fn of ir.functions) {
    if (!identifier.test(fn.name) || fn.resultType !== 'int' ||
        fn.params.some(p=>!identifier.test(p)) || new Set(fn.params).size !== fn.params.length)
      throw Error('unsupported scalar declaration identity');
    const id = fn.name+'/'+fn.params.length;
    if (seen.has(id)) throw Error('duplicate declaration identity');
    seen.add(id);
    records.push({kind:'function',id,qname:fn.name,arity:fn.params.length,
      owner:'top',ret:'int',suspends:false,line:0,col:0,end_line:0,
      coverage:'partial',gaps:['body-not-exported','spans-not-exported'],rejected:null});
    fn.params.forEach((name,param_index)=>records.push({
      kind:'binding',id:id+'#'+name+'@0',fn:id,name,type:'int',mutable:false,
      role:'param',param_index,line:0,col:0
    }));
  }
  const output = records.map(record=>JSON.stringify(record)).join('\n')+'\n';
  if (Buffer.byteLength(output,'utf8') > 16*1024*1024) throw Error('fact stream exceeds budget');
  return output;
}
