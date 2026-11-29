// Host-only facts-v1 declaration pilot. Not full semantic or source-span parity.
import {createHash} from 'node:crypto';
import {compileIndexDeclarationIR} from './compiler.mjs';

const identifier = /^[A-Za-z_][A-Za-z_0-9]{0,127}$/u;
function logicalUnit(unit) {
  return typeof unit === 'string' && unit.length <= 512 && unit.length >= 6 &&
    unit.endsWith('.atto') && unit.split('/').every(p =>
      p !== '.' && p !== '..' && /^[A-Za-z0-9_.-]+$/u.test(p) && !/[\r\n]/u.test(p));
}

export function indexDeclarationsV1(source, unit) {
  if (!logicalUnit(unit)) throw Error('invalid logical .atto unit path');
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
    precision:'none', lines:source.split(/\r\n|\r|\n/u).length -
      (/\r$|\n$/u.test(source) ? 1 : 0)
  }];
  const seen = new Set();
  for (const fn of ir.functions) {
    if (!identifier.test(fn.name) || fn.resultType !== 'int' ||
        fn.params.some(p=>!identifier.test(p)))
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
  return records.map(record=>JSON.stringify(record)).join('\n')+'\n';
}
