import {lowerOwnedRegion} from './rir2-core.mjs';
import {memorySlot,groupHandler} from './actor-memory-group.mjs';
import {compile_actor_state_counter,frameGuard} from './actor-state-counter.mjs';
import {missingBangKeywordSeparator} from './bang-keyword-separator.mjs';
import {preflightCoreFutureOwnership} from './core-future-ownership.mjs';
import { transpile_result_int_parse_tokens } from './result-int-parse-compiler.mjs';
// Deliberately a strict AttoLang subset, not the full frontend.
// Unsupported syntax MUST fail closed. Never splice source into generated JS.
const MAX_SOURCE = 64 * 1024;
const MAX_TOKENS = 4096;
const MAX_DEPTH = 64;
const INT_MAX = 9223372036854775807n;
const INT_MIN = -9223372036854775808n;
export class TranspileError extends Error {
  constructor(code) { super(code); this.name = 'TranspileError'; this.code = code; }
}
// Bound decimal work before creating BigInt. Long padded zeros are safe:
// only the significant suffix is converted after signed-i64 range checking.
function checked_decimal(token, ceiling=INT_MAX) {
  const significant=token.replace(/^0+/, '') || '0';
  const bound=ceiling.toString();
  if(significant.length>bound.length||
     (significant.length===bound.length && significant>bound))
    throw new TranspileError('E_INT_OVERFLOW');
  return BigInt(significant);
}
function tokenize(source,positions) {
  const tokens = [];
  let i=0;
  while (i < source.length) {
    const tail = source.slice(i);
    const match = /^(?:[\s\u0085]+|\/\/[^\r\n\u0085\u2028\u2029]*|\/\*[\s\S]*?\*\/)/.exec(tail);
    if (match) { i += match[0].length; continue; }
    if (tail[0] === '@' && /^@Actor(?:Lifetime)?FrameBudget\b/.test(tail)) {
      if (tokens.push('@') > MAX_TOKENS) throw new TranspileError('E_TOKEN_LIMIT');
      i++;
      continue;
    }
    if(positions) positions[tokens.length]=i;
    const contextualWord = /^[A-Za-z_][A-Za-z_0-9]*/.exec(tail)?.[0];
    if (contextualWord && missingBangKeywordSeparator(contextualWord, tail.slice(contextualWord.length)))
      throw new TranspileError('E_BANG_KEYWORD_WHITESPACE');
    // Admit only the two ownership spellings needed by the sealed Future
    // negative preflight. No Worker ownership lowering is granted by this.
    const ownershipBang=/^(take|borrow)!(?=[ \t\r\n\v\f])/.exec(tail);
    if(ownershipBang){
      tokens.push(ownershipBang[1],'!');
      if(tokens.length>MAX_TOKENS)throw new TranspileError('E_TOKEN_LIMIT');
      i+=ownershipBang[0].length;
      continue;
    }
    // Contiguous contextual actor forms retain precise unsupported diagnostics.
    const actorBang=/^(stop|pipe|rpipe|share)!(?=[ \t\r\n\v\f])/.exec(tail);
    if(actorBang){
      tokens.push(actorBang[0]);
      if(tokens.length>MAX_TOKENS)throw new TranspileError('E_TOKEN_LIMIT');
      i+=actorBang[0].length;continue;
    }
    // Only the four exceptional-control words may consume a contiguous bang.
    // Never widen arbitrary identifiers to name!; preserve != / !eq boundaries.
    // Full effects stay fail-closed in this trusted checked-Result subset.
    const bang=/^(?:trap|throw|raise|panic)!/.exec(tail);
    if(bang&&tail[bang[0].length]==='=')throw new TranspileError('E_UNSUPPORTED_TOKEN');
    if(bang && tail[bang[0].length]!=='=' &&
        !/^eq(?![A-Za-z_0-9])/.test(tail.slice(bang[0].length))) {
      if(!/^[ \t\r\n\v\f]$/.test(tail[bang[0].length]??''))
        throw new TranspileError('E_BANG_KEYWORD_WHITESPACE');
      tokens.push(bang[0]);
      if(tokens.length>MAX_TOKENS)throw new TranspileError('E_TOKEN_LIMIT');
      i+=bang[0].length;
      continue;
    }
    const token = /^(?:"(?:\\(?:["\\/bfnrt]|u[0-9a-fA-F]{4})|[^"\\\x00-\x1f])*"|->|<-|@|<<<|>>>|<<|>>|\^\^=|\^\^|&&|\|\||==|!=|[A-Za-z_][A-Za-z_0-9]*|[0-9]+|[(){}:;,+*\-.=<>?^&|])/.exec(tail);
    if (!token) throw new TranspileError('E_UNSUPPORTED_TOKEN');
    tokens.push(token[0]);
    if (tokens.length > MAX_TOKENS) throw new TranspileError('E_TOKEN_LIMIT');
    i += token[0].length;
  }
  return tokens;
}
// Only split shift-like closers in recognized type contexts. Never join
// spaced operator tokens or reinterpret << / >> as arithmetic.
function normalize_generic_closers(tokens) {
  const nominal=new Set(['task','Mutex','Option','Future','TaskFuture','ActorFuture','Result','Map','Channel','ActorMail']);
  const out=[];let depth=0;
  for(const token of tokens){
    // Constructor payload bindings are angle-delimited but are not generic
    // type tests. Preserve the Result parser's nested-pattern diagnostics.
    const nominalPattern=out.at(-3)==='on'&&out.at(-2)==='is'&&['Ok','Err','Some','None'].includes(out.at(-1));
    if(token==='<'&&(depth>0||nominal.has(out.at(-1))||nominalPattern)){depth++;out.push(token);}
    else if(depth>0&&['>','>>','>>>'].includes(token)){
      const closers=Math.min(depth,token.length);
      for(let j=0;j<closers;j++)out.push('>');
      depth-=closers;
      const remainder=token.slice(closers);
      if(remainder)out.push(remainder);
    }else out.push(token);
    if(out.length>MAX_TOKENS)throw new TranspileError('E_TOKEN_LIMIT');
  }
  return out;
}
// This restricted compiler has no guest mutex/lease implementation. Still
// diagnose the stable nominal resource constructor grammar before lowering.
// These are lexer tokens (comments/whitespace omitted), not regexes on raw
// attacker-controlled source, and checking does not grant any runtime access.
function reject_unsupported_mutex_constructor(tokens) {
  for (let i = 0; i < tokens.length; i++) {
    if (tokens[i] !== 'Mutex' || tokens[i + 1] !== '<') continue;
    let depth = 0, end = -1;
    for (let j = i + 1; j < tokens.length; j++) {
      if (tokens[j] === '<') depth++;
      if (tokens[j] === '>') {
        depth--;
        if (depth === 0) { end = j; break; }
        if (depth < 0) break;
      }
    }
    if (end < 0 || tokens[end + 1] !== '(') continue; // type, not constructor
    if (tokens[i - 1] !== 'new') throw new TranspileError('E_NEW_REQUIRED');
    throw new TranspileError('E_LOCK_UNSUPPORTED');
  }
}
// The Worker frontend and scalar compiler must reject the same sealed Future
// ownership violations before emitting an artifact. Limit the shared
// preflight to sealed formals, constructors and declarations; unrelated
// inline-task generic arguments retain their original diagnostics.
function preflight_worker_future_formals(tokens){
  const sealed=new Set(['Future','TaskFuture','ActorFuture']);
  const isId=t=>typeof t==='string'&&/^[A-Za-z_][A-Za-z_0-9]*$/.test(t);
  let candidate=false;
  for(let i=0;i<tokens.length;i++){
    if(['new','class','actor','struct'].includes(tokens[i])&&sealed.has(tokens[i+1])){
      candidate=true;break;
    }
    if(tokens[i]!=='fnc'||!isId(tokens[i+1]))continue;
    let start=i+2;
    if(tokens[start]==='<'){
      let depth=1;
      for(start++;start<tokens.length&&depth;start++){
        if(tokens[start]==='<')depth++;
        else if(tokens[start]==='>')depth--;
      }
      if(depth)continue;
    }
    if(tokens[start]!=='(')continue;
    let parens=1;
    for(let j=start+1;j<tokens.length&&parens;j++){
      if(tokens[j]==='(')parens++;
      else if(tokens[j]===')')parens--;
      else if(sealed.has(tokens[j])&&tokens[j+1]==='<'){candidate=true;break;}
    }
    if(candidate)break;
  }
  // Reject sealed nominal declarations through every supported declaration
  // keyword, even where the scalar ownership preflight has no positive lane.
  for(let i=0;i+1<tokens.length;i++){
    if(['enum','contract','interface','trait','type','alias','namespace','module','record'].includes(tokens[i])&&sealed.has(tokens[i+1]))
      throw new TranspileError('E_RESERVED');
  }
  if(candidate){
    preflightCoreFutureOwnership(tokens.map(value=>({kind:isId(value)?'id':'sym',value})),
      code=>{throw new TranspileError(code);});
    // A sealed candidate may never fall through to ordinary Worker lowering.
    throw new TranspileError('E_UNSUPPORTED_TYPE');
  }
  // Preserve the previous no-ownership-token behavior outside this preflight.
  if(tokens.includes('!'))throw new TranspileError('E_UNSUPPORTED_TOKEN');
}
// Same bounds as LLVM. A scalar Worker has one receiver frame, so every
// positive depth admits that frame. Unspecified lifetime is unlimited.
function actorPolicy(tokens) {
  if (tokens[0] !== '@') return {tokens};
  const seen = new Set();
  let depth = 16, lifetime, i = 0;
  while (tokens[i] === '@') {
    const attribute = tokens[++i];
    const cumulative = attribute === 'ActorLifetimeFrameBudget';
    const value = tokens[i + 2];
    if ((!cumulative && attribute !== 'ActorFrameBudget') || seen.has(attribute) ||
        tokens[i + 1] !== '(' || !/^[0-9]{1,2}$/.test(value ?? '') || tokens[i + 3] !== ')' ||
        (cumulative ? +value < 1 || +value > 64 : +value > 16))
      throw new TranspileError('E_ACTOR_FRAME_BUDGET');
    seen.add(attribute);
    if (cumulative) lifetime = +value;
    else depth = +value;
    i += 4;
  }
  if (tokens[i] !== 'define' || tokens[i + (tokens[i+1] === 'serial' ? 2 : 1)] !== 'actor')
    throw new TranspileError('E_ACTOR_FRAME_TARGET');
  return {tokens:tokens.slice(i), limit:depth === 0 ? 0 : lifetime};
}

