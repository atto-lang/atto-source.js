// Opt-in closed integer metadata source profile. Uses the production
// Program-v2 lexer, planner, checked IR validator and ESM emitter.
// No dynamic metadata, methods, nested ordinary calls, rest or escaping values.
import {tokenizeClosedMetadataProfileSource,compileProgramIRV2,ProgramCompileError} from './program-v2.mjs';
import {validateProgramIRV2,PROGRAM_IR_VERSION,PROGRAM_IR_DIALECT,PROGRAM_IR_INT_MODEL} from './program-ir-v2.mjs';
import {build,CAP} from './callable-metadata-plan-v1.mjs';
const MAX=(1n<<63n)-1n,MIN=-(1n<<63n);
const reserved=new Set(('bind int main fnc return const let val pub define self this true false bool string class actor module import export default new while for if else await spawn task suspends panic throw raise trap try catch recover defer break continue end as do done pure void static mut rt take borrow copy share Some None Ok Err').split(' '));
const prefix='__atto_metadata_wrapper_v1_';
const bad=()=>{throw new ProgramCompileError('unsupported closed scalar metadata program',undefined,'E_METADATA_CLOSED');};
const int=value=>({kind:'int',value:String(value)});
const binary=(op,left,right)=>({kind:'binary',op,left,right});
export function lowerClosedMetadataScalarIR(source){
  if(typeof source!=='string'||source.length>4096||new TextEncoder().encode(source).length>4096)bad();
  const tokens=tokenizeClosedMetadataProfileSource(source);
  let i=0,nodes=0,invocations=0;
  const at=()=>tokens[i];
  const is=(kind,value)=>at()?.kind===kind&&(value===undefined||at().value===value);
  const eat=(kind,value)=>{if(!is(kind,value))return false;i++;return true;};
  const need=(kind,value)=>{if(!eat(kind,value))bad();};
  const sym=v=>eat('sym',v),req=v=>need('sym',v),word=v=>need('id',v);
  const name=()=>{if(!is('id'))bad();const s=at().value;i++;
    if(!/^[A-Za-z_][A-Za-z0-9_]{0,127}$/.test(s)||reserved.has(s)||s.startsWith(prefix))bad();
    return s;
  };
  const magnitude=()=>{if(!is('int'))bad();const n=BigInt(at().value.replaceAll('_',''));i++;return n;};
  const literal=()=>{const neg=sym('-');const n=magnitude();const value=neg?-n:n;if(value<MIN||value>MAX)bad();return String(value);};
  const list=(end,limit,read)=>{const out=[];if(sym(end))return out;
    do{if(out.length===limit)bad();out.push(read());}while(sym(','));req(end);return out;};
  req('@');word('bind');req('(');
  const fields=list(')',CAP,()=>{word('int');const n=name();const hasDefault=sym('?');if(hasDefault)req('=');return {name:n,type:'i64',hasDefault,value:hasDefault?literal():null};});
  if(!fields.length)bad();
  word('fnc');const target=name();req('(');
  const params=list(')',CAP,()=>{word('int');return name();});
  if(new Set(params).size!==params.length)bad();
  if(new Set(fields.map(f=>f.name)).size!==fields.length||fields.some(f=>params.includes(f.name)))bad();
  req('->');word('int');req('{');word('return');
  function parseExpr(mode,depth=0,minPrec=0){
    if(depth>=32||++nodes>2048)bad();
    let left;
    if(sym('-')){
      if(is('int')){
        const n=magnitude();if(n>MAX+1n)bad();left=int(-n);
      }else left={kind:'neg',inner:parseExpr(mode,depth+1,3)};
    }else if(is('int')){
      const n=magnitude();if(n>MAX)bad();left=int(n);
    }else if(sym('(')){left=parseExpr(mode,depth+1);req(')');}
    else if(mode==='body'){
      const n=name(),p=params.indexOf(n),m=fields.findIndex(f=>f.name===n);
      if(p>=0)left={kind:'param',index:p};
      else if(m>=0)left={kind:'metadata',index:m};
      else bad();
    }else if(mode==='entry'){
      const n=name();let site;
      if(n===target){site=makeSite(is('sym','::')?readBinding():[]);}
      else if(aliases.has(n))site=aliases.get(n);
      else bad();
      req('(');const args=list(')',CAP,()=>parseExpr('argument',depth+1));
      if(args.length!==params.length||++invocations>32)bad();
      sites[site].used=true;left={kind:'call',target:site,args};
    }else bad();
    for(;;){
      const op=at()?.kind==='sym'?at().value:null;
      const p=op==='*'?2:(op==='+'||op==='-')?1:0;
      if(p===0||p<minPrec)break;
      i++;left=binary(op,left,parseExpr(mode,depth+1,p+1));
    }
    return left;
  }
  // Precedence parsing bounds recursive descent but left-associated chains
  // can be deeper. Check the actual tree with the same 32-level profile cap.
  function bounded(e,depth=0){
    if(depth>=32)bad();
    switch(e.kind){
      case 'int':case 'param':case 'metadata':return;
      case 'neg':bounded(e.inner,depth+1);return;
      case 'binary':bounded(e.left,depth+1);bounded(e.right,depth+1);return;
      case 'call':for(const a of e.args)bounded(a,depth+1);return;
      default:bad();
    }
  }
  const body=parseExpr('body');bounded(body);req(';');req('}');
  word('fnc');word('main');req('(');req(')');req('->');word('int');req('{');
  const sites=[],aliases=new Map();
  function readBinding(){
    req('::');eat('id','bind');req('(');
    return list(')',CAP,()=>{const n=name();req('=');return {name:n,type:'i64',value:literal()};});
  }
  function makeSite(items){
    if(sites.length===8)bad();
    const plan=build(fields,items,params);if(plan.status!=='ok')bad();
    const ctx=Array(fields.length);
    plan.mapping.forEach((slot,j)=>{ctx[slot]=items[j].value;});
    fields.forEach((f,j)=>{if(plan.defaults&(1<<j))ctx[j]=f.value;});
    if(ctx.some(v=>typeof v!=='string')||ctx.length!==fields.length)bad();
    sites.push({ctx,used:false});return sites.length-1;
  }
  while(eat('id','const')){
    const alias=name();
    if(alias===target||aliases.has(alias)||params.includes(alias)||fields.some(f=>f.name===alias))bad();
    req('=');if(name()!==target)bad();
    const site=makeSite(readBinding());req(';');aliases.set(alias,site);
  }
  word('return');const entry=parseExpr('entry');bounded(entry);req(';');req('}');need('eof');
  if(!sites.length||sites.some(s=>!s.used))bad();
  function subst(e,ctx,depth=0){
    if(depth>=32)bad();
    switch(e.kind){
      case 'metadata':return int(ctx[e.index]);
      case 'int':case 'param':return {...e};
      case 'neg':return {kind:'neg',inner:subst(e.inner,ctx,depth+1)};
      case 'binary':return binary(e.op,subst(e.left,ctx,depth+1),subst(e.right,ctx,depth+1));
      default:bad();
    }
  }
  const fn=(name,pub,params,body)=>({module:null,name,kind:'fnc',pub,params,body});
  return validateProgramIRV2({schemaVersion:PROGRAM_IR_VERSION,dialect:PROGRAM_IR_DIALECT,
    integerModel:PROGRAM_IR_INT_MODEL,sourceNamespace:null,modules:[],
    functions:[...sites.map((s,j)=>fn(prefix+j,false,params,subst(body,s.ctx))),fn('main',true,[],entry)]});
}
export function compileClosedMetadataScalar(source){
  return compileProgramIRV2(lowerClosedMetadataScalarIR(source));
}
