// Experimental host-side SSA projection from the checked scalar-v1 IR.
// No guest instrumentation, source scanning, or runtime imports in emitted code.
// The verifier's graph/type checks do not establish translation correctness.
import {createHash} from 'node:crypto';
import {compileIndexDeclarationIR} from './compiler.mjs';
import {validIndexUnitPath} from './index-unit-path-v1.mjs';

const portableName=s=>typeof s==='string'&&/^[A-Za-z_][A-Za-z0-9_]{0,127}(?![\s\S])/u.test(s);
export function ssaEvidenceV1(source,unit){
  if(!validIndexUnitPath(unit)||typeof source!=='string'||source.charCodeAt(0)===0xfeff)
    throw Error('invalid exact source or unit identity');
  const ir=compileIndexDeclarationIR(source);
  if(ir.functions.length<1||ir.functions.length>128)throw Error('SSA function budget');
  const names=ir.functions.map(f=>{
    if(!portableName(f.name)||f.resultType!=='int'||!f.params.every(portableName))
      throw Error('unsupported portable scalar signature');
    return f.name+'/'+f.params.length;
  });
  let defs=0,uses=0;
  const functions=ir.functions.map((f,slot)=>{
    const params=f.params.map((_,i)=>({id:'p'+i,type:'int'}));
    defs+=params.length;
    if(defs>4096)throw Error('SSA definition budget');
    const ops=[];
    function operation(op,extra){
      if(++defs>4096)throw Error('SSA definition budget');
      if(extra.args&&(uses+=extra.args.length)>16384)throw Error('SSA operand budget');
      const id='v'+ops.length;
      ops.push({id,type:'int',op,...extra});
      return id;
    }
    function lower(e,depth=0){
      if(depth>256)throw Error('SSA expression depth');
      switch(e.kind){
        case 'int':return operation('const',{value:e.value});
        case 'param':return params[e.index].id;
        case 'neg':{
          const operand=lower(e.inner,depth+1);
          const zero=operation('const',{value:'0'});
          return operation('sub',{args:[zero,operand]});
        }
        case 'binary':{
          const op={'+':'add','-':'sub','*':'mul'}[e.op];
          if(!op)throw Error('unsupported SSA scalar operator');
          const left=lower(e.left,depth+1),right=lower(e.right,depth+1);
          return operation(op,{args:[left,right]});
        }
        case 'call':return operation('call',{callee:names[e.target],args:e.args.map(a=>lower(a,depth+1))});
        default:throw Error('unsupported SSA scalar expression');
      }
    }
    const value=lower(f.body);
    if(++uses>16384)throw Error('SSA operand budget');
    return {id:names[slot],params,result:'int',blocks:[{phis:[],ops,term:{op:'return',value}}]};
  });
  const output=JSON.stringify({schema:'atto-ssa-evidence-v1',unit,
    source_sha256:createHash('sha256').update(source,'utf8').digest('hex'),
    compiler:'atto-source.js',compiler_version:'js-scalar-ssa-v1',functions})+'\n';
  if(output.length>1048576)throw Error('SSA evidence text budget');
  return output;
}