function checked_tokens(source,positions) {
  if (typeof source !== 'string' || new TextEncoder().encode(source).byteLength > MAX_SOURCE) throw new TranspileError('E_SOURCE_LIMIT');
  // Raw terminal controls and NUL must not be hidden in comments or
  // visually interfere with reviewing source code before compilation.
  for (let offset = 0; offset < source.length; offset++) {
    const code = source.charCodeAt(offset);
    if (code === 0 || code === 0x1b || code === 0x7f)
      throw new TranspileError('E_RAW_SOURCE_CONTROL');
    // TextEncoder replaces lone surrogates with U+FFFD. Reject the raw
    // source instead of silently changing its contents (including comments).
    if (code >= 0xd800 && code <= 0xdbff) {
      const tail = source.charCodeAt(offset + 1);
      if (tail < 0xdc00 || tail > 0xdfff || Number.isNaN(tail))
        throw new TranspileError('E_INVALID_UTF16');
      offset++; // An intact surrogate pair denotes one valid scalar value.
    } else if (code >= 0xdc00 && code <= 0xdfff) {
      throw new TranspileError('E_INVALID_UTF16');
    }
  }
  // Inspect the raw source before the lexer discards comments.
  // Trojan Source controls can reorder displayed source invisibly.
  if (/[\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]/u.test(source))
    throw new TranspileError('E_BIDI_CONTROL');
  const rawTokens=tokenize(source,positions);
  if(rawTokens.some(t=>['pipe','rpipe','pipe!','rpipe!'].includes(t)))
    throw new TranspileError('E_UNSUPPORTED_CONTINUOUS_PIPE');
  if(rawTokens.includes('stop!'))throw new TranspileError('E_STOP_BACKEND_UNSUPPORTED');
  for(let j=0;j<rawTokens.length;j++){
    if(rawTokens[j]!=='.')continue;
    const member=rawTokens[j+1];
    if(member==='try_publish')throw new TranspileError('E_ACTOR_PUBSUB_UNSUPPORTED');
    if(['get_ready','get_done'].includes(member)&&rawTokens[j+2]==='(')
      throw new TranspileError(member==='get_ready'?'E_UNSUPPORTED_ACTOR_READY_FUTURE':'E_UNSUPPORTED_ACTOR_DONE_FUTURE');
    if(['ready','done'].includes(member))throw new TranspileError('E_UNSUPPORTED_ACTOR_LIFECYCLE_PROPERTY');
  }
  const tokens=normalize_generic_closers(rawTokens);
  preflight_worker_future_formals(tokens);
  reject_unsupported_mutex_constructor(tokens);
  return tokens;
}
// Explicit opt-in. Keep the default worker ABI and allocation cost unchanged.
export function transpile_actor_group(source, {capacity = 64} = {}) {
  const handler = groupHandler(capacity);
  const {tokens,limit} = actorPolicy(checked_tokens(source));
  if (tokens[0] !== 'define' || tokens[1] === 'enum')
    throw new TranspileError('E_ACTOR_GROUP_UNSUPPORTED');
  if (tokens.includes('<<') || tokens.includes('>>')) throw new TranspileError('E_IO_UNSUPPORTED');
  refuse_actor_field(tokens);
  const guest = tokens.includes('handle_state') && !declares_block_only(tokens)
    ? compile_actor_state_counter(tokens, code => { throw new TranspileError(code); }, true, limit)
    : transpile_actor_tokens(tokens, true, limit);
  return {...guest, guest_abi:'atto.js.actor-memory-group.v1', capacity,
    module_source:guest.module_source + handler};
}

// Closed, nonescaping receiver. Only checked i64 data reaches scalar emission.
function lower_impl(tokens) {
  let i=0;
  const fail=code=>{throw new TranspileError(code);};
  const eat=t=>tokens[i]===t && (++i,true);
  const need=(...ts)=>{for(const t of ts)if(!eat(t))fail('E_IMPL_SYNTAX');};
  const name=()=>{
    const n=tokens[i++];
    if(!/^[a-z][a-z_0-9]*$/.test(n??'') ||
       /^(self|pub|mtd|return|fnc|val|let|new|int|bool|true|false|impl|class|struct|define|declare|end|as|actor|init|constructor|mut|static|await|spawn|if|else|match|void)$/.test(n))
      fail('E_IMPL_NAME');
    return n;
  };
  const literal=()=>{
    if(!/^[0-9]+$/.test(tokens[i]??''))fail('E_IMPL_INTEGER');
    return checked_decimal(tokens[i++]).toString();
  };
  const valueType=eat('define');
  if(valueType)need('struct');else need('declare','class');
  const owner=tokens[i++];
  if(!/^[A-Z][A-Za-z0-9_]*$/.test(owner??'') ||
     /^(String|Int|Bool|ActorRef|Future|Option|Result|Map|Array)$/.test(owner))fail('E_IMPL_OWNER');
  let field;
  if(valueType){need('as','pub');field=name();need(':','int',';','end');}
  else need(';');
  const methods=new Map();
  do {
    need('impl');
    if(!eat(owner))fail('E_IMPL_OWNER');
    need('as');
    do {
      const visible=eat('pub');
      need('mtd');
      const method=name();
      if(methods.has(method))fail('E_IMPL_DUPLICATE');
      need('(',')',':','int','{','return');
      let constant=null;
      if(valueType && eat('self'))need('.',field);
      else constant=literal();
      need(';','}');
      methods.set(method,{visible,constant});
    } while(!eat('end'));
  } while(tokens[i]==='impl');
  need('pub','fnc','main','(',')',':','int','{','val');
  const local=name();
  need('=');
  let initial;
  if(valueType){need(owner,'{',field,':');initial=literal();need('}');}
  else need('new',owner,'(',')');
  need(';','return',local,'.');
  const selected=methods.get(name());
  if(!selected?.visible)fail('E_IMPL_INACCESSIBLE');
  need('(',')',';','}');
  if(i!==tokens.length)fail('E_IMPL_TRAILING');
  return ['pub','fnc','main','(',')',':','int','{','return',selected.constant??initial,';','}'];
}

export function transpile_to_worker(source, {onWarning}={}) {
  return compile_worker(source, false,onWarning);
}

// Build-time extraction only. The region starts after local initialization
// and ends before return. Both surrounding operations are outside its proof.
export function extract_rir1(source) {
  return compile_worker(source, 1);
}

export function extract_rir2(source) {
  return compile_worker(source, 2);
}

