// Explicit closed-world source profile; no general function/actor lowering.
// Use the production lexer and fixed numeric slots; never interpolate user names.
import {tokenizeScheduledUnwindSource} from './program-v2.mjs';
const MAX=(1n<<63n)-1n, MIN=-(1n<<63n);
const RESERVED=new Set(['pub','suspends','fnc','run','Future','int','defer','await','return','recover','let','val','const','borrow','mut','self','new','select','if','true','false','raise','throw','panic']);
class Parser {
  constructor(source){this.tokens=tokenizeScheduledUnwindSource(source);this.i=0;this.params=new Map();this.used=new Set();this.defers=[];this.recovery=null;}
  peek(){return this.tokens[this.i];}
  fail(message){const t=this.peek();throw new Error('E_SCHEDULED_UNWIND_PROFILE: '+message+' at '+t.line+':'+t.col);}
  eat(v){const t=this.peek();if((t.kind==='id'||t.kind==='sym')&&t.value===v){this.i++;return true;}return false;}
  need(v){if(!this.eat(v))this.fail('expected '+v);}
  name(){const t=this.peek();if(t.kind!=='id'||! /^[A-Za-z_][A-Za-z_0-9]*$/.test(t.value)||RESERVED.has(t.value))this.fail('lexical parameter required');this.i++;return t.value;}
  consumeFuture(){
    const n=this.name();
    if(!this.params.has(n)||this.used.has(n))this.fail('expected unused Future<int> parameter');
    this.used.add(n);return this.params.get(n);
  }
  // The only consumer is a single tail call. No callback can be
  // published, stored, invoked twice or passed into a different actor.
  callback(){
    const bindings=new Map(),slots=[];
    const fresh=()=>{
      const n=this.name();
      if(n==='_'||this.params.has(n)||bindings.has(n))this.fail('capture binder collision');
      return n;
    };
    this.need('const');
    let name=fresh();this.need('=');
    while(this.eat('await')){
      if(slots.length>=4)this.fail('capture limit');
      bindings.set(name,slots.length);
      slots.push(this.consumeFuture());this.need(';');
      this.need('const');name=fresh();this.need('=');
    }
    if(!slots.length)this.fail('expected awaited integer capture');
    this.need('|');const arg=fresh();if(arg===name)this.fail('callback binder collision');
    this.need(':');this.need('int');this.need('|');this.need('->');this.need(arg);
    const terms=[],seen=new Set();
    while(this.peek().value!==';'){
      const op=this.eat('+')?'+':this.eat('-')?'-':this.eat('*')?'*':null;
      if(!op||terms.length>=slots.length)this.fail('expected checked capture operation');
      // Keep source precedence unambiguous for left-to-right execution.
      if(op==='*'&&terms.some(t=>t.op!=='*'))this.fail('mixed precedence unsupported');
      const key=this.name();
      if(!bindings.has(key)||seen.has(key))this.fail('expected distinct captured integer');
      seen.add(key);terms.push({op,index:bindings.get(key)});
    }
    if(seen.size!==slots.length)this.fail('unused captured local');
    this.need(';');this.need('return');this.need(name);
    const grouped=this.eat('(');
    if(!grouped){
      const end=this.tokens[this.i-1],sep=this.peek();
      this.need('::');const operation=this.peek();this.need('call');
      if(end.line!==sep.line||sep.line!==operation.line||
         end.col+end.value.length!==sep.col||sep.col+2!==operation.col)
        this.fail('expected contiguous ::call');
    }
    this.need('await');const argument=this.consumeFuture();
    if(grouped)this.need(')');
    return {slots,terms,argument};
  }
  parse(){
    this.need('pub');this.need('suspends');this.need('fnc');this.need('run');this.need('(');
    do {
      if(this.params.size>=8)this.fail('parameter quota exceeded');
      this.need('rebind');this.need('Future');this.need('<');this.need('int');this.need('>');const n=this.name();
      if(this.params.has(n))this.fail('duplicate parameter');this.params.set(n,this.params.size);
    }while(this.eat(','));
    this.need(')');this.need(':');this.need('int');this.need('{');
    while(true){
      if(this.eat('defer')){
        this.need('await');this.defers.push(this.consumeFuture());this.need(';');
      }else if(this.eat('recover')){
        if(this.recovery!==null)this.fail('one recovery callback supported');
        this.need('|');const err=this.name();this.need(',');const cursor=this.name();this.need('|');
        if(err===cursor||this.params.has(err)||this.params.has(cursor))this.fail('recovery binder collision');
        this.need('->');this.need('{');this.need('return');this.need('await');
        this.recovery=this.consumeFuture();this.need(';');this.need('}');this.need(';');
      }else break;
    }
    let body=null,value=null,callback=null;
    if(this.peek().value==='const'){
      callback=this.callback();
      body=callback.argument;
    }else{
      this.need('return');
      if(this.eat('await'))body=this.consumeFuture();
      else{
        const neg=this.eat('-');const t=this.peek();
        if(t.kind!=='int')this.fail('return requires a signed i64 literal or awaited Future<int>');
        this.i++;value=BigInt(t.value.replaceAll('_',''))*(neg?-1n:1n);
        if(value<MIN||value>MAX)this.fail('i64 literal overflow');
      }
    }
    if(this.recovery!==null&&body===null)this.fail('recovery requires a fallible body await');
    if(this.used.size!==this.params.size)this.fail('each Future<int> parameter must have exactly one lexical use');
    this.need(';');this.need('}');if(this.peek().kind!=='eof')this.fail('trailing source');
    return {params:this.params.size,defers:this.defers,recovery:this.recovery,body,value,callback};
  }
}
// AOT ESM, not eval or dynamic function construction. The trusted embedder
// passes the backend runtime module namespace; browser and Node use same bytes.
export function compileScheduledUnwindV1(source){
  const p=new Parser(source).parse();
  const registrations=p.defers.map(slot=>'  _ctx.register_scheduled_defer_slot(_rt.deferFuture,_f['+slot+']);');
  if(p.recovery!==null)registrations.push('  _ctx.register_scheduled_recover_slot(_rt.recoverFuture,_f['+p.recovery+']);');
  if(p.callback){
    const {slots,terms,argument}=p.callback;
    const inputs=slots.map(i=>'_f['+i+']').join(',');
    registrations.push('  const _slot=_rt.createHandlerSlot(_ctx,['+inputs+'],_f['+argument+'],'+JSON.stringify(terms)+');',
      '  _ctx.register_scheduled_defer_slot(_rt.dropHandlerSlot,_slot);');
  }
  const exit=p.callback?'_ctx.run_body_scheduled_slot(_rt.invokeHandlerSlot,_slot,_loop,_owner,_done)':p.body===null?'_ctx.return_frame_scheduled('+p.value+'n,_loop,_owner,_done)':'_ctx.run_body_scheduled_slot(_rt.awaitFuture,_f['+p.body+'],_loop,_owner,_done)';
  return 'export function start(_rt,_loop,_owner,_identity,_futures,_done){\n'+
    '  const _claim=_rt.claimFutures(_futures,'+p.params+');\n  const _f=_claim.futures;\n  try {\n'+
    '  const _ctx=_rt.createContext(_identity);\n  _ctx.push_frame(1);\n'+registrations.join('\n')+'\n'+
    '  const _admitted='+exit+';\n  if(_admitted)_claim.commit();\n  return _admitted;\n  } finally {_claim.abort();}\n}\n';
}
