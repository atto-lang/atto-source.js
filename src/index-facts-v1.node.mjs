// Host-only declaration projection from the actual validated Atto scalar IR.
// No source scanning for declarations and no guest execution or runtime dependency.
import {createHash} from 'node:crypto';
import {projectBody} from './index-scalar-body-v1.mjs';
import {validIndexUnitPath} from './index-unit-path-v1.mjs';
import {fitsQuotedCfgUnit,CFG_RECEIPT_BYTE_LIMIT} from './index-cfg-receipt-budget.mjs';
import {compileToAttoScalarIRV1,compileToProgramIRV2,compileProgramIRV2,tokenizeCountedProfileSource} from './program-v2.mjs';

const nameOK=s=>typeof s==='string'&&/^[A-Za-z_][A-Za-z0-9_]{0,127}(?![\s\S])/.test(s);
function checkedIndexProjection(source,unit,{allowPublic=false,includeBody=false,cfg=false}={}){
  if(!validIndexUnitPath(unit))throw Error('invalid logical unit');
  if(typeof source!=='string'||source.startsWith('\uFEFF')||source.includes('\0')||
     Buffer.byteLength(source,'utf8')>262144||Buffer.from(source,'utf8').toString('utf8')!==source)
    throw Error('invalid or oversized exact-byte source');
  // Reject source forms whose namespace/import identity may be erased or
  // synthesized by lowering. Tokens only restrict admission; never make facts.
  const forbidden=new Set(['import','module','namespace','using','requires','export','pub','struct','class','actor','enum','type','gen','generator','routine']);
  if(tokenizeCountedProfileSource(source).some(t=>forbidden.has(t.value)&&!(allowPublic&&t.value==='pub')))
    throw Error('unsupported declaration profile');
  const indexLocals=includeBody?new Map():undefined;
  const ir=cfg?compileToProgramIRV2(source):compileToAttoScalarIRV1(source,indexLocals?{indexLocals}:undefined);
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
    if(fn.kind!=='fnc'||fn.module!==null||(!allowPublic&&fn.pub)||fn.throws?.length||
       !nameOK(name)||!params.every(nameOK)||new Set(params).size!==params.length||
       (fn.returnType??'int')!=='int'||types.length!==params.length||types.some(t=>t!=='int'&&!(cfg&&t==='bool')))
      throw Error('unsupported callable declaration');
    const id=name+'/'+params.length;
    if(ids.has(id))throw Error('ambiguous callable identity');
    ids.add(id);
    const body=includeBody?projectBody(fn,ir.functions,indexLocals):null;
    records.push({kind:'function',id,qname:name,arity:params.length,owner:'top',
      ret:'int',suspends:false,line:0,col:0,end_line:0,coverage:'partial',
      gaps:body===null?['body-not-exported','spans-not-exported']:['body-profile-limited','spans-not-exported'],rejected:null});
    for(let i=0;i<params.length;i++){
      const p=params[i];
      records.push({kind:'binding',id:id+'#'+p+'@0',fn:id,name:p,type:types[i],
        mutable:false,role:'param',param_index:i,line:0,col:0});
    }
    if(body!==null)records.push(...body);
  }
  const output=records.map(r=>JSON.stringify(r)).join('\n')+'\n';
  if(Buffer.byteLength(output,'utf8')>16*1024*1024)throw Error('fact stream exceeds budget');
  return {output,ir,records};
}

export function indexFactsV1(source,unit){
  return checkedIndexProjection(source,unit,{includeBody:true}).output;
}