function compile_worker(source, extract, onWarning) {
  const positions=[];
  let {tokens,limit}=actorPolicy(checked_tokens(source,positions));
  if (extract && (!['pub','fnc'].includes(tokens[0]) ||
      tokens.some(t=>['impl','Result','match','parse'].includes(t))))
    throw new TranspileError(extract===2 ? 'E_RIR2_UNSUPPORTED' : 'E_RIR1_UNSUPPORTED');
  if(tokens.includes('impl') && ((tokens[0]==='declare' && tokens[1]==='class') ||
      (tokens[0]==='define' && tokens[1]==='struct')))tokens=lower_impl(tokens);
  if(tokens.includes('<<')||tokens.includes('>>'))throw new TranspileError('E_IO_UNSUPPORTED');
  if(tokens[0]==='define')refuse_actor_field(tokens);
  if(tokens[0]==='define'&&tokens.includes('handle_state')&&!declares_block_only(tokens))
    return compile_actor_state_counter(tokens,code=>{throw new TranspileError(code);},false,limit);
  if(tokens[0]==='define'&&tokens[1]==='enum')return transpile_nominal_enum_actor_tokens(tokens);
  if(tokens[0]==='define')return transpile_actor_tokens(tokens,false,limit);
  if(tokens.includes('Result')||tokens.includes('match')||tokens.includes('parse')) {
    try { return transpile_result_int_parse_tokens(tokens); }
    catch (error) {
      // Preserve the backend's stable diagnostic class and code contract.
      if(typeof error?.code==='string') throw new TranspileError(error.code);
      throw error;
    }
  }
  let i=0;
  const peek=()=>tokens[i];
  const expect=token=>{if(tokens[i++]!==token)throw new TranspileError('E_UNSUPPORTED_SYNTAX');};
  const helpers=new Map();
  let parsing_helper=false;
  // The restricted worker subset has only typed primitive lexical slots.
  // The emitted identifiers are compiler-generated; user spellings never enter JS.
  let inline_count=0, next_slot=0;
  const scopes=[new Map()];
  const result_type=node=>node.type;
  const lookup=name=>{
    for(let j=scopes.length-1;j>=0;j--)if(scopes[j].has(name))return scopes[j].get(name);
    throw new TranspileError('E_UNBOUND');
  };
  const reserved=new Set(['let','val','set','mut','const','as','int','bool','void','true','false','return','sync','task','do','if','then','else','fi','await','defer','new','match','spawn','end','fnc','pub','trap','throw','raise','panic','AND','OR','XOR','eq','!eq']);
  const identifier=()=>{
    const n=tokens[i++];
    if(!/^[A-Za-z_][A-Za-z_0-9]*$/.test(n??'')||reserved.has(n))
      throw new TranspileError('E_UNSUPPORTED_SYNTAX');
    return n;
  };
  const fail_type=()=>{throw new TranspileError('E_TASK_RETURN_TYPE');};
  const typed=(node,type)=>{if(result_type(node)!==type)fail_type();return node;};
  const precedence={'||':0,'OR':0,'&&':2,'AND':2,'XOR':1,'|':3,'^^':4,'&':5,'==':6,'!=':6,'eq':6,'<<<':7,'>>>':7,'ashr':7,'+':8,'-':8,'*':9};
  const parse_expression=(min_prec=0,depth=0,discard_inline=false)=>{
    if(depth>=MAX_DEPTH)throw new TranspileError('E_NESTING_LIMIT');
    let left;
    if(peek()==='('){i++;left=parse_expression(0,depth+1);expect(')');}
    else if(peek()==='sync'){
      i++;expect('task');
      if(++inline_count>64)throw new TranspileError('E_TASK_LIMIT');
      let declared=null;
      if(peek()==='<'){
        i++;declared=tokens[i++];
        if(discard_inline&&declared!=='void')fail_type();
        if(!['int','bool','void'].includes(declared))throw new TranspileError('E_TASK_UNSUPPORTED');
        expect('>');
      }
      expect('{');
      scopes.push(new Map());
      let steps,body=null;
      try {
        steps=parse_steps(depth+1);
        if(peek()==='return'||peek()==='^'){
          i++;
          if(peek()===';')i++;
          else{
            body=parse_expression(0,depth+1);
            if(discard_inline||body.type==='void')fail_type();
            expect(';');
          }
        }
        expect('}');
      } finally {scopes.pop();}
      const actual=body===null?'void':body.type;
      if(declared!==null&&declared!==actual)fail_type();
      left={kind:'inline_task',payload_type:actual,type:actual,steps,body};
    }
    else if(peek()==='if'){
      i++;const condition=typed(parse_expression(0,depth+1),'bool');expect('then');
      const yes=parse_expression(0,depth+1);expect('else');const no=parse_expression(0,depth+1);expect('fi');
      if(yes.type==='void'||yes.type!==no.type)fail_type();
      left={kind:'choose',condition,yes,no,type:yes.type};
    }
    else if(peek()==='-'){
      i++;
      if(/^\d+$/.test(peek()??'') && checked_decimal(peek(),INT_MAX+1n)===INT_MAX+1n) {left={value:INT_MIN,type:'int'};i++;}
      else {const arg=typed(parse_expression(10,depth+1),'int');left={op:'neg',arg,type:'int'};}
    }
    else if(/^\d+$/.test(peek()??'')){
      const value=checked_decimal(tokens[i++]);left={value,type:'int'};
    }else if(peek()==='true'||peek()==='false'){
      left={kind:'bool',value:tokens[i++]==='true',type:'bool'};
    }else if(peek()==='Xor'&&tokens[i+1]==='('){
      i++;expect('(');
      const lhs=typed(parse_expression(0,depth+1),'bool');expect(',');
      const rhs=typed(parse_expression(0,depth+1),'bool');expect(')');
      left={kind:'boolop',op:'XOR',left:lhs,right:rhs,type:'bool'};
    }else if(/^[A-Za-z_][A-Za-z_0-9]*$/.test(peek()??'')&&!reserved.has(peek())){
      if(tokens[i+1]==='('){
        const name=identifier();
        const fn=helpers.get(name);
        if(parsing_helper || !fn || scopes.some(scope=>scope.has(name)))
          throw new TranspileError('E_UNSUPPORTED_CALL');
        expect('(');
        const arg=typed(parse_expression(0,depth+1),'int');
        expect(')');
        left={kind:'call',id:fn.id,arg,type:'int'};
      }else{
        const slot=lookup(tokens[i++]);left={kind:'local',slot:slot.id,type:slot.type};
        if(peek()==='.' && ['wrapping_add','wrapping_sub'].includes(tokens[i+1])){
          i++;
          const op=tokens[i++];
          typed(left,'int');
          expect('(');
          const right=typed(parse_expression(0,depth+1),'int');
          expect(')');
          left={op,left,right,type:'int'};
        }
      }
    }else throw new TranspileError('E_UNSUPPORTED_EXPRESSION');
    while(Object.hasOwn(precedence,peek()) && precedence[peek()]>=min_prec){
      const prec=precedence[peek()];
      const op=tokens[i++];
      const right=parse_expression(prec+1,depth+1);
      if(['&&','||','AND','OR','XOR'].includes(op)){
        typed(left,'bool');typed(right,'bool');
        left={kind:'boolop',op,left,right,type:'bool'};
      }else if(['==','!=','eq'].includes(op)){
        if(left.type==='void'||left.type!==right.type)fail_type();
        left={kind:'compare',op,left,right,type:'bool'};
      }else{
        // Canonical punctuation XOR is integer-only; named Xor is Boolean.
        typed(left,'int');typed(right,'int');left={op,left,right,type:'int'};
      }
    }
    if(min_prec===0&&peek()==='?'){
      i++;const condition=typed(left,'bool');const yes=parse_expression(0,depth+1);
      expect(':');const no=parse_expression(0,depth+1);
      if(yes.type==='void'||yes.type!==no.type)fail_type();
      left={kind:'choose',condition,yes,no,type:yes.type};
    }
    return left;
  };
  function parse_steps(depth){
    if(depth>=MAX_DEPTH)throw new TranspileError('E_NESTING_LIMIT');
    const out=[];
    while(true){
      const scalar=t=>t==='int'||t==='bool';
      if(['let','val','const','@'].includes(peek()) || scalar(peek())){
        const kind=tokens[i++];
        const mutable=kind==='let';
        let declared=scalar(kind)?kind:null;
        if(declared && peek()==='@') i++;
        if(!scalar(kind) && peek()==='mut'){
          if(kind==='val' && onWarning){
            const lines=source.slice(0,positions[i]).split(/\r\n|[\r\n\u0085\u2028\u2029]/);
            onWarning({severity:'warning',code:'redundant_mut',message:"'val' already implies mutable contents",
              line:lines.length,column:lines.at(-1).length+1});
          }
          i++;
        }
        if(!declared && scalar(peek())) declared=tokens[i++];
        const name=identifier();
        if(!declared && (peek()===':'||peek()==='as')){
          i++;
          if(!scalar(peek())) fail_type();
          declared=tokens[i++];
        }
        const previous=scopes.at(-1).get(name);
        if(previous && !(mutable && previous.mutable))throw new TranspileError('E_DUPLICATE_LOCAL');
        // Resolve a shadowing initializer before publishing its new physical slot.
        expect(mutable&&peek()==='<-'?'<-':'=');const init=parse_expression(0,depth+1);expect(';');
        if(init.type==='void'||(declared!==null&&declared!==init.type))fail_type();
        const slot={id:next_slot++,type:init.type,mutable};
        scopes.at(-1).set(name,slot);out.push({kind:'bind',slot:slot.id,mutable,init});
      }else if(peek()==='set'||tokens[i+1]==='='||tokens[i+1]==='^^='){
        const explicit=peek()==='set';
        if(explicit)i++;
        const slot=lookup(identifier());
        if(!slot.mutable)throw new TranspileError('E_IMMUTABLE_ASSIGNMENT');
        if(peek()==='=')throw new TranspileError('E_EXPLICIT_SET_REQUIRED');
        const compound=peek()==='^^=';
        if(compound&&slot.type!=='int')fail_type();
        expect(compound?'^^=':'<-');
        const rhs=typed(parse_expression(0,depth+1),slot.type);expect(';');
        if(!compound&&rhs.kind==='local'&&rhs.slot===slot.id)
          throw new TranspileError('E_SELF_MOVE');
        const value=compound?{op:'^^',left:{kind:'local',slot:slot.id,type:'int'},right:rhs,type:'int'}:rhs;
        out.push({kind:'set',slot:slot.id,value});
      }else if(peek()==='do'){
        i++;if(peek()!=='sync')throw new TranspileError('E_TASK_UNSUPPORTED');
        const item=parse_expression(0,depth+1,true);
        if(item.kind!=='inline_task')throw new TranspileError('E_TASK_UNSUPPORTED');
        typed(item,'void');out.push({kind:'expr',value:item});
        if(peek()===';')i++;
        else if(!['return','^','do','}'].includes(peek())){
          if(peek()==='sync'&&tokens[i+1]==='task')throw new TranspileError('E_SYNTAX');
          throw new TranspileError('E_UNSUPPORTED_SYNTAX');
        }
      }else break;
    }
    if(peek()==='sync'&&tokens[i+1]==='task')throw new TranspileError('E_SYNTAX');
    return out;
  }
  // Only private, non-recursive leaf functions precede main. Keep their
  // lexical slots separate and never admit calls into extracted regions.
  while(!extract && peek()==='fnc' && tokens[i+1]!=='main'){
    i++;
    const name=identifier();
    if(name==='Xor'||helpers.has(name))throw new TranspileError('E_UNSUPPORTED_CALL');
    expect('(');expect('int');
    const param=identifier();
    expect(')');expect(':');expect('int');expect('{');
    const slot=next_slot++;
    scopes.push(new Map([[param,{id:slot,type:'int',mutable:false}]]));
    parsing_helper=true;
    const steps=parse_steps(0);
    if(peek()==='^')i++;else expect('return');
    const body=typed(parse_expression(),'int');
    expect(';');expect('}');
    helpers.set(name,{id:helpers.size,slot,steps,body});
    parsing_helper=false;
    scopes.pop();
  }
  if (peek()==='pub') i++;
  expect('fnc'); expect('main'); expect('('); expect(')'); expect(':'); expect('int'); expect('{');
  const preludes=parse_steps(0);
  if(peek()==='^')i++;else expect('return');
  const ast=typed(parse_expression(),'int');
  expect(';');expect('}');
  if(i!==tokens.length)throw new TranspileError('E_TRAILING_SOURCE');
  if (extract) {
    const reject=()=>{throw new TranspileError(extract===2 ? 'E_RIR2_UNSUPPORTED' : 'E_RIR1_UNSUPPORTED');};
    if ((extract===1 ? next_slot!==4 : next_slot<2 || next_slot>16) ||
        preludes.length<=next_slot || preludes.length>next_slot+256 ||
        ast.kind!=='local' || ast.type!=='int') reject();
    const initial=preludes.slice(0,next_slot).map((step,i)=>{
      if (step.kind!=='bind' || step.slot!==i || step.init.type!=='int') reject();
      // The parser folds INT_MIN but keeps other negative literals as neg.
      // Check signed range before bit projection, including -(INT_MIN).
      const neg=step.init.op==='neg';
      const literal=neg ? step.init.arg : step.init;
      if (!Object.hasOwn(literal,'value') || typeof literal.value!=='bigint') reject();
      const signed=neg ? -literal.value : literal.value;
      if (signed<INT_MIN || signed>INT_MAX) reject();
      return BigInt.asUintN(64,signed);
    });
    const updates=preludes.slice(next_slot).map(({kind,slot,value})=>{
      const op=value?.op==='^^' ? 'x'
        : extract===2 && value?.op==='wrapping_add' ? 'a'
        : extract===2 && value?.op==='wrapping_sub' ? 's' : null;
      if (kind!=='set' || !op || value.type!=='int' ||
          value.left.kind!=='local' || value.left.slot!==slot ||
          value.right.kind!=='local' || value.right.slot===slot) reject();
      return {op,dst:slot,src:value.right.slot};
    });
    if (extract===2) {
      // Only initialized, private scalar lexical slots enter this region.
      // Signed XOR commutes with projection to 64 bits. No checked arithmetic
      // may be reinterpreted as modular arithmetic here.
      const slots=initial.map((value,id)=>({
        name:'v'+id,id,type:'mod64',ownership:'owned',mutable:preludes[id].mutable,value
      }));
      const steps=updates.map(({op,dst,src})=>({op,dst:'v'+dst,src:'v'+src}));
      return {...lowerOwnedRegion(slots,steps),resultSlot:ast.slot};
    }
    const rows=updates.map(({dst,src})=>'x'+dst+src+'\n');
    return {rir:'RIR1\n'+rows.join(''),initial,resultSlot:ast.slot};
  }
  let uses_shift=false;
  const emit=node=>{
    if(node.kind==='call')return '_f'+node.id+'('+emit(node.arg)+')';
    if(node.kind==='inline_task')
      return '(()=>{'+node.steps.map(emit_step).join('')+
        (node.body===null?'':'return '+emit(node.body)+';')+'})()';
    if(node.kind==='local')return '_v'+node.slot;
    if(node.kind==='bool')return node.value?'true':'false';
    if(node.kind==='choose')return '(('+emit(node.condition)+')?('+emit(node.yes)+'):('+emit(node.no)+'))';
    if(node.kind==='compare')return '(('+emit(node.left)+')'+(node.op==='!='?'!==':'===')+'('+emit(node.right)+'))';
    if(node.kind==='boolop'){
      const op=['&&','AND'].includes(node.op)?'&&':['||','OR'].includes(node.op)?'||':'!==';
      return '(('+emit(node.left)+')'+op+'('+emit(node.right)+'))';
    }
    if(Object.hasOwn(node,'value'))return `${node.value}n`;
    if(node.op==='neg')return `checked(-(${emit(node.arg)}))`;
    const op=node.op;
    const left=emit(node.left),right=emit(node.right);
    if(op==='wrapping_add'||op==='wrapping_sub')
      return 'BigInt.asIntN(64, ('+left+') '+(op==='wrapping_add'?'+':'-')+' ('+right+'))';
    if(op==='<<<'||op==='>>>'||op==='ashr'){
      uses_shift=true;
      const static_count=Object.hasOwn(node.right,'value')?node.right.value:
        node.right.op==='neg'&&Object.hasOwn(node.right.arg,'value')?-node.right.arg.value:null;
      if(static_count!==null&&(static_count<0n||static_count>63n))
        throw new TranspileError('E_SHIFT_DISTANCE');
      return op==='<<<'
        ? 'BigInt.asIntN(64, ('+left+') << checked_shift('+right+'))'
        : op==='ashr'
          ? 'BigInt.asIntN(64, ('+left+') >> checked_shift('+right+'))'
          : 'BigInt.asIntN(64, BigInt.asUintN(64, ('+left+')) >> checked_shift('+right+'))';
    }
    return 'checked(('+left+') '+(op==='^^'?'^':op)+' ('+right+'))';
  };
  const emit_step=node=>{
    if(node.kind==='bind')return (node.mutable?'let ':'const ')+'_v'+node.slot+'='+emit(node.init)+';';
    if(node.kind==='set')return '_v'+node.slot+'='+emit(node.value)+';';
    return emit(node.value)+';';
  };
  const helper_code=[...helpers.values()].map(fn=>
    'function _f'+fn.id+'(_v'+fn.slot+'){'+fn.steps.map(emit_step).join('')+
    'return '+emit(fn.body)+';}\n').join('');
  const prelude_code=preludes.map(node=>'  '+emit_step(node)+'\n').join('');
  const result_code=emit(ast);
  const code=`// Generated by AttoLang JS subset backend; no eval or source passthrough.\n`+
    `const MAX=9223372036854775807n,MIN=-9223372036854775808n;\n`+
    `function checked(n){if(n<MIN||n>MAX)throw new Error('E_GUEST_PANIC_1');return n;}\n`+
    (uses_shift?`function checked_shift(n){if(n<0n||n>63n)throw new Error('E_GUEST_SHIFT_DISTANCE');return n;}\n`:'')+
    helper_code+
    `export async function create_tenant({tenant,generation}={}){\n`+
    " if(typeof tenant!==\"string\"||tenant.length===0||tenant.length>128||tenant.trim()!==tenant)throw new Error(\"E_TENANT_ID\");if(!Number.isSafeInteger(generation)||generation<1||generation>2147483647)throw new Error(\"E_TENANT_GENERATION\");\n"+
    ` let executed=false;return {async on_message(){\n`+
    `  if(executed)throw new Error('E_MAIN_ALREADY_CALLED');executed=true;\n`+
    prelude_code+
    `  return {value:String(${result_code}),stdout:'',actors:0};\n`+
    ` }};\n}\n`;
  return {backend:'js',trusted:true,guest_abi:'atto.js.browser.subset.v1',module_source:code};
}


