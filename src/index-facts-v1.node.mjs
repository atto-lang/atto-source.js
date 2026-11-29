// Host-only declaration projection from the actual validated Atto scalar IR.
// No source scanning for declarations and no guest execution or runtime dependency.
import {createHash} from 'node:crypto';
import {projectBody} from './index-scalar-body-v1.mjs';
import {validIndexUnitPath} from './index-unit-path-v1.mjs';
import {compileToAttoScalarIRV1,compileProgramIRV2,tokenizeCountedProfileSource} from './program-v2.mjs';

const nameOK=s=>typeof s==='string'&&/^[A-Za-z_][A-Za-z0-9_]{0,127}(?![\s\S])/.test(s);
function checkedIndexProjection(source,unit,includeBody){
  if(!validIndexUnitPath(unit))throw Error('invalid logical unit');
  if(typeof source!=='string'||source.startsWith('\uFEFF')||source.includes('\0')||
     Buffer.byteLength(source,'utf8')>262144||Buffer.from(source,'utf8').toString('utf8')!==source)
    throw Error('invalid or oversized exact-byte source');
  // Reject source forms whose namespace/import identity may be erased or
  // synthesized by lowering. Tokens only restrict admission; never make facts.
  const forbidden=new Set(['import','module','namespace','using','requires','export','pub','struct','class','actor','enum','type','gen','generator','routine']);
  if(tokenizeCountedProfileSource(source).some(t=>forbidden.has(t.value)))
    throw Error('unsupported declaration profile');
  const ir=compileToAttoScalarIRV1(source);
  compileProgramIRV2(ir); // verify ordinary emission path, do not run the guest
  if(ir.sourceNamespace!==null||ir.modules.length||ir.classes?.length||
     ir.generators?.length||ir.fileExports?.length||!ir.functions.length||ir.functions.length>512)
    throw Error('unsupported closed root declaration profile');
  const records=[{
    kind:'unit',schema:'atto-index-facts-v1',unit,
    source_sha256:createHash('sha256').update(source,'utf8').digest('hex'),
    compiler:'atto-source.js',compiler_version:includeBody?'js-scalar-body-v1':'js-scalar-declarations-v1',
    compiler_git_sha:null,outcome:'accepted',diagnostic:null,precision:'none',
    lines:source.length?source.split('\n').length-(source.endsWith('\n')?1:0):0
  }];
  const ids=new Set();
  for(const fn of ir.functions){
    const {name,params}=fn;
    const types=fn.paramTypes??params.map(()=> 'int');
    if(fn.kind!=='fnc'||fn.module!==null||fn.pub||fn.throws?.length||
       !nameOK(name)||!params.every(nameOK)||new Set(params).size!==params.length||
       (fn.returnType??'int')!=='int'||types.length!==params.length||types.some(t=>t!=='int'))
      throw Error('unsupported callable declaration');
    const id=name+'/'+params.length;
    if(ids.has(id))throw Error('ambiguous callable identity');
    ids.add(id);
    const body=includeBody?projectBody(fn,ir.functions):null;
    records.push({kind:'function',id,qname:name,arity:params.length,owner:'top',
      ret:'int',suspends:false,line:0,col:0,end_line:0,coverage:'partial',
      gaps:body===null?['body-not-exported','spans-not-exported']:['body-profile-limited','spans-not-exported'],rejected:null});
    for(let i=0;i<params.length;i++){
      const p=params[i];
      records.push({kind:'binding',id:id+'#'+p+'@0',fn:id,name:p,type:'int',
        mutable:false,role:'param',param_index:i,line:0,col:0});
    }
    if(body!==null)records.push(...body);
  }
  const output=records.map(r=>JSON.stringify(r)).join('\n')+'\n';
  if(Buffer.byteLength(output,'utf8')>16*1024*1024)throw Error('fact stream exceeds budget');
  return {output,ir,records};
}

export function indexFactsV1(source,unit){
  return checkedIndexProjection(source,unit,true).output;
}


/** Checked local call graph from resolved scalar IR. Not complete dependencies. */
export function indexCallGraphV1(source,unit){
  // Call graph evidence must not depend on the separate body-fact budget.
  const {ir,records}=checkedIndexProjection(source,unit,false);
  const declarations=records.filter(r=>r.kind==='function').map(r=>r.id);
  if(declarations.length!==ir.functions.length||!declarations.includes('main/0'))
    throw Error('invalid declaration inventory');
  const edges=new Map();
  let visited=0;
  for(let i=0;i<ir.functions.length;i++){
    const owner=declarations[i];
    const walk=(expr,depth)=>{
      if(!expr||typeof expr!=='object'||depth>256||++visited>200000)
        throw Error('call graph traversal budget or invalid expression');
      const child=e=>walk(e,depth+1);
      switch(expr.kind){
        case 'int':case 'param':case 'capture':return;
        case 'local':child(expr.init);child(expr.body);return;
        case 'i32Check':case 'refinementCheck':case 'neg':child(expr.inner);return;
        case 'binary':child(expr.left);child(expr.right);return;
        case 'call':{
          const target=expr.target;
          if(!Number.isSafeInteger(target)||target<0||target>=declarations.length||
             !Array.isArray(expr.args)||expr.args.length!==ir.functions[target].params.length)
            throw Error('unresolved direct call');
          const callee=declarations[target];
          edges.set(owner+'\0'+callee,[owner,callee]);
          for(const arg of expr.args)child(arg);
          return;
        }
        default:throw Error('unsupported checked call graph expression: '+expr.kind);
      }
    };
    walk(ir.functions[i].body,0);
  }
  const direct_calls=[...edges.keys()].sort().map(k=>edges.get(k));
  const result=JSON.stringify({schema:'atto-index-checked-direct-calls-v1',producer:'atto-source.js',
    unit,source_sha256:records[0].source_sha256,declarations:declarations.sort(),
    direct_calls,dependency_complete:false});
  if(Buffer.byteLength(result,'utf8')>16*1024*1024)throw Error('call graph exceeds budget');
  return result;
}