/** Checked local call graph from resolved scalar IR. Not complete dependencies. */
export function indexCallGraphV1(source,unit){
  const {ir,records}=checkedIndexProjection(source,unit);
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


// Canonical CFG projection of the same checked program-v2 IR used by the
// declaration exporter. Legacy scalar-v1 wrapping arithmetic is not used.
export function indexCfgV1(source,unit){
  if(typeof unit!=='string')throw Error('invalid CFG logical unit');
  if(!fitsQuotedCfgUnit(unit))throw Error('CFG output budget');
  if(!validIndexUnitPath(unit))
    throw Error('invalid CFG logical unit');
  const {ir,records}=checkedIndexProjection(source,unit,{allowPublic:true,cfg:true});
  if(ir.functions.length>65||!ir.functions.some(f=>f.name==='main'&&f.params.length===0))
    throw Error('unsupported CFG function inventory');
  const names=new Set();
  let definitions=0,uses=0,totalBlocks=0;
  for(const f of ir.functions){
    if(names.has(f.name)||f.params.length>16)throw Error('unsupported CFG signature');
    names.add(f.name);
  }
  const functions=ir.functions.map(f=>{
    const blocks=[];let next=0;
    const block=()=>{
      if(++totalBlocks>128)throw Error('CFG block budget');
      const b={id:blocks.length?'b'+blocks.length:'entry',params:[],ops:[],term:null};
      blocks.push(b);return b;
    };
    let current=block();
    const budget=(d,u)=>{
      definitions+=d;uses+=u;
      if(definitions>4096||uses>16384)throw Error('CFG document budget');
    };
    const emit=(op,extra={},n=0,type='int')=>{
      budget(1,n);
      const v={id:next++,type};
      current.ops.push({...v,op,...extra});return v;
    };
    const term=(b,t)=>{if(b.term)throw Error('duplicate CFG terminator');b.term=t;};
    const edge=(b,args=[])=>({target:b.id,args:args.map(v=>v.id)});
    const parameterTypes=f.paramTypes??f.params.map(()=> 'int');
    const params=f.params.map((_,i)=>emit('Argument',{integer:String(i)},0,parameterTypes[i]));
    const needInt=v=>{if(v.type!=='int')throw Error('CFG integer operand');return v;};
    // Deliberately restricted flat mutable integer loop lane. Locals are
    // admitted only in functions containing this explicit checked IR node.
    let cursor=f.body;
    while(cursor.kind==='local')cursor=cursor.body;
    const loopLane=cursor.kind==='ordinaryLoop';
    const captures=new Map();
    function lower(e,depth=0){
      if(depth>=128)throw Error('CFG expression depth');
      switch(e.kind){
        case 'int':return emit('ConstantI64',{integer:e.value});
        case 'bool':
          if(typeof e.value!=='boolean')throw Error('CFG boolean encoding');
          return emit('ConstantBool',{boolean:e.value},0,'bool');
        case 'param':
          if(!Number.isSafeInteger(e.index)||e.index<0||e.index>=params.length)throw Error('CFG parameter reference');
          return params[e.index];
        case 'capture':
          if(!loopLane||!captures.has(e.slot))throw Error('CFG unbound capture');
          return captures.get(e.slot);
        case 'local':{
          if(!loopLane||captures.has(e.slot))throw Error('unsupported CFG local');
          const v=needInt(lower(e.init,depth+1));
          captures.set(e.slot,v);
          try{return lower(e.body,depth+1);}finally{captures.delete(e.slot);}
        }
        case 'ordinaryLoop':{
          if(!loopLane||!Array.isArray(e.states)||e.states.length<1||e.states.length>64||
             !e.steps.every(st=>['set','bind','mutableBind'].includes(st.kind)))
            throw Error('unsupported CFG flat loop');
          const outer=new Map(captures),slots=e.states.map(st=>st.slot);
          if(new Set(slots).size!==slots.length||slots.some(slot=>captures.has(slot)))
            throw Error('CFG loop slots');
          const initial=e.states.map(st=>needInt(lower(st.init,depth+1)));
          const from=current,header=block(),body=block(),exit=block();
          const phi=()=>{
            budget(1,0);const v={id:next++,type:'int'};header.params.push(v);return v;
          };
          slots.forEach(slot=>captures.set(slot,phi()));
          const state=new Set(slots),locals=new Set();
          budget(0,slots.length);term(from,{op:'jump',edge:edge(header,initial)});
          current=header;const c=lower(e.condition,depth+1);
          if(c.type!=='bool')throw Error('CFG loop condition');
          const condEnd=current;
          budget(0,1);term(condEnd,{op:'branch',condition:c.id,yes:edge(body),no:edge(exit)});
          current=body;
          for(const st of e.steps){
            if(st.kind==='set'){
              if(!state.has(st.slot))throw Error('unsupported CFG loop assignment');
              captures.set(st.slot,needInt(lower(st.value,depth+1)));
            }else{
              if(captures.has(st.slot))throw Error('CFG duplicate loop local');
              captures.set(st.slot,needInt(lower(st.init,depth+1)));locals.add(st.slot);
            }
          }
          budget(0,slots.length);term(current,{op:'jump',edge:edge(header,slots.map(slot=>captures.get(slot)))});
          // The exit sees the header's current values, not the last body's
          // definitions (which do not dominate a zero-trip exit).
          captures.clear();for(const [k,v] of outer)captures.set(k,v);
          slots.forEach((slot,i)=>captures.set(slot,header.params[i]));
          current=exit;const result=lower(e.body,depth+1);
          captures.clear();for(const [k,v] of outer)captures.set(k,v);
          return result;
        }
        case 'neg':{
          const right=needInt(lower(e.inner,depth+1));
          const left=emit('ConstantI64',{integer:'0'});
          return emit('CheckedSubtract',{left:left.id,right:right.id},2);
        }
        case 'binary':case 'compare':{
          const arithmetic=e.kind==='binary';
          const opcode=(arithmetic?new Map([['+','CheckedAdd'],['-','CheckedSubtract'],['*','CheckedMultiply'],['/','CheckedDivide']]):
            new Map([['==','EqualI64'],['!=','NotEqualI64'],['<','LessThanI64'],['<=','LessThanOrEqualI64'],['>','GreaterThanI64'],['>=','GreaterThanOrEqualI64']])).get(e.op);
          if(!opcode)throw Error('unsupported CFG binary operator');
          const left=needInt(lower(e.left,depth+1)),right=needInt(lower(e.right,depth+1));
          return emit(opcode,{left:left.id,right:right.id},2,arithmetic?'int':'bool');
        }
        case 'not':{
          const v=lower(e.inner,depth+1);
          if(v.type!=='bool')throw Error('CFG not operand');
          return emit('BoolNot',{left:v.id},1,'bool');
        }
        case 'if':{
          const cond=lower(e.condition,depth+1);
          if(cond.type!=='bool')throw Error('CFG condition type');
          const from=current,yes=block(),no=block();
          budget(0,1);term(from,{op:'branch',condition:cond.id,yes:edge(yes),no:edge(no)});
          current=yes;const a=lower(e.yes,depth+1),y=current;
          current=no;const b=lower(e.no,depth+1),n=current;
          if(a.type!==b.type)throw Error('CFG join type');
          const join=block();budget(1,2);
          term(y,{op:'jump',edge:edge(join,[a])});
          term(n,{op:'jump',edge:edge(join,[b])});
          const v={id:next++,type:a.type};join.params.push(v);current=join;
          return v;
        }
        case 'call':{
          const target=ir.functions[e.target];
          if(!target||e.args.length!==target.params.length||e.paramOrder||e.argOrder)
            throw Error('unsupported CFG call');
          const types=target.paramTypes??target.params.map(()=> 'int');
          const args=e.args.map((a,i)=>{
            const v=lower(a,depth+1);
            if(v.type!==types[i])throw Error('CFG call operand type');
            return v.id;
          });
          return emit('Call',{target:target.name,args},args.length);
        }
        default:throw Error('unsupported CFG expression: '+e.kind);
      }
    }
    const value=needInt(lower(f.body));
    budget(0,1);term(current,{op:'return',value:value.id});
    return {name:f.name,ret:'int',entry:'entry',params:parameterTypes,blocks};
  });
  const output=JSON.stringify({schema:'atto-index-scalar-cfg-v1',producer:'atto-source.js',
    unit,source_sha256:records[0].source_sha256,scope:'normal-flow-scalar-ssa',functions})+'\n';
  if(Buffer.byteLength(output,'utf8')>CFG_RECEIPT_BYTE_LIMIT)throw Error('CFG output budget');
  return output;
}