// Fail-closed, executable slice of Atto actor receivers.
// The admitted shape matches the Rust browser remote-actor-receiver fixture:
// a single actor with one signed-i64 state field, additive ActorMail<int>
// receive, println, and main spawning exactly one actor. No JS source eval,
// arbitrary guest expressions, or implicit widening of the language grammar.
// A receive that declares its state effects (`using state.read, state.write`) is
// compiled by compile_actor_state_counter instead.
function refuse_actor_field(tokens) {
  const actor=tokens.indexOf('actor');
  if(actor>0&&actor<3&&['let','val','var'].includes(tokens[tokens.indexOf('as',actor)+1]))
    throw new TranspileError('E_ACTOR_FIELD');
}
function declares_block_only(tokens) {
  const at=tokens.indexOf('as')+1;
  return ['state','init','config'].includes(tokens[at])&&tokens[at+1]==='{'&&!tokens.includes('using');
}
function transpile_actor_tokens(tokens, linear = false, limit) {
  let i=0;
  const peek=()=>tokens[i];
  const expect=token=>{
    if(tokens[i++]!==token)throw new TranspileError('E_UNSUPPORTED_ACTOR_SYNTAX');
  };
  const identifier=()=>{
    const token=tokens[i++];
    if(token==='sync'||!/^[A-Za-z_][A-Za-z_0-9]*$/.test(token??''))
      throw new TranspileError('E_UNSUPPORTED_ACTOR_SYNTAX');
    return token;
  };
  const literal=()=>{
    const negative=peek()==='-';
    if(negative)i++;
    const token=tokens[i++];
    if(!/^[0-9]+$/.test(token??''))
      throw new TranspileError('E_UNSUPPORTED_ACTOR_LITERAL');
    const magnitude=checked_decimal(token, negative?INT_MAX+1n:INT_MAX);
    return negative ? -magnitude : magnitude;
  };
  // Every actor, serial ones included, reaches its state through handle_state.
  const sealed=field=>{
    if(tokens.some((t,j)=>t===field&&tokens[j-1]==='.'&&tokens[j-2]==='self'))
      throw new TranspileError('E_SEALED');
  };
  const guard=(mode,...taken)=>{
    if(peek()==='self'){expect('self');expect('.');}
    for(const t of ['handle_state','(','critical','-',mode,'|'])expect(t);
    const name=identifier();
    if([...taken,'self','handle_state','critical','read','write','value'].includes(name))
      throw new TranspileError('E_UNSUPPORTED_ACTOR_SYNTAX');
    expect('|');expect('->');
    return name;
  };
  const printState=(field,mail)=>{
    expect('stdio');expect('.');expect('println');expect('(');
    const state=guard('read',field,mail);
    expect(state);expect('.');expect(field);expect(')');expect(')');expect(';');
  };
  expect('define');
  if(peek()==='serial')i++; // one turn at a time is already this profile's rule
  expect('actor');
  const actor=identifier();
  // Stage 1 typed ingress: the only executable actor subset has exactly one
  // ActorMail<int> handler and a checked signed-i64 worker wire. An explicit
  // receives header must describe that EXISTING handler, never widen it.
  let received=null;
  if(peek()==='receives'){
    i++;
    received=identifier();
    if(received==='never')throw new TranspileError('E_ACTOR_RECEIVES_NEVER_UNSUPPORTED');
    if(received!=='int'&&received!=='bool')throw new TranspileError('E_ACTOR_RECEIVES');
  }
  // In this exact admitted program shape the actor handler only updates its
  // scalar state and prints. There are NO application send operations, helper
  // calls, dynamic actor references or user callbacks in the accepted grammar.
  // Its statically computed outbound effect is therefore the empty set; it
  // respects any supported declared upper bound. This does NOT generalize to
  // future actor-to-actor sends without a genuine typed call-graph checker.
  if(peek()==='sends'){
    i++;
    const payload=identifier();
    if(payload==='void')throw new TranspileError('E_ACTOR_SEND_CONTRACT');
    if(!['int','bool','never'].includes(payload))
      throw new TranspileError('E_ACTOR_SENDS_EFFECT_UNSUPPORTED');
  }
  if(peek()==='sends'||peek()==='receives')
    throw new TranspileError('E_ACTOR_CONTRACT');
  if(peek()==='emits')throw new TranspileError('E_ACTOR_EMITS_EFFECT_UNSUPPORTED');
  expect('as');
  const schema=new Map(), config=new Map();
  while(peek()==='init'||peek()==='config'){
    const section=tokens[i++], fields=section==='init'?schema:config;
    if(fields.size)throw new TranspileError('E_INIT_DUPLICATE');
    expect('{');
    while(peek()!=='}'){
      if(peek()!=='int')throw new TranspileError('E_INIT_TYPE');
      i++;
      const key=identifier();
      if(fields.has(key))throw new TranspileError('E_INIT_DUPLICATE');
      if(schema.size+config.size===256)throw new TranspileError('E_INIT_LIMIT');
      fields.set(key,fields.size);
      expect(';');
    }
    expect('}');
    if(!fields.size)throw new TranspileError('E_INIT_SCHEMA');
  }
  const typed=schema.size+config.size>0;
  function configRead(){
    expect('self');expect('.');expect('config');expect('.');
    const slot=config.get(identifier());
    if(slot===undefined)throw new TranspileError('E_CONFIG_UNKNOWN');
    return 'settings['+slot+']';
  }
  if(typed&&['let','val','var'].includes(peek()))throw new TranspileError('E_ACTOR_FIELD');
  // Independent trusted-JS boolean mailbox profile. This is generated JS
  // guest execution, NOT a compiled Wasm inbox or cross-tenant capability.
  // Source grammar is deliberately exact: no host callbacks, dynamic sends,
  // generic erasure, mutable aliases or arbitrary JavaScript expressions.
  expect('state');expect('{');
  if(peek()==='let' && tokens[i+1]==='bool'){
    if(typed)throw new TranspileError('E_INIT_TYPE');
    if(received!==null&&received!=='bool')
      throw new TranspileError('E_ACTOR_RECEIVES');
    expect('let');expect('bool');
    const field=identifier();
    expect('=');
    const initial=peek();
    if(initial!=='false'&&initial!=='true')
      throw new TranspileError('E_UNSUPPORTED_ACTOR_LITERAL');
    i++;expect(';');expect('}');
    if(peek()==='susp')i++; // syntactic only, no await/resume body admitted
    expect('receive');expect('(');
    expect('ActorMail');expect('<');
    const handlerPayload=identifier();
    expect('>');
    if(handlerPayload!=='bool')throw new TranspileError('E_ACTOR_RECEIVES');
    const mail=identifier();
    expect(')');expect(':');expect('void');expect('{');
    sealed(field);
    const state=guard('write',field,mail);
    expect('{');expect(state);expect('.');expect(field);expect('=');
    expect(mail);expect('.');expect('value');expect(';');
    expect('}');expect(')');expect(';');
    printState(field,mail);
    if(peek()==='^')i++;else expect('return');expect(';');expect('}');expect('end');
    if(peek()==='pub')i++;
    if(peek()==='susp')i++;
    expect('fnc');expect('main');expect('(');expect(')');expect(':');
    expect('int');expect('{');expect('val');
    identifier();
    expect('=');expect('spawn');expect(actor);expect('(');expect(')');
    expect(';');if(peek()==='^')i++;else expect('return');
    const main_value=literal();
    expect(';');expect('}');
    if(i!==tokens.length)throw new TranspileError('E_TRAILING_SOURCE');
    const code=[
      '// Generated by AttoLang strict boolean DATA mailbox subset; trusted JS only.',
      'export async function create_tenant({tenant,generation}={}){',
    " if(typeof tenant!==\"string\"||tenant.length===0||tenant.length>128||tenant.trim()!==tenant)throw new Error(\"E_TENANT_ID\");if(!Number.isSafeInteger(generation)||generation<1||generation>2147483647)throw new Error(\"E_TENANT_GENERATION\");",
      ' let initialized=false;',
      ...frameGuard(actor,limit),
      linear ? memorySlot(initial,true) : ' let state='+initial+';',
      ' return {',
      '  async on_message(){',
      "   if(initialized)throw new Error('E_MAIN_ALREADY_CALLED');",
      '   initialized=true;',
      "   return {value:'"+main_value+"',stdout:'',actors:1};",
      '  },',
      '  async on_route({actor_id,wire_type,buffer}){',
      "   if(!initialized)throw new Error('E_GUEST_NOT_READY');",
      "   if(actor_id!==1)throw new Error('E_ACTOR_REF');",
      "   if(wire_type!=='bool'||!(buffer instanceof ArrayBuffer)||buffer.byteLength!==1)",
      "    throw new Error('E_ROUTE_WIRE');",
      '   const raw=new DataView(buffer).getUint8(0);',
      "   if(raw!==0&&raw!==1)throw new Error('E_ROUTE_WIRE');",
      ...(limit === undefined ? [] : ['   chargeFrame();']),
      linear ? '   slot.value=raw===1; const state=slot.value;' : '   state=raw===1;',
      "   return {value:'delivered',stdout:String(state)+'\\n',actors:1};",
      '  }',
      ' };',
      '}',
      ''
    ].join('\n');
    return {backend:'js',trusted:true,guest_abi:'atto.js.browser.actor-subset.v1',module_source:code};
  }
  if(received==='bool')throw new TranspileError('E_ACTOR_RECEIVES');
  // Only generated indices, checked i64 literals and fixed operators reach ESM.
  function expression(operand){
    let value=operand(), count=1;
    while(peek()==='+'||peek()==='-'){
      if(++count>64)throw new TranspileError('E_INIT_LIMIT');
      const op=tokens[i++];
      value='checked('+value+op+'('+operand()+'))';
    }
    return value;
  }
  expect('let');expect('int');
  const field=identifier();
  let initial=0n,start;
  if(schema.size){
    expect(';');expect('}');expect('on_start');expect('(');expect(')');expect(':');expect('void');expect('{');
    if(!['val','const'].includes(peek()))throw new TranspileError('E_INIT_TAKE');
    i++;
    const binding=identifier();
    if(binding==='self')throw new TranspileError('E_INIT_TAKE');
    expect('=');expect('self');expect('.');expect('take_init');expect('(');expect(')');expect(';');
    sealed(field);
    const initState=guard('write',field,binding);
    expect('{');expect(initState);expect('.');expect(field);expect('=');
    start=expression(()=>{
      if(peek()==='self')return configRead();
      expect(binding);expect('.');
      const slot=schema.get(identifier());
      if(slot===undefined)throw new TranspileError('E_INIT_UNKNOWN');
      return 'inputs['+slot+']';
    });
    expect(';');expect('}');expect(')');expect(';');expect('return');expect(';');expect('}');
  }else{
    expect('=');initial=literal();start=initial+'n';expect(';');expect('}');
  }
  if(peek()==='susp')i++; // inert marker in the fixed no-await actor subset
  expect('receive');expect('(');
  expect('ActorMail');expect('<');
  const handlerPayload=identifier();
  expect('>');
  if(handlerPayload!=='int')throw new TranspileError('E_ACTOR_RECEIVES');
  const mail=identifier();
  expect(')');expect(':');expect('void');expect('{');
  // Closed bounded counter variant: parse every token and bind each
  // field/mail occurrence. No arbitrary statement or expression lowering.
  sealed(field);
  const state=guard('write',field,mail);
  expect('{');
  let increment;
  const bounded=peek()==='if';
  if(bounded){
    if(typed||initial!==0n)throw new TranspileError('E_UNSUPPORTED_ACTOR_LITERAL');
    const fieldRef=()=>{expect(state);expect('.');expect(field);};
    const mailRef=()=>{expect(mail);expect('.');expect('value');};
    expect('if');mailRef();expect('eq');expect('0');expect('then');
    expect('if');fieldRef();expect('<');expect('100');expect('then');
    fieldRef();expect('=');fieldRef();expect('+');expect('1');expect(';');
    expect('fi');expect('fi');
    expect('if');mailRef();expect('eq');expect('1');expect('then');
    fieldRef();expect('=');expect('0');expect(';');expect('fi');
  }else{
    expect(state);expect('.');expect(field);expect('=');
    expect(state);expect('.');expect(field);expect('+');
    expect(mail);expect('.');expect('value');
    if(peek()==='+'){i++;increment=configRead();}
    expect(';');
  }
  expect('}');expect(')');expect(';');
  printState(field,mail);
  if(peek()==='^')i++;else expect('return');expect(';');expect('}');expect('end');
  if(peek()==='pub')i++;
  if(peek()==='susp')i++; // still no general async/continuation lowering
  expect('fnc');expect('main');expect('(');expect(')');expect(':');
  expect('int');expect('{');
  const locals=new Map(), startup=[];
  const operand=()=>{
    if(locals.has(peek()))return locals.get(tokens[i++]);
    if(peek()!=='-'&&!/^[0-9]+$/.test(peek()))throw new TranspileError('E_INIT_TYPE');
    return literal()+'n';
  };
  const updateLocal=()=>{
    expect('set');const name=identifier();
    if(!locals.has(name))throw new TranspileError('E_INIT_TYPE');
    expect('<-');startup.push(locals.get(name)+'='+expression(operand)+';');expect(';');
  };
  const refs=new Set();
  do {
    while(typed&&(peek()==='let'||peek()==='set')){
      if(peek()==='set'){updateLocal();continue;}
      i++;expect('int');const name=identifier();
      if(locals.has(name)||refs.has(name)||['true','false','self'].includes(name))throw new TranspileError('E_DUPLICATE');
      const local='local'+locals.size;
      expect('=');startup.push('let '+local+'='+expression(operand)+';');expect(';');
      locals.set(name,local);
    }
    if(typed&&peek()==='const'){i++;if(peek()==='ActorRef')i++;}
    else expect('val');
    const ref=identifier();
    if(locals.has(ref)||refs.has(ref))throw new TranspileError('E_DUPLICATE');
    if(refs.size>=16)throw new TranspileError('E_INIT_LIMIT');
    refs.add(ref);
    expect('=');expect('spawn');expect(actor);expect('(');expect(')');
    if(typed){
      if(peek()!=='with')throw new TranspileError('E_INIT_MISSING');
      i++;expect('{');
      const sections=new Set();
      startup.push('{const inputs=[],settings=[];');
      while(peek()!=='}'){
        const section=tokens[i++];
        if(section!=='init'&&section!=='config')throw new TranspileError('E_SPAWN_OPTION');
        if(sections.has(section))throw new TranspileError('E_SPAWN_OPTION_DUPLICATE');
        sections.add(section);
        const fields=section==='init'?schema:config;
        const target=section==='init'?'inputs':'settings';
        if(!fields.size)throw new TranspileError('E_INIT_UNKNOWN');
        const seen=new Set();
        expect('{');
        while(peek()!=='}'){
          const key=identifier();
          if(!fields.has(key))throw new TranspileError('E_INIT_UNKNOWN');
          if(seen.has(key))throw new TranspileError('E_SPAWN_OPTION_DUPLICATE');
          seen.add(key);expect('=');
          startup.push(target+'['+fields.get(key)+']='+expression(operand)+';');
          expect(';');
        }
        expect('}');
        if(seen.size!==fields.size)throw new TranspileError('E_INIT_MISSING');
      }
      expect('}');
      if((schema.size&&!sections.has('init'))||(config.size&&!sections.has('config')))
        throw new TranspileError('E_INIT_MISSING');
      startup.push('children.push(spawn(inputs,Object.freeze(settings)));}');
    }
    expect(';');
    while(typed&&peek()==='set')updateLocal();
  } while(typed&&(peek()==='val'||peek()==='const'||peek()==='let'));
  if(peek()==='^')i++;else expect('return');
  const main_value=literal();
  expect(';');expect('}');
  if(i!==tokens.length)throw new TranspileError('E_TRAILING_SOURCE');
  const code=[
    '// Generated by AttoLang checked-i64 actor subset; trusted JS only.',
    'const MAX=9223372036854775807n,MIN=-9223372036854775808n;',
    "function checked(n){if(n<MIN||n>MAX)throw new Error('E_GUEST_PANIC_1');return n;}",
    typed ? 'export async function create_tenant({tenant,generation,restartLimit=0}={}){' :
      'export async function create_tenant({tenant,generation}={}){',
    " if(typeof tenant!==\"string\"||tenant.length===0||tenant.length>128||tenant.trim()!==tenant)throw new Error(\"E_TENANT_ID\");if(!Number.isSafeInteger(generation)||generation<1||generation>2147483647)throw new Error(\"E_TENANT_GENERATION\");",
    ' let initialized=false;',
    ...(typed ? [' const children=[];let started=false;', ' function spawn(inputs,settings){'] : []),
    ' let terminated=false;',
    ...frameGuard(actor,limit),
    linear && typed
      ? ' function newSlot(value){'+memorySlot('value')+'return slot;} let slot;'
      : linear ? memorySlot(initial+'n') : ' let total='+initial+'n;',
    ...(typed ? [
      " if(!Number.isInteger(restartLimit)||restartLimit<0||restartLimit>128)throw Error('E_RESTART_LIMIT');",
      ' let snapshot=restartLimit?Object.freeze(inputs):null,restarts=0;',
      ' function install(inputs){'+(linear?'slot=newSlot('+start+')':'total='+start)+';}',
      ' install(inputs);inputs=null;',
      ' return {route};',
    ] : []),
    ...(typed ? [' async function route({actor_id,wire_type,buffer}){'] : [
    ' return {',
    '  async on_message(){',
    "   if(initialized)throw new Error('E_MAIN_ALREADY_CALLED');",
    ...startup,
    '   initialized=true;',
    "   return {value:'"+main_value+"',stdout:'',actors:1};",
    '  },',
    '  async on_route({actor_id,wire_type,buffer}){',
    "   if(!initialized)throw new Error('E_GUEST_NOT_READY');",
    ]),
    "   if(terminated)throw new Error('E_ACTOR_TERMINATED');",
    ...(typed ? [] : ["   if(actor_id!==1)throw new Error('E_ACTOR_REF');"]),
    "   if(wire_type!=='i64'||!(buffer instanceof ArrayBuffer)||buffer.byteLength!==8)",
    "    throw new Error('E_ROUTE_WIRE');",
    // This profile has one synchronous DATA step. Capture its entry value
    // before evaluating any checked operation, independently of startup inputs.
    ...(linear ? ['   const total=slot.value;'] : []),
    ...(typed ? ['   const committed=total;'] : []),
    '   try {',
    ...(limit === undefined ? [] : ['    chargeFrame();']),
    bounded ? '    const command=new DataView(buffer).getBigInt64(0,true); const next=command===1n?0n:command===0n&&total<100n?total+1n:total;' : '    const next='+(increment?'checked(':'')+'checked(total+new DataView(buffer).getBigInt64(0,true))'+(increment?'+'+increment+')':'')+';',
    linear ? '    slot.value=next;' : '    total=next;',
    "    return {value:'delivered',stdout:String("+ (linear ? 'slot.value' : 'total') +")+'\\n',actors:"+refs.size+"};",
    '   } catch(error) {',
    "    if(error?.message==='E_GUEST_PANIC_1') {",
    '     terminated=true;',
    ...(typed ? [
      '     if(snapshot && restarts<restartLimit){',
      '       restarts++;install(snapshot);',
      linear ? '       slot.value=committed;' : '       total=committed;',
      '       terminated=false;',
      '       if(restarts===restartLimit)snapshot=null;',
      '     }',
    ] : []),
    "     error.actor_failure={kind:'panic',actor_id,parent_id:0,actor_type:'"+actor+"',reason:'E_GUEST_PANIC_1'};",
    '    }',
    '    throw error;',
    '   }',
    '  }',
    ...(typed?[
      ' }',
      ' return {async on_message(){',
      "   if(started)throw Error('E_MAIN_ALREADY_CALLED');started=true;",
      '   try {', ...startup,
      "   } catch(e){children.length=0;throw e;}",
      '   initialized=true;',
      "   return {value:'"+main_value+"',stdout:'',actors:children.length};",
      ' },async on_route(mail){',
      "   if(!initialized)throw Error('E_GUEST_NOT_READY');",
      "   if(!Number.isInteger(mail.actor_id)||mail.actor_id<1||mail.actor_id>children.length)throw Error('E_ACTOR_REF');",
      '   return children[mail.actor_id-1].route(mail);',
      ' }',
    ]:[]),
    ' };',
    '}',
    ''
  ].join('\n');
  return {backend:'js',trusted:true,guest_abi:'atto.js.browser.actor-subset.v1',module_source:code};
}

// Opt-in broker-only profile, identical bounded transition domain to Rust
// --durable-counter-actor-v1. It never creates a volatile worker actor.
// Reserved source words must not become state-schema identities merely because
// this bounded profile erases identifiers before guest emission. Keep the
// Rust parser's unconditional keyword floor; do not reserve contextual names.
const DURABLE_COUNTER_RESERVED_NAMES = new Set([
  "abstract", "actor", "arr", "as", "async", "await", "begin", "block", "break",
  "catch", "cb", "class", "conforms", "const", "continue", "contract", "cpu", "def",
  "default", "defer", "define", "do", "done", "durable", "elif", "else", "elseif",
  "end", "eq", "extends", "false", "fi", "finally", "fnc", "for", "from",
  "generator", "gpu", "guard", "if", "impl", "implements", "import", "int", "interface",
  "is", "isoactor", "let", "loop", "match", "matches", "maybe", "module", "mut",
  "namespace", "nb", "neq", "new", "nlex", "null", "obj", "of", "over",
  "panic", "persistent", "pipe", "private", "pub", "pure", "quantum", "raise", "readch",
  "receive", "recover", "return", "routine", "rpipe", "rt", "select", "self", "shared",
  "spawn", "state", "static", "stop", "struct", "super", "susp", "suspends", "switch",
  "sync", "task", "then", "throw", "trait", "trap", "true", "try", "type",
  "typeof", "types", "unsafe", "untrusted", "using", "val", "void", "while", "writech",
  "yield",
]);
export function compile_durable_counter_actor_v1(source) {
  const positions=[];
  const tokens=checked_tokens(source,positions);
  let i=0;
  const fail=()=>{throw new TranspileError('E_DURABLE_COUNTER_ACTOR_ABI');};
  const expect=t=>{if(tokens[i++]!==t)fail();};
  const id=()=>{
    const t=tokens[i++];
    if(!/^[A-Za-z_][A-Za-z_0-9]*$/.test(t??'') ||
       DURABLE_COUNTER_RESERVED_NAMES.has(t))fail();
    return t;
  };
  expect('define');expect('durable');expect('actor');expect('Counter');expect('as');
  expect('state');expect('{');expect('let');expect('int');
  const field=id(),explicitSet=tokens[i]===':';
  expect(explicitSet?':':'=');expect('0');expect(';');expect('}');
  expect('receive');expect('(');expect('ActorMail');expect('<');expect('int');expect('>');
  const mail=id();expect(')');
  for(const t of explicitSet?[':','void','using','state','.','write','{']:['->','void','{'])expect(t);
  // Every actor, durable ones included, reaches its state through handle_state.
  if(tokens.some((t,j)=>t===field&&tokens[j-1]==='.'&&tokens[j-2]==='self'))
    throw new TranspileError('E_SEALED');
  // One guarded update: self.handle_state(critical-write |s| -> { s.f = s.f + mail.value; });
  if(tokens[i]==='self'){expect('self');expect('.');}
  for(const t of ['handle_state','(','critical','-','write','|'])expect(t);
  const guard=id();
  if([field,mail,'handle_state','critical','read','write','value'].includes(guard))fail();
  for(const t of ['|','->','{'])expect(t);
  if(explicitSet)expect('set');
  for(const t of [guard,'.',field])expect(t);
  if(explicitSet&&tokens[i]==='+'){
    // The worker lexer splits +=. Reject spaces and comments inside it.
    if(positions[i+1]!==positions[i]+1)fail();
    expect('+');expect('=');
  }else{
    expect(explicitSet?'<-':'=');
    for(const t of [guard,'.',field,'+'])expect(t);
  }
  for(const t of [mail,'.','value',';','}',')',';','}','end'])expect(t);
  if(i!==tokens.length)fail();
  const encoder=new TextEncoder(), actorBytes=encoder.encode('Counter'), fieldBytes=encoder.encode(field);
  const fnv=bytes=>{
    let h=0xcbf29ce484222325n;
    for(const b of bytes)h=BigInt.asUintN(64,(h^BigInt(b))*0x100000001b3n);
    return h;
  };
  const sized=bytes=>{
    const a=new Uint8Array(4+bytes.length);
    new DataView(a.buffer).setUint32(0,bytes.length,true);a.set(bytes,4);return a;
  };
  const schema=fnv([...encoder.encode('atto.actor.state.schema.v1'),0,...sized(actorBytes),...sized(fieldBytes),1]);
  const snapshot=new Uint8Array(36),view=new DataView(snapshot.buffer);
  snapshot.set(encoder.encode('ATTOST01'));snapshot[8]=1;
  view.setBigUint64(9,schema,true);view.setUint16(17,1,true);snapshot[19]=1;
  view.setBigUint64(28,fnv(snapshot.subarray(0,28)),true);
  const metadata=[1];
  const append=bytes=>{
    let n=bytes.length;
    do{const b=n&127;n>>>=7;metadata.push(n?b|128:b);}while(n);
    metadata.push(...bytes);
  };
  append(actorBytes);append(fieldBytes);metadata.push(1);append(snapshot);
  // Only fixed code and validated descriptor bytes are emitted. No source
  // splice, eval, dynamic imports or persistence permissions in the guest.
  const code=[
    'export function atto_durable_state_v1(){return Uint8Array.of('+metadata.join(',')+');}',
    'export function atto_durable_transition_v1(state,op,delta){',
    " if(typeof state!=='bigint'||typeof op!=='bigint'||typeof delta!=='bigint')throw new TypeError('E_DURABLE_COUNTER_ACTOR_ABI');",
    ' if(state<0n||state>1000000000n)return -1n;',
    ' if(op===2n)return delta===0n?state:-1n;',
    ' if(op!==1n||delta<=0n||delta>1000000000n||state>1000000000n-delta)return -1n;',
    ' return state+delta;',
    '}',
    ''
  ].join('\n');
  return {backend:'js',guest_abi:'atto.js.durable.counter.v1',module_source:code};
}

// Schema-only AOT checkpoint emitter; not ordinary worker admission.
export {compile_durable_scalar_codec_v1} from './durable-scalar-codec-v1.mjs';

/** Closed local enum inbox profile: one nullary and one i64 variant.
 * No network identity, arbitrary ADTs, guest send, or supervisor authority. */
function transpile_nominal_enum_actor_tokens(tokens) {
  let i=0;
  const fail=(code='E_ENUM_ACTOR_PROFILE')=>{throw new TranspileError(code);};
  const expect=t=>{if(tokens[i++]!==t)fail();};
  const id=()=>{
    const n=tokens[i++];
    if(!/^[A-Za-z_][A-Za-z_0-9]{0,63}$/.test(n??'') ||
       DURABLE_COUNTER_RESERVED_NAMES.has(n) ||
       ['enum','receives','sends','never','on','bool','string','ActorMail','ActorRef','Option','Result','Symbol','Any','main','stdio','String','Object','Error','Future','Task','Channel','Array'].includes(n))fail();
    return n;
  };
  const integer=()=>{
    const neg=tokens[i]==='-';if(neg)i++;
    const t=tokens[i++];if(!/^\d+$/.test(t??''))fail();
    const value=checked_decimal(t,neg?INT_MAX+1n:INT_MAX);
    return neg?-value:value;
  };
  const tag=()=>{const t=integer();if(t<0n||t>255n)fail();return Number(t);};
  expect('define');expect('enum');const family=id();expect('as');
  const empty=id();expect('=');const emptyTag=tag();
  const payload=id();expect(':');expect('int');expect('=');const payloadTag=tag();
  if(empty===payload||emptyTag===payloadTag)fail('E_ENUM_ACTOR_DUPLICATE');
  expect('end');expect('define');expect('actor');const actor=id();
  if(actor===family)fail();
  expect('receives');if(tokens[i++]!==family)fail('E_ACTOR_RECEIVES');
  expect('sends');expect('never');expect('as');
  expect('receive');expect('(');expect('ActorMail');expect('<');
  if(tokens[i++]!==family)fail('E_ACTOR_RECEIVES');
  expect('>');const mail=id();expect(')');expect(':');expect('void');expect('{');
  expect('match');expect(mail);expect('.');expect('value');expect('over');
  let emptyOut=null, payloadSeen=false;
  for(let arm=0;arm<2;arm++){
    expect('on');if(tokens[i++]!==family)fail('E_ACTOR_RECEIVES');expect('.');
    const variant=id();let binding=null;
    if(variant===payload){if(payloadSeen)fail('E_ENUM_ACTOR_DUPLICATE');expect('(');binding=id();if(binding===mail)fail();expect(')');}
    else if(variant===empty){if(emptyOut!==null)fail('E_ENUM_ACTOR_DUPLICATE');}
    else fail('E_ENUM_ACTOR_VARIANT');
    expect('->');expect('{');expect('stdio');expect('.');expect('println');expect('(');
    if(binding!==null){expect(binding);payloadSeen=true;}else{emptyOut=integer();}
    expect(')');expect(';');expect('}');
  }
  if(emptyOut===null||!payloadSeen)fail('E_ENUM_ACTOR_EXHAUSTIVE');
  expect('end');expect('return');expect(';');expect('}');expect('end');
  expect('pub');expect('fnc');expect('main');expect('(');expect(')');expect(':');expect('int');expect('{');
  expect('val');id();expect('=');expect('spawn');expect(actor);expect('(');expect(')');expect(';');
  expect('return');const main=integer();expect(';');expect('}');
  if(i!==tokens.length)fail('E_TRAILING_SOURCE');
  // Exact local declaration descriptor, not a globally authenticated schema.
  // Source strings enter emitted code only via JSON literal encoding.
  const wireType='atto.enum.local.v1:'+family+':'+empty+'='+emptyTag+':'+payload+':int='+payloadTag;
  const code=[
    '// Generated bounded source-local nominal enum receiver.',
    'export async function create_tenant({tenant,generation}={}){',
    " if(typeof tenant!=='string'||!tenant.length||tenant.length>128||tenant.trim()!==tenant)throw new Error('E_TENANT_ID');",
    " if(!Number.isSafeInteger(generation)||generation<1||generation>2147483647)throw new Error('E_TENANT_GENERATION');",
    ' let initialized=false;',
    ' return {async on_message(){',
    " if(initialized)throw new Error('E_MAIN_ALREADY_CALLED'); initialized=true;",
    ' return {value:'+JSON.stringify(String(main))+',stdout:"",actors:1};',
    ' }, async on_route({actor_id,wire_type,buffer}){',
    " if(!initialized)throw new Error('E_GUEST_NOT_READY');",
    " if(actor_id!==1)throw new Error('E_ACTOR_REF');",
    ' if(wire_type!=='+JSON.stringify(wireType)+"||!(buffer instanceof ArrayBuffer))throw new Error('E_ROUTE_WIRE');",
    " const view=new DataView(buffer); if(view.byteLength!==1&&view.byteLength!==9)throw new Error('E_ROUTE_WIRE');",
    ' const tag=view.getUint8(0); let output;',
    ' if(tag==='+emptyTag+'&&view.byteLength===1) output='+JSON.stringify(String(emptyOut))+';',
    ' else if(tag==='+payloadTag+'&&view.byteLength===9)output=String(view.getBigInt64(1,true));',
    " else throw new Error('E_ROUTE_WIRE');",
    " return {value:'delivered',stdout:output+'\\n',actors:1};",
    ' }};',
    '}',
    ''
  ].join('\n');
  return {backend:'js',trusted:true,guest_abi:'atto.js.browser.nominal-enum-local.v1',module_source:code,wire_type:wireType};
}

// Opt-in build-time actor profile. This never widens ordinary worker admission.
// Bind the actor envelope and all borrows before generating either direction.
export function compile_reversible_counter(source) {
  const tokens=checked_tokens(source);
  let cursor=0;
  function take(pattern) {
    const words=pattern.split(' ');
    if (!words.every((word,i)=>tokens[cursor+i]===word)) return false;
    cursor+=words.length;
    return true;
  }
  function requirePattern(pattern) {
    if (!take(pattern)) throw new TranspileError('E_REV_COUNTER_SYNTAX');
  }
  requirePattern('define serial actor Counter receives int as state { let int value = 1 ; }');
  requirePattern('receive ( ActorMail < int > mail ) : void using state . read , state . write {');
  requirePattern('self . handle_state ( critical - write | s | -> {');
  const steps=[];
  while(tokens[cursor]!=='}') {
    if(steps.length===64) throw new TranspileError('E_REV_COUNTER_LIMIT');
    const op=take('s . value = s . value . wrapping_add ( mail . value ) ;') ? 'a'
      :take('s . value = s . value . wrapping_sub ( mail . value ) ;') ? 's'
      :take('s . value ^^= mail . value ;') ? 'x' : null;
    if(!op) throw new TranspileError('E_REV_COUNTER_EFFECT');
    steps.push({op,dst:'value',src:'amount'});
  }
  if(!steps.length) throw new TranspileError('E_REV_COUNTER_EMPTY');
  requirePattern('} ) ; } end');
  if(cursor!==tokens.length) throw new TranspileError('E_TRAILING_SOURCE');
  const slots=['value','amount'].map((name,id)=>({
    name,id,type:'mod64',ownership:'owned',mutable:id===0,value:id===0?1n:0n
  }));
  const {rir,certificate,module}=lowerOwnedRegion(slots,steps);
  return {rir,certificate,module};
}
