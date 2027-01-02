// Generated subset of atto-common-source diagnostics.mjs
const E_BANG_KEYWORD_WHITESPACE = "E_BANG_KEYWORD_WHITESPACE";
const E_REMOVED_RT_FAIL = "E_REMOVED_RT_FAIL";
import {emitReactiveInt} from './reactive-int-v1.mjs';
import {architectureDeclarationsFromTokens} from "./architecture-declarations-v1.mjs";
import {schemaBodyFromTokens,canonicalBodyIR} from "./schema-body-v1.mjs";
import {schemaHeaderFromTokens} from "./schema-header-resolution-v1.mjs";
import {identifierCharAt,isIdentifierStart,isIdentifierPart,isIdentifier} from './portable-unicode-identifier-v1.mjs';
import {MAX_MODULE_COMPONENTS,reservedModuleWord} from './module-names.mjs';
import {missingBangKeywordSeparator} from './bang-keyword-separator.mjs';
import {createScalarIR, validateScalarIR, UnresolvedScalarName} from './scalar-ir.mjs';
import {rejectExecutionDomains} from './execution-domain-admission.mjs';
import {rejectUnsupportedHttpActors} from './http-actor-admission.mjs';
import {scanStringLiteral} from './string-literal-syntax.mjs';
import {hasPipeTemplateOpener,scanPipeTemplate} from './pipe-template-v1.mjs';
import {preflightCoreFutureOwnership} from './core-future-ownership.mjs';
import {ENTRY_METERING_PRELUDE} from './entry-metering-v1.mjs';
import {compileVoidLambdaDirect} from './void-lambda-v1.mjs';
import {compileIntConstLambdaDirect} from './int-const-lambda-v1.mjs';
/** Experimental fail-closed Oreslang scalar-to-ESM compiler. */
const MAX_BYTES = 262144;
const I64_MAX = (1n << 63n) - 1n;
export class CompileError extends Error {
  constructor(message, where, code) {
    super('error: ' + message + (where ? ' at ' + where.line + ':' + where.col : ''));
    this.name = 'CompileError';
    if (code !== undefined) { this.code = code; this.offset = where?.offset; }
  }
}
function validateSourceText(src) {
  if (typeof src !== 'string' || src.length > MAX_BYTES)
    throw new CompileError('invalid or oversized source');
  // UTF-8 bytes cannot be fewer than valid UTF-16 source code units.
  // Reject obviously oversize source before scanning/allocating its encoding.
  // TextEncoder silently replaces unpaired UTF-16 surrogates with U+FFFD.
  // Reject them (and NUL) everywhere, including comments, before encoding.
  for (let i=0; i<src.length; i++) {
    const code=src.charCodeAt(i);
    if (code===0) throw new CompileError('NUL in source');
    if (code===0x1b || code===0x7f)
      throw new CompileError('terminal control in source at UTF-16 offset '+i);
    // Trojan Source: bidi format controls can reorder displayed source,
    // including comments and literals that the lexer would otherwise skip.
    if (code===0x061c || code===0x200e || code===0x200f ||
        (code>=0x202a && code<=0x202e) ||
        (code>=0x2066 && code<=0x2069))
      throw new CompileError('bidirectional Unicode control in source');
    if (code>=0xd800 && code<=0xdbff) {
      const lo=src.charCodeAt(i+1);
      if (!(lo>=0xdc00 && lo<=0xdfff)) throw new CompileError('invalid UTF-16 in source');
      i++;
    } else if (code>=0xdc00 && code<=0xdfff) {
      throw new CompileError('invalid UTF-16 in source');
    }
  }
  if (new TextEncoder().encode(src).byteLength > MAX_BYTES)
    throw new CompileError('invalid or oversized source');
}
/** Bounded metadata-only header inspection; does not compile a schema program. */
export function inspectSchemaHeader(source) {
  if(typeof source!=="string"||!source.length||source.length>4096||!/^[A-Za-z0-9_, \t\r\n]+$/.test(source))
    throw new CompileError("E_SCHEMA_HEADER: unsupported header source");
  return schemaHeaderFromTokens(lex(source).tokens);
}
/** Proposed restricted native schema metadata export, not ordinary guest compilation. */
export function inspectSchemaBody(source, identity) {
  if(typeof source!=="string"||source.length>32768||!/^[A-Za-z0-9_,; \t\r\n]+$/.test(source))
    throw new CompileError("E_SCHEMA_BODY: unsupported body source");
  const tokens=lex(source).tokens;
  // This preview preserves wire names exactly; do not admit lexer-normalized aliases.
  for(const t of tokens)if(t.kind==="id"&&source.slice(t.offset,t.offset+t.value.length)!==t.value)
    throw new CompileError("E_SCHEMA_BODY: normalized identifier not representable");
  const ir=schemaBodyFromTokens(tokens,identity);
  return {ir,canonical:canonicalBodyIR(ir)};
}
/** Restricted architecture metadata preview, not executable deployment admission. */
export function inspectArchitectureDeclarations(source) {
  if(typeof source!=="string"||!source.length||source.length>32768||/[^\x20-\x7e\t\r\n]/.test(source)||/\r(?!\n)/.test(source))
    throw new CompileError("E_ARCH_METADATA: unsupported preview source");
  const tokens=lex(source).tokens;
  for(const t of tokens)if(t.kind==="id"&&source.slice(t.offset,t.offset+t.value.length)!==t.value)
    throw new CompileError("E_ARCH_METADATA: normalized identifier not representable");
  return architectureDeclarationsFromTokens(tokens);
}
function lex(src, allowLambdaPairs = false) {
  validateSourceText(src);
  const out = [];
  let i=0, line=1, col=1;
  let ownershipBang;
  const lineEnd=c=>c==='\n'||c==='\r'||c==='\u0085'||c==='\u2028'||c==='\u2029';
  function advance() {
    const ch=src[i];
    if(lineEnd(ch)){if(ch!=='\n'||src[i-1]!=='\r')line++;col=1;}
    else col++;
    i++;
  }
  function add(kind, value, loc) { if(out.length>=30000) throw new CompileError('token limit exceeded'); out.push({kind,value,...loc,endLine:line}); }
  while(i<src.length){
    if(/\s/.test(src[i])||src[i]==='\u0085') {advance();continue;}
    if(src.startsWith('//',i)){
      // Checked signed-i64 source cannot be silently compiled by the legacy
      // scalar-v1 profile: this emitter currently wraps instead of trapping.
      // Only an actual line-comment directive counts; block comments and
      // other prose must not turn on or mask a numeric profile.
      const loc={line,col};
      let eol=i+2;
      while(eol<src.length&&!lineEnd(src[eol]))eol++;
      const tail=src.slice(i+2,eol).trimStart();
      if(tail.startsWith('oreslang:checked-i64'))
        throw new CompileError('checked-i64 source requires program-v2; scalar-v1 uses provisional wrapping arithmetic',loc);
      while(i<eol)advance();
      continue;
    }
    if(src.startsWith('/*',i)){
      const loc={line,col};advance();advance();let depth=1;
      while(depth&&i<src.length){
        if(src.startsWith('/*',i)){depth++;if(depth>64)throw new CompileError('comment nesting limit',loc);advance();advance();}
        else if(src.startsWith('*'+'/',i)){depth--;advance();advance();}
        else advance();
      }
      if(depth)throw new CompileError('unterminated comment',loc);
      continue;
    }
    const loc={line,col,offset:i};
    if(src[i]==='⧖'||src[i]==='∂'){
      add('id','suspends',loc);advance();continue;
    }
    if(isIdentifierStart(identifierCharAt(src,i))){
      let s='';while(i<src.length&&isIdentifierPart(identifierCharAt(src,i))){const ch=identifierCharAt(src,i);s+=ch;for(let j=0;j<ch.length;j++)advance();}
      if(s==='unsafe') throw new CompileError('E_UNSAFE_UNSUPPORTED: unsafe effects and native grants are unavailable in JS guest code',loc);
      // A typed Topic receiver may be a local, parameter or import. Until
      // scalar ESM owns actor/group capabilities, share! and Result lowering,
      // reject actual member publication before producing source/IR artifacts.
      // Opaque strings/comments were already skipped by this lexer.
      if(s==='try_publish' && out.at(-1)?.kind==='sym' &&
         out.at(-1).value==='.')
        throw new CompileError(
          'Topic.try_publish requires checked actor/group, share! and Result lowering; JS scalar backend unsupported',loc);
      if (missingBangKeywordSeparator(s, src.slice(i)))
        throw new CompileError(E_BANG_KEYWORD_WHITESPACE + ': ASCII whitespace required after '+s+'!',loc, E_BANG_KEYWORD_WHITESPACE);
      if(s==='mut' && src[i]==='!' && src[i+1]!=='=' &&
         !(src.startsWith('!eq',i)&&!isIdentifierPart(identifierCharAt(src,i+3)))) advance();
      // Record the first contextual ownership bang so the typed Future
      // preflight can still diagnose its legacy and canonical spellings.
      if(['copy','take','move','borrow','share'].includes(s) && src[i]==='!' &&
          src[i+1]!=='=' &&
          !(src.slice(i+1,i+3)==='eq' && !isIdentifierPart(identifierCharAt(src,i+3))))
        ownershipBang ??= loc;
      // Reject all unsupported protected state declarations before scalar artifacts exist.
      if (s==='state' &&
          ((out.at(-1)?.kind==='id' && out.at(-1).value==='define') ||
           (out.at(-1)?.kind==='id' && out.at(-1).value==='pub' && out.at(-2)?.kind==='id' && out.at(-2).value==='define')))
        throw new CompileError('STATE_CONTAINER_BACKEND_UNSUPPORTED: typed protected-state loans and native ESM lowering required',loc);
      add('id',s==='susp'?'suspends':s,loc);
    }else if(/[0-9]/.test(src[i])){
      let s='';while(i<src.length&&/[0-9_]/.test(src[i])){s+=src[i];advance();}
      if(!/^[0-9]+(?:_[0-9]+)*$/.test(s))throw new CompileError('invalid integer literal',loc);
      if (s.length > 64) throw new CompileError('integer literal length limit',loc);
      add('int',s,loc);
    }else if(hasPipeTemplateOpener(src,i)){
      try { scanPipeTemplate(src,i,{collect:false}); }
      catch(error) {
        if(error instanceof SyntaxError)throw new CompileError(error.message,loc);
        throw error;
      }
      throw new CompileError('E_PIPE_TEMPLATE_BACKEND_UNSUPPORTED: typed String and checked-provider lowering required',loc);
    }else if(src[i]==="'" || src[i]==='"' || src[i]==='\x60'){
      // Keep a quoted literal or entire balanced backtick template opaque:
      // keywords, braces and comments inside it are not outer-source tokens.
      let literal;
      try { literal=scanStringLiteral(src,i); }
      catch(error) {
        if(error instanceof SyntaxError)throw new CompileError(error.message,loc);
        throw error;
      }
      while(i<literal.end)advance();
      add(literal.kind,literal,loc);
    }else if(src[i]==='#'){
      const policy=/^#(?:first|last|reject)(?![A-Za-z0-9_])/.exec(src.slice(i));
      if(!policy||isIdentifierPart(identifierCharAt(src,i+policy[0].length)))throw new CompileError('unsupported scalar symbol',loc);
      for(let k=0;k<policy[0].length;k++)advance();
      add('symbol',policy[0],loc);
    }else if(src.startsWith('...',i)){add('sym','...',loc);advance();advance();advance();}
    else if(src.startsWith('->',i)||src.startsWith('<-',i)||src.startsWith('::',i)||src.startsWith(':=',i)||(allowLambdaPairs&&(src.startsWith('|>',i)||src.startsWith('=>',i)))){add('sym',src.slice(i,i+2),loc);advance();advance();}
    else if(src[i]==='%')throw new CompileError("'%' is reserved and is not AttoLang source syntax; use Integer.rem(a, b) or Integer.mod(a, b)",loc);
    else if(src[i]==='^')throw new CompileError(src.startsWith('^^',i)?"'^^' is reserved and is not AttoLang source syntax; use Xor(a, b)":"'^' is reserved and is not AttoLang source syntax; use Integer.bit_xor(a, b)",loc);
    else if('(){}[]:,;+-*/=.!<>@•|'.includes(src[i])){add('sym',src[i],loc);advance();}
    else throw new CompileError('unsupported character',loc);
  }
  out.push({kind:'eof',value:'<eof>',line,col});
  return {tokens:out,ownershipBang};
}
function rejectUnloweredInvertedClasses(tokens) {
  for (let i=0; i+2<tokens.length; i++) {
    let at=i;
    if (tokens[at]?.value==='pub' && tokens[at+1]?.value==='define') at++;
    if (tokens[at]?.value!=='define') continue;
    at++;
    if (tokens[at]?.value==='pub') at++;
    if (tokens[at]?.value==='inverted' && tokens[at+1]?.value==='class')
      throw new CompileError(
        'inverted class requires checked bracket-row and ownership lowering in the JS backend',
        tokens[at]);
  }
}
// Singleton is a declaration-context keyword, not a global reserved identifier.
// This scalar JS emitter has no checked application-domain initialization, actor
// owner provenance or fair scoped RW loans; never silently emit host JS for one.
function rejectSingletonDeclarations(tokens) {
  for (let i=0;i<tokens.length;i++) {
    let at=i;
    if(tokens[at]?.value==='pub' && tokens[at+1]?.value==='define') at++;
    if(tokens[at]?.value!=='define') continue;
    at++;
    if(tokens[at]?.value==='pub') at++;
    if(tokens[at]?.kind==='id' && tokens[at].value==='singleton')
      throw new CompileError(
        'ORES-SINGLETON-UNSUPPORTED: singleton requires compiler-resolved application-domain identity, exactly-once frozen publication and guarded unique-owner RW lowering',
        tokens[at]);
  }
}
// The scalar JS emitter has no nominal actor/object layout or lifetime/borrow
// admission. Reject before building IR so a .atto actor heap can never
// accidentally produce scalar JS that looks like a successful guest compile.
// Inspect lexed tokens only: strings and comments are not authoritative code.
function isBoundedMapHeader(tokens,p,known=new Set()){
  if(tokens[p]?.kind!=='id'||tokens[p].value!=='class'||tokens[p+1]?.kind!=='id')return false;
  let i=p+2;
  if(tokens[i]?.value==='<'){
    if(tokens[i+1]?.kind!=='id'||tokens[i+2]?.value!=='>')return false;
    i+=3;
  }
  if(tokens[i]?.value!=='extends'||tokens[i+1]?.kind!=='id')return false;
  const parent=tokens[i+1].value;
  return (parent==='Map'&&tokens[i+2]?.value==='<')||known.has(parent);
}
function rejectUnloweredActorHeap(tokens) {
  const knownMaps=new Set();
  for (let i=0;i<tokens.length;i++) {
    const at=tokens[i];
    if(at.kind!=='id')continue;
    if(at.value==='new' && tokens[i+1]?.kind==='id' &&
       tokens[i+2]?.value==='(') {
      throw new CompileError(
        'E_ACTOR_MEMORY_GUEST_UNSUPPORTED: checked actor-owned class allocation and Ref32 field lowering are unavailable in JS scalar-v1',
        at);
    }
    if(at.value!=='define' && at.value!=='pub')continue;
    let p=i;
    if(tokens[p]?.value==='pub') p++;
    if(tokens[p]?.value!=='define') continue;
    p++;
    if(tokens[p]?.value==='pub') p++;
    if(isBoundedMapHeader(tokens,p,knownMaps)){knownMaps.add(tokens[p+1].value);continue;} // parser owns the bounded candidate
    if(tokens[p]?.value==='class' || tokens[p]?.value==='actor' ||
       (tokens[p]?.value==='inverted' && tokens[p+1]?.value==='class')) {
      // Keep the existing precise inverted-class diagnostic, which the
      // separate inversion gate owns. Do not reinterpret it as actor heap.
      if(tokens[p]?.value==='inverted')continue;
      throw new CompileError(
        'E_ACTOR_MEMORY_GUEST_UNSUPPORTED: JS scalar-v1 requires typed actor heap, nominal layout and ownership lowering',
        tokens[p]);
    }
  }
}

function rejectUnsupportedSelect(tokens) {
  const bodyStart = next =>
    next && ['{','over','first','fair','random'].includes(next.value);
  // Compute matching parentheses once. A bare select(args) call remains
  // legal; a count followed by the static body is a contextual keyword.
  const stack=[], matching=new Map();
  for(let i=0;i<tokens.length;i++) {
    if(tokens[i].kind !== 'sym') continue;
    if(tokens[i].value==='(') stack.push(i);
    if(tokens[i].value===')' && stack.length) matching.set(stack.pop(),i);
  }
  function startsStaticSelect(i) {
    const next=tokens[i+1];
    if(!next) return false;
    if(bodyStart(next) || next.value==='<') return true;
    if(next.kind!=='sym' || next.value!=='(') return false;
    const end=matching.get(i+1);
    return end!==undefined && bodyStart(tokens[end+1]);
  }
  for (let i=0;i<tokens.length;i++) {
    const token=tokens[i];
    const declaration=['fnc','routine','mtd'].includes(tokens[i-1]?.value);
    if (token.kind === 'id' && token.value === 'select' && !declaration &&
        startsStaticSelect(i)) {
      throw new CompileError(
        'static select requires checked Channel/Future arbitration, actor-lane continuation, ownership and cancellation lowering in the JS backend',
        token
      );
    }
  }
}
// In this scalar-only parser, no product may escape to a dynamic JS object.
// Check the entire lexed compilation unit before recognizing an intrinsic,
// including forward function declarations and parameters with the same name.
function productFactoryAt(tokens, i) {
  return tokens[i]?.kind==='id' && ['Pair','Entry'].includes(tokens[i].value)
    && tokens[i+1]?.value==='.' && tokens[i+2]?.value==='of';
}
function localPairTypeAt(tokens,i) {
  return tokens[i-1]?.value==='const' && tokens[i]?.kind==='id' && tokens[i].value==='Pair'
    && tokens[i+1]?.value==='<' && tokens[i+2]?.value==='int' && tokens[i+3]?.value==='>'
    && tokens[i+4]?.kind==='id' && tokens[i+5]?.value==='=';
}
function rejectAmbiguousProductFactories(tokens) {
  const active=new Set(tokens.filter((_,i)=>productFactoryAt(tokens,i)||localPairTypeAt(tokens,i)).map(t=>t.value));
  if(!active.size)return;
  for(let i=0;i<tokens.length;i++){
    const t=tokens[i];
    if(t.kind!=='id')continue;
    if(active.has(t.value) && ((!productFactoryAt(tokens,i)&&!localPairTypeAt(tokens,i))
       || ['.','::'].includes(tokens[i-1]?.value)))
      throw new CompileError('E_PRODUCT_SCOPE_UNSUPPORTED: competing '+t.value+' reference',t);
    if(['import','use','macro'].includes(t.value))
      throw new CompileError('E_PRODUCT_SCOPE_UNSUPPORTED: scalar factory requires a source-local identity',t);
  }
}
const AGGREGATE_RESERVED_WORDS = new Set([
  'unsafe','sync','task','pipe','rpipe','define','def','module','namespace',
  'contract','conforms','class','struct','interface','trait','type','types',
  'typeof','abstract','extends','implements','impl','import','from','as',
  'using','fnc','routine','pure','async','suspends','generator','yield','nlex',
  'return','begin','self','super','static','pub','private','const','val','let',
  'mut','if','guard','then','else','elif','elseif','fi','do','done','end',
  'while','for','of','loop','block','break','continue','switch','match','maybe',
  'matches','over','default','try','catch','finally','throw','raise','panic',
  'recover','trap','defer','actor','persistent','durable','isoactor','shared',
  'untrusted','spawn','stop','rt','await','nb','cb','select','readch','writech',
  'eq','neq','is','new','true','false','null','void','obj','arr','cpu','gpu','quantum'
]);
class Parser {
  constructor(tokens){this.ts=tokens;this.pos=0;this.depth=0;this.guarantees=[];this.nominalRecords=new Map();this.recordMethods=[];this.recordMethodBody=null;}
  peek(){return this.ts[this.pos];}
  match(v){if(this.peek().value===v){this.pos++;return true;}return false;}
  expect(v){if(!this.match(v))throw new CompileError('expected '+v+', found '+this.peek().value,this.peek());}
  id(){const t=this.peek();if(t.kind!=='id')throw new CompileError('expected identifier',t);this.pos++;return t.value;}
  aggregateIdentifier(){
    const at=this.peek(), name=this.id();
    if(name.length>128 || AGGREGATE_RESERVED_WORDS.has(name) || name==='infer')
      throw new CompileError('E_TYPE_NAME: reserved or oversized aggregate identifier',at);
    return name;
  }
  // One int parameter: `int a` and `a: int` mean the same, and a list may mix them.
  // `int: int` stays an error, because `int` is the type and not a name.
  intParameter(readName){
    const at=this.peek(),nameFirst=at.kind==='id'&&at.value!=='int'&&this.ts[this.pos+1]?.value===':';
    if(!nameFirst)this.expect('int');
    const name=readName.call(this);
    if(nameFirst){this.expect(':');this.expect('int');}
    return name;
  }
  // Only compile-time scalar literals in local const bindings. No dynamic
  // evaluation, aggregate values or runtime reflection in this bootstrap path.
  readAggregateScalar(params, allowRuntime) {
    const token=this.peek();let type,value;
    if(token.kind==='int'||token.value==='-'){
      const negative=this.match('-'), number=this.peek();
      if(number.kind!=='int')throw new CompileError('E_TYPE_INFER_AMBIGUOUS: scalar integer required',number);
      this.pos++;
      value=BigInt(number.value.replaceAll('_',''))*(negative?-1n:1n);
      if(value<-(1n<<63n)||value>I64_MAX)throw new CompileError('aggregate int outside signed i64',number);
      type='int';
    }else if(token.kind==='id'&&['true','false'].includes(token.value)){
      this.pos++;type='bool';value=token.value==='true';
    }else if(token.kind==='string'){
      this.pos++;type='string';value=token.value;
    }else if(token.kind==='id'&&this.scalarConsts?.has(token.value)){
      this.pos++;return this.scalarConsts.get(token.value);
    }else if(allowRuntime&&token.kind==='id'&&params.includes(token.value)){
      this.pos++;type='int';value={kind:'var',name:token.value};
    }else throw new CompileError('E_TYPE_INFER_AMBIGUOUS: literal or immutable int parameter required',token);
    return {type,value};
  }
  // Bounded source-local nominal Record declarations. All fields are immutable
  // i64 slots; methods lower to private scalar IR functions with explicit slots.
  // No aggregate ABI, allocation claim, mutation, generic or Map subclass yet.
  nominalMapDeclaration(){
    const at=this.peek();
    this.expect('define');this.expect('class');
    const name=this.aggregateIdentifier();
    if(!/^[A-Z][A-Za-z0-9_]{0,63}$/.test(name)||this.nominalRecords.has(name)||
       /^(Record|Map|Array|Tuple|Pair|Entry|List|Vector|Set|Option|Result|String|Integer|Bool|Float|Decimal|BigInt|Any|Unknown|Object|Error|Symbol|Future|Channel|ActorRef|ActorId|ActorKind|Pointer|RawPointer|Atomic|Mutex|Arc|Weak|Box|Rc|RwLock|ReadLoan|WriteLoan|Function|Fnc|Iterator|Generator|Slice|Buffer|Queue|Stack|BitSet|OrderedMap|FixedArray|FixedList|Void|Never|Type)$/.test(name))
      throw new CompileError('E_MAP_SUBTYPE_NAME: invalid, reserved or duplicate type',at);
    if(this.nominalRecords.size>=16)throw new CompileError('E_MAP_SUBTYPE_LIMIT',at);
    let generic=null;
    if(this.match('<')){
      generic=this.aggregateIdentifier();
      if(!/^[A-Z]$/.test(generic)||generic===name||this.nominalRecords.has(generic))
        throw new CompileError('E_MAP_SUBTYPE_GENERIC: bounded single type parameter required',at);
      this.expect('>');
    }
    this.expect('extends');
    const parent=this.aggregateIdentifier();
    let inherited;
    if(parent==='Map'){
      this.expect('<');
      if(!this.match('String')&&!this.match('string'))throw new CompileError('E_MAP_SUBTYPE_GENERIC: expected String key',at);
      if(!this.match(',')||!this.match(generic??'int')||!this.match('>'))throw new CompileError('E_MAP_SUBTYPE_GENERIC: expected Map<String,int> or bound value type',at);
    }else{
      inherited=this.nominalRecords.get(parent);
      if(!inherited||inherited.kind!=='map')throw new CompileError('E_MAP_SUBTYPE_PARENT: expected prior Map subtype',at);
      if(inherited.generic){
        if(!this.match('<')||!this.match(generic??'int')||!this.match('>'))
          throw new CompileError('E_MAP_SUBTYPE_GENERIC: exact specialization required',at);
      }else if(generic||this.peek().value==='<'){
        throw new CompileError('E_MAP_SUBTYPE_GENERIC: non-generic parent',at);
      }
    }
    this.expect('as');
    const methods=new Map(inherited?.methods);
    const reserved=new Set(['size','get','put','set','remove','delete','clear','keys','values','entries','has','contains','contains_key','is_empty','copy','filter','map_values','hash','drop','iterator','insert','replace','update','reserve','capacity','merge','with','equals','to_string','of','new','make']);
    while(this.match('pub')){
      const method=this.aggregateIdentifier();
      if(reserved.has(method)||methods.has(method)||this.recordMethods.length>=64)
        throw new CompileError('E_MAP_SUBTYPE_METHOD: reserved or duplicate method',at);
      this.expect('(');const userParams=[];
      if(!this.match(')')){
        do{
          const parameter=this.intParameter(this.aggregateIdentifier);
          if(userParams.length>=16||userParams.includes(parameter)||parameter===name||this.nominalRecords.has(parameter))
            throw new CompileError('E_MAP_SUBTYPE_PARAMETER',at);
          userParams.push(parameter);
        }while(this.match(','));
        this.expect(')');
      }
      this.expect(':');this.expect('int');this.expect('{');this.expect('return');
      const saved=this.aggregateLocals;
      this.aggregateLocals=new Map([['self',{kind:'ScalarMap',mapSize:{kind:'var',name:'_atto_record_slot_0'},nominal:{methods}}]]);
      this.recordMethodBody=new Set(userParams);
      let body;
      try{body=this.expr();}finally{this.recordMethodBody=null;this.aggregateLocals=saved;}
      this.expect(';');this.expect('}');
      const target='_atto_record_method_'+this.recordMethods.length;
      methods.set(method,{target,arity:userParams.length});
      this.recordMethods.push({name:target,params:['_atto_record_slot_0',...userParams],body,pub:false,writtenPrivate:true});
    }
    if(!this.match('end'))throw new CompileError('E_MAP_SUBTYPE_STORAGE: methods only in bounded Map subtype',this.peek());
    this.nominalRecords.set(name,{name,kind:'map',generic,methods});
  }
  localMap(params,nominal){
    const at=this.peek();this.expect('const');
    if(nominal){
      this.expect(nominal.name);
      if(nominal.generic){if(!this.match('<')||!this.match('int')||!this.match('>'))throw new CompileError('E_MAP_SUBTYPE_GENERIC: explicit int specialization required',at);}
    }else{
      this.expect('Map');this.expect('<');
      if(!this.match('String')&&!this.match('string'))throw new CompileError('E_MAP_SUBTYPE_GENERIC',at);
      this.expect(',');this.expect('int');this.expect('>');
    }
    const name=this.aggregateIdentifier();
    if(params.includes(name)||this.aggregateLocals.has(name)||this.scalarConsts.has(name)||this.aggregateTypes.has(name)||this.nominalRecords.has(name))
      throw new CompileError('E_MAP_SUBTYPE_BINDING: duplicate binding',at);
    if(this.aggregateLocals.size+this.scalarConsts.size>=64)throw new CompileError('aggregate binding limit',at);
    this.expect('=');
    if(!this.match('{'))throw new CompileError('E_MAP_SUBTYPE_CONVERSION: contextual literal required; implicit nominal conversions unsupported',at);
    const keys=new Set();
    while(this.peek().value!=='}'){
      if(keys.size>=64)throw new CompileError('E_MAP_SUBTYPE_LIMIT: entries',at);
      const token=this.peek();
      if(token.kind!=='string'||!token.value.raw.startsWith('"'))throw new CompileError('E_MAP_SUBTYPE_KEY: plain double-quoted string required',token);
      const key=this.readStaticPairKey();
      if(keys.has(key))throw new CompileError('E_MAP_SUBTYPE_KEY: duplicate key',token);
      keys.add(key);this.expect(':');
      const field=this.readAggregateScalar(params,false);
      if(field.type!=='int')throw new CompileError('E_MAP_SUBTYPE_VALUE: integer literal required',at);
      if(!this.match(','))break;
    }
    this.expect('}');this.expect(';');
    this.aggregateLocals.set(name,{kind:'ScalarMap',mapSize:{kind:'int',n:BigInt(keys.size)},nominal});
  }
  nominalRecordDeclaration(){
    const at=this.peek();
    this.expect('define');this.expect('record');
    const name=this.aggregateIdentifier();
    if(!/^[A-Z][A-Za-z0-9_]{0,63}$/.test(name)||this.nominalRecords.has(name)||
       /^(Record|Map|Array|Tuple|Pair|Entry|List|Vector|Set|Option|Result|String|Integer|Bool|Float|Decimal|BigInt|Any|Unknown|Object|Error|Symbol|Future|Channel|ActorRef|ActorId|ActorKind|Pointer|RawPointer|Atomic|Mutex|Arc|Weak|Box|Rc|RwLock|ReadLoan|WriteLoan|Function|Fnc|Iterator|Generator|Slice|Buffer|Queue|Stack|BitSet|OrderedMap|FixedArray|FixedList|Void|Never|Type)$/.test(name))
      throw new CompileError('E_RECORD_SUBTYPE_NAME: invalid, reserved or duplicate nominal Record',at);
    if(this.nominalRecords.size>=16)throw new CompileError('E_RECORD_SUBTYPE_LIMIT: declarations',at);
    this.expect('extends');
    const parent=this.aggregateIdentifier();
    const inherited=this.nominalRecords.get(parent);
    if(parent!=='Record'&&(!inherited||inherited.kind==='map'))throw new CompileError('E_RECORD_SUBTYPE_PARENT: expected prior nominal Record or Record',at);
    this.expect('as');
    const fields=new Map(inherited?.fields), methods=new Map(inherited?.methods);
    while(this.match('int')){
      const field=this.aggregateIdentifier();
      if(fields.has(field)||methods.has(field)||fields.size>=16)throw new CompileError('E_RECORD_SUBTYPE_FIELD: collision or field budget',at);
      fields.set(field,'int');this.expect(';');
    }
    while(this.match('pub')){
      const method=this.aggregateIdentifier();
      if(fields.has(method)||methods.has(method)||this.recordMethods.length>=64)throw new CompileError('E_RECORD_SUBTYPE_METHOD: collision or method budget',at);
      this.expect('(');
      const userParams=[];
      if(!this.match(')')){
        do{
          const parameter=this.intParameter(this.aggregateIdentifier);
          if(userParams.length>=16||userParams.includes(parameter)||parameter===name||this.nominalRecords.has(parameter))
            throw new CompileError('E_RECORD_SUBTYPE_PARAMETER: duplicate, reserved or oversized parameter list',at);
          userParams.push(parameter);
        }while(this.match(','));
        this.expect(')');
      }
      this.expect(':');this.expect('int');this.expect('{');this.expect('return');
      const keys=[...fields.keys()];
      const params=keys.map((_,i)=>'_atto_record_slot_'+i);
      const slots=new Map(keys.map((key,i)=>[key,{type:'int',value:{kind:'var',name:params[i]}}]));
      const saved=this.aggregateLocals;
      this.aggregateLocals=new Map([['self',{kind:'Record',fields:slots}]]);
      this.recordMethodBody=new Set(userParams);
      let body;
      try{body=this.expr();}
      finally{this.recordMethodBody=null;this.aggregateLocals=saved;}
      this.expect(';');this.expect('}');
      const target='_atto_record_method_'+this.recordMethods.length;
      methods.set(method,{target,keys,arity:userParams.length});
      this.recordMethods.push({name:target,params:[...params,...userParams],body,pub:false,writtenPrivate:true});
    }
    this.expect('end');
    this.nominalRecords.set(name,{name,fields,methods});
  }
  // Bounded immutable scalar capture. The source is an already checked
  // local aggregate, not a runtime expression. No mutable/borrowed slots,
  // array layout, ownership transfer or escaping aggregate ABI is admitted.
  localDestructureCapture(params){
    const at=this.peek();
    this.expect('const');
    const open=this.peek().value;
    const kind=open==='('? 'Tuple':'Record';
    const close=open==='('?')':'}';
    this.expect(open);
    const names=[], unique=new Set();
    while(this.peek().value!==close){
      if(names.length>=64)throw new CompileError('E_DESTRUCTURE_LIMIT',at);
      if(['let','val','mut','take','borrow','copy','share','...'].includes(this.peek().value))
        throw new CompileError('E_DESTRUCTURE_POLICY_UNSUPPORTED: scalar capture admits readonly const leaves only',this.peek());
      this.match('const');
      const name=this.aggregateIdentifier();
      if(name==='_'||unique.has(name))throw new CompileError('E_DESTRUCTURE_DUPLICATE_OR_DISCARD',at);
      unique.add(name);names.push(name);
      if(!this.match(','))break;
    }
    this.expect(close);this.expect('as');
    let target=kind;
    if(['Record','Tuple','Array'].includes(this.peek().value)){
      target=this.peek().value;this.pos++;
    }
    const capture=this.aggregateIdentifier();
    if(unique.has(capture))throw new CompileError('E_DESTRUCTURE_DUPLICATE: capture collides with leaf',at);
    this.expect('=');
    const source=this.aggregateLocals.get(this.aggregateIdentifier());
    this.expect(';');
    if(!source||source.kind!==kind)throw new CompileError('E_DESTRUCTURE_KIND: expected initialized '+kind,at);
    if(target!==kind&&!(kind==='Tuple'&&target==='Record'))
      throw new CompileError('E_DESTRUCTURE_CONVERSION_UNSUPPORTED',at);
    if(kind==='Tuple'&&names.length!==source.fields.size)
      throw new CompileError('E_DESTRUCTURE_ARITY',at);
    if(!names.length&&source.fields.size)throw new CompileError('E_DESTRUCTURE_ARITY',at);
    const slots=names.map((name,i)=>{
      const field=source.fields.get(kind==='Tuple'?String(i):name);
      if(!field||!['int','bool','string'].includes(field.type)||field.type==='int'&&typeof field.value!=='bigint')
        throw new CompileError('E_DESTRUCTURE_FIELD: requires initialized constant scalar',at);
      return field;
    });
    if([...source.fields.values()].some(f=>!['int','bool','string'].includes(f.type)||f.type==='int'&&typeof f.value!=='bigint'))
      throw new CompileError('E_DESTRUCTURE_SOURCE_UNSUPPORTED',at);
    for(const name of [...names,capture]){
      if(params.includes(name)||this.aggregateLocals.has(name)||this.scalarConsts.has(name)||this.aggregateTypes.has(name)||this.nominalRecords.has(name))
        throw new CompileError('E_DESTRUCTURE_DUPLICATE: '+name,at);
    }
    if(this.aggregateLocals.size+this.scalarConsts.size+names.length+1>64)
      throw new CompileError('E_DESTRUCTURE_LIMIT',at);
    // Publish only after every check succeeds. Scalar payloads are immutable;
    // existing Map objects are compiler metadata, never guest aliases.
    const fields=target===kind?new Map(source.fields):new Map(names.map((n,i)=>[n,slots[i]]));
    names.forEach((n,i)=>this.scalarConsts.set(n,slots[i]));
    this.aggregateLocals.set(capture,{kind:target,fields});
  }
  localConst(params){
    const at=this.peek(), next=this.ts[this.pos+1]?.value;
    if(next==='('||next==='{'){this.localDestructureCapture(params);return;}
    if(next==='[')throw new CompileError('E_DESTRUCTURE_ARRAY_UNSUPPORTED: array capture requires typed layout',at);
    if(['Record','Tuple','struct'].includes(next)){
      this.aggregateConst(params);return;
    }
    const nominal=this.nominalRecords.get(next);
    if(nominal?.kind==='map'||(next==='Map'&&[...this.nominalRecords.values()].some(d=>d.kind==='map'))){this.localMap(params,nominal);return;}
    if(nominal){
      this.expect('const');this.expect(next);
      const name=this.aggregateIdentifier();
      if(params.includes(name)||this.aggregateLocals.has(name)||this.scalarConsts.has(name)||
         this.aggregateTypes.has(name)||this.nominalRecords.has(name))
        throw new CompileError('E_RECORD_SUBTYPE_BINDING: duplicate binding',at);
      if(this.aggregateLocals.size+this.scalarConsts.size>=64)
        throw new CompileError('aggregate binding limit',at);
      this.expect('=');
      this.readAggregateFields('Record',name,null,false,params,at,true,null,nominal);return;
    }
    const typedPair=localPairTypeAt(this.ts,this.pos+1);
    this.expect('const');
    if(typedPair){this.expect('Pair');this.expect('<');this.expect('int');this.expect('>');}
    const name=this.aggregateIdentifier();
    if(params.includes(name)||this.aggregateLocals.has(name)||this.scalarConsts.has(name)||this.aggregateTypes.has(name)||this.nominalRecords.has(name))
      throw new CompileError('duplicate local binding '+name,at);
    if(this.aggregateLocals.size+this.scalarConsts.size>=64)
      throw new CompileError('aggregate binding limit',at);
    if(typedPair){
      this.expect('=');
      const origin=this.peek(),source=this.aggregateLocals.get(this.aggregateIdentifier());
      let pair=source?.kind==='Pair'?{key:source.key,payload:source.fields.get('value')}:null;
      if(this.match('[')){
        const index=this.peek();
        if(index.kind!=='int'||!/^(0|[1-9][0-9]*)$/.test(index.value))
          throw new CompileError('E_PAIR_TYPE: static tuple index required',index);
        this.pos++;this.expect(']');
        const slot=source?.kind==='Tuple'?source.fields.get(index.value):null;
        pair=slot?.type==='Pair'?slot:null;
      }
      if(!pair||pair.payload?.type!=='int'||typeof pair.payload.value!=='bigint')
        throw new CompileError('E_PAIR_TYPE: expected initialized Pair<int> alias',origin);
      this.expect(';');
      this.aggregateLocals.set(name,{kind:'Pair',key:pair.key,fields:new Map([['value',pair.payload]])});
      return;
    }
    // Name-derived Pair binding is distinct from a Record field.
    if(this.match(':=')){
      this.readLocalPair(name,name,at);return;
    }
    this.expect('=');
    if(this.readClosedProduct(name,null,params,at))return;
    if(['id','string'].includes(this.peek().kind)&&this.ts[this.pos+1]?.value===':='){
      const key=this.peek().kind==='string'?this.readStaticPairKey():this.aggregateIdentifier();
      this.expect(':=');this.readLocalPair(name,key,at);return;
    }
    if(productFactoryAt(this.ts,this.pos)&&this.peek().value==='Pair'){
      this.pos+=3;
      if(this.match('<')){if(this.match('string'))this.expect(',');this.expect('int');this.expect('>');}
      this.expect('(');const key=this.readStaticPairKey();this.expect(',');
      const field=this.readAggregateScalar([],false);
      this.expect(')');this.expect(';');
      this.aggregateLocals.set(name,{kind:'Pair',key,fields:new Map([['value',field]])});return;
    }
    if(this.peek().kind==='id'&&this.ts[this.pos+1]?.value==='with'){
      const base=this.readConstRecordOperand();
      this.expect('with');this.readAggregateFields('Record',name,null,false,params,at,false,base);return;
    }
    const open=this.peek().value;
    if((open==='.'&&this.ts[this.pos+1]?.value==='(')||(open==='('&&this.ts[this.pos+1]?.value==='|')){
      this.readAggregateFields('Tuple',name,null,false,params,at,false);return;
    }
    if(open==='('){
      const first=this.ts[this.pos+1], sep=this.ts[this.pos+2];
      if(first?.value==='.'&&sep?.value===')'){
        this.expect('(');this.expect('.');this.expect(')');this.expect(';');
        this.scalarConsts.set(name,{type:'unit',value:null});return;
      }
      if(first?.value===')'){
        this.readAggregateFields('Tuple',name,null,false,params,at,false);return;
      }
      if(['id','string'].includes(first?.kind)&&sep?.value===':='){
        // A single grouped Pair retains nominal identity. The scalar profile
        // cannot represent a Tuple of Pair values: fail closed, never Record.
        this.expect('(');
        const key=this.peek().kind==='string'?this.readStaticPairKey():this.aggregateIdentifier();
        this.expect(':=');const field=this.readAggregateScalar([],false);
        if(this.peek().value===',')throw new CompileError('E_PAIR_TUPLE_UNSUPPORTED: recursive tuple product requires typed lowering',this.peek());
        this.expect(')');this.expect(';');
        this.aggregateLocals.set(name,{kind:'Pair',key,fields:new Map([['value',field]])});return;
      }
      // A complete untyped scalar grouping is not a singleton Tuple.
      const negative=first?.kind==='sym'&&first.value==='-';
      const leaf=this.ts[this.pos+(negative?2:1)];
      const end=this.ts[this.pos+(negative?3:2)];
      const semi=this.ts[this.pos+(negative?4:3)];
      const scalar=leaf&&(leaf.kind==='int'||(!negative&&
        (leaf.kind==='string'||(leaf.kind==='id'&&
          (['true','false'].includes(leaf.value)||this.scalarConsts.has(leaf.value))))));
      if(scalar&&end?.kind==='sym'&&end.value===')'&&semi?.kind==='sym'&&semi.value===';'){
        this.expect('(');const value=this.readAggregateScalar([],false);
        this.expect(')');this.expect(';');this.scalarConsts.set(name,value);return;
      }
      if(first?.value!==':' && sep?.value!==':' &&
         !(first?.kind==='id'&&sep?.kind==='sym'&&sep.value==='=')){
        if(sep?.value==='=')throw new CompileError('E_RECORD_CONTEXT: inferred parenthesized quoted equals fields require a Record marker',sep);
        // Only the existing bounded scalar tuple profile is extended here.
        this.readAggregateFields('Tuple',name,null,false,params,at,false);return;
      }
    }
    if(open==='{'||open==='('||open==='struct'||(open==='.'&&this.ts[this.pos+1]?.value==='{')){
      const kind=open==='struct'?'struct':'Record';
      if(kind==='struct')this.pos++;
      // No inferred positional Tuple admission. Parentheses with named
      // fields/captures only; empty and positional forms fail closed.
      this.readAggregateFields(kind,name,null,false,params,at,false);
    }else{
      const value=this.readAggregateScalar([],false);
      this.expect(';');this.scalarConsts.set(name,value);
    }
  }
  // Compiler-only closed product metadata: every admitted payload is a literal
  // or a previously evaluated immutable scalar, never an effectful expression.
  // No guest Pair/Record ABI or ownership operations are synthesized here.
  readClosedProduct(name,expectedKind,params,at){
    const receiver=this.peek();
    const member=this.ts[this.pos+2];
    if(receiver.kind!=='id'||this.ts[this.pos+1]?.value!=='.'||member?.kind!=='id'||
       this.ts[this.pos+3]?.value!=='(')return false;
    const factory=['Tuple','Record'].includes(receiver.value)&&member.value==='of';
    const convert=['to_record','to_tuple'].includes(member.value);
    if(!factory&&!convert)return false;
    let kind,fields;
    this.pos+=4;
    const pair=(key,payload)=>({type:'Pair',key,payload});
    const constScalar=f=>f&&((f.type==='int'&&typeof f.value==='bigint')||
      (f.type==='bool'&&typeof f.value==='boolean')||(f.type==='string'&&f.value?.kind==='string'));
    const namedFields=(pairs,policy)=>{
      const result=new Map();
      for(const p of pairs){
        if(p?.type!=='Pair'||!constScalar(p.payload)||!isIdentifier(p.key)||p.key.length>128||AGGREGATE_RESERVED_WORDS.has(p.key)||p.key==='infer')
          throw new CompileError('E_RECORD_KEY: closed named Pair slots required',at);
        if(result.has(p.key)){
          if(policy==='#reject')throw new CompileError('E_DUPLICATE_FIELD: '+p.key,at);
          if(policy==='#first')continue;
        }
        result.set(p.key,p.payload);
      }
      return result;
    };
    if(factory){
      const type=receiver.value;
      // Reject even forward function declarations that shadow these builtin
      // names. The bounded parser has no nominal factory-resolution fallback.
      if(params.includes(type)||this.aggregateLocals.has(type)||this.scalarConsts.has(type)||
         this.aggregateTypes.has(type)||this.nominalRecords.has(type)||this.ts.some((t,i)=>
           t.kind==='id'&&t.value===type&&(['fnc','routine','class','actor','module','struct','trait','type','define','denote','import','as'].includes(this.ts[i-1]?.value))))
        throw new CompileError('E_PRODUCT_SHADOW: factory identity not proven',receiver);
      kind=type;
      const pairs=[];
      if(this.peek().value!==')')do{
        if(pairs.length>=64)throw new CompileError('aggregate entry limit',at);
        const token=this.peek();
        let key,payload;
        if(['id','string'].includes(token.kind)&&this.ts[this.pos+1]?.value===':='){
          key=token.kind==='string'?this.readStaticPairKey():this.aggregateIdentifier();
          this.expect(':=');payload=this.readAggregateScalar([],false);
        }else if(token.kind==='id'){
          const source=this.aggregateLocals.get(this.aggregateIdentifier());
          if(source?.kind!=='Pair')
            throw new CompileError('E_RECORD_KEY: initialized nominal Pair required',token);
          key=source.key;payload=source.fields.get('value');
        }else throw new CompileError('E_RECORD_KEY: named Pair entry required',token);
        if(!constScalar(payload))throw new CompileError('E_PRODUCT_CONVERSION: constexpr scalar required',at);
        pairs.push(pair(key,payload));
        if(!this.match(','))break;
        if(this.peek().value===')')break;
      }while(true);
      fields=kind==='Record'?namedFields(pairs,'#reject'):
        new Map(pairs.map((p,i)=>[String(i),p]));
    }else{
      const source=this.aggregateLocals.get(receiver.value);
      if(!source)throw new CompileError('E_PRODUCT_CONVERSION: closed local product required',receiver);
      if(member.value==='to_record'){
        kind='Record';
        if(source.kind!=='Tuple')throw new CompileError('E_PRODUCT_CONVERSION: expected Tuple',receiver);
        let policy='#reject';
        if(this.peek().value!==')'){
          this.expect('duplicates');
          if(!this.match(':'))this.expect('=');
          const token=this.peek();
          if(token.kind!=='symbol'||!['#reject','#first','#last'].includes(token.value))
            throw new CompileError('E_DUPLICATE_POLICY: expected static policy',token);
          this.pos++;policy=token.value;
        }
        fields=namedFields([...source.fields.values()],policy);
      }else{
        kind='Tuple';
        if(source.kind!=='Record'||[...source.fields.values()].some(f=>!constScalar(f)))
          throw new CompileError('E_PRODUCT_CONVERSION: closed constexpr Record required',receiver);
        fields=new Map([...source.fields].map(([key,payload],i)=>[String(i),pair(key,payload)]));
      }
    }
    this.expect(')');this.expect(';');
    if(expectedKind!==null&&expectedKind!==kind)
      throw new CompileError('E_AGGREGATE_KIND: conversion result '+kind,at);
    this.aggregateLocals.set(name,{kind,fields});
    return true;
  }
  // Explicit Record keys: exact decoded strings, bounded constexpr subset.
  // No arbitrary expression evaluation or runtime key conversion in this profile.
  decodeRecordKeyText(raw, at) {
    let out='';
    for(let i=0;i<raw.length;i++){
      const c=raw[i];
      if(c!=='\\'){out+=c;continue;}
      const e=raw[++i];
      if(e==='n')out+='\n';
      else if(e==='r')out+='\r';
      else if(e==='t')out+='\t';
      else if(e==='u'){
        const hex=raw.slice(i+1,i+5);
        if(!/^[0-9a-fA-F]{4}$/.test(hex))throw new CompileError('E_RECORD_KEY_ESCAPE',at);
        out+=String.fromCharCode(Number.parseInt(hex,16));i+=4;
      }else if(e!==undefined&&"\\'\"\x60$".includes(e))out+=e;
      else throw new CompileError('E_RECORD_KEY_ESCAPE: unsupported escape',at);
    }
    return out;
  }
  checkRecordKey(key, at) {
    // Explicit bounded scalar profile: preserve exact UTF-16/scalar spelling.
    // Control and bidi keys are deliberately outside this initial subset.
    if(key.length>1024||/[\u0000-\u001f\u007f-\u009f\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]/u.test(key))
      throw new CompileError('E_RECORD_KEY_DOMAIN: key outside scalar profile',at);
    return key;
  }
  constRecordKeyName(name, at) {
    const field=this.scalarConsts?.get(name);
    if(field?.type!=='string'||!field.value?.parts||field.value.kind!=='string')
      throw new CompileError('E_RECORD_KEY_CONST: initialized const string required',at);
    return this.decodeRecordKeyText(field.value.parts[0].raw,at);
  }
  readRecordKeyLiteral() {
    const token=this.peek();
    if(!['string','template'].includes(token.kind))
      throw new CompileError('E_RECORD_KEY_TYPE: string key required',token);
    let key='';
    for(const part of token.value.parts){
      if(part.kind==='text')key+=this.decodeRecordKeyText(part.raw,token);
      else {
        const name=part.source.trim();
        if(!isIdentifier(name))throw new CompileError('E_RECORD_KEY_CONST: simple const string interpolation required',token);
        key+=this.constRecordKeyName(name,token);
      }
      if(key.length>1024)throw new CompileError('E_RECORD_KEY_DOMAIN: key budget',token);
    }
    this.pos++;
    return this.checkRecordKey(key,token);
  }
  readRecordKeyAtom() {
    const token=this.peek();
    if(token.kind==='string'||token.kind==='template')return this.readRecordKeyLiteral();
    if(token.kind==='id'){
      const key=this.constRecordKeyName(token.value,token);
      this.pos++;
      return this.checkRecordKey(key,token);
    }
    throw new CompileError('E_RECORD_KEY_TYPE: const string operand required',token);
  }
  readRecordKeyOperand() {
    const at=this.peek();
    let key=this.readRecordKeyAtom(), terms=1;
    while(this.match('+')){
      if(++terms>64)throw new CompileError('E_RECORD_KEY_DOMAIN: too many key terms',at);
      key=this.checkRecordKey(key+this.readRecordKeyAtom(),at);
    }
    return key;
  }
  readStaticPairKey(){
    const token=this.peek();
    if(token.kind!=='string')throw new CompileError('E_PAIR_KEY_TYPE: static string required',token);
    const raw=token.value.raw.slice(1,-1);
    if(!/^[\x20-\x7e]*$/.test(raw)||/[\\$]/.test(raw))
      throw new CompileError('E_PAIR_KEY_UNSUPPORTED: scalar profile requires a plain static string',token);
    this.pos++;return raw;
  }
  readLocalPair(name,key,at){
    // The scalar subset exposes only integer .value projection. Preserve
    // the literal key and nominal kind; do not resolve it as a variable.
    const field=this.readAggregateScalar([],false);
    this.expect(';');
    this.aggregateLocals.set(name,{kind:'Pair',key,fields:new Map([['value',field]])});
  }
  // Closed constexpr Record metadata only. No runtime aggregate allocation,
  // nominal conversion or implicit ownership operation. Bound unfolded
  // occurrences, not unique nodes: a DAG can expand exponentially.
  checkedRecordShape(fields,at,depth=0,budget={left:4096}){
    if(depth>=24||--budget.left<0)throw new CompileError('E_AGGREGATE_DEPTH: recursive Record budget',at);
    const shape=[];
    for(const [key,field] of [...fields].sort(([a],[b])=>a<b?-1:a>b?1:0)){
      if(--budget.left<0)throw new CompileError('E_AGGREGATE_DEPTH: recursive Record budget',at);
      if(field.type==='record'){
        shape.push([key,this.checkedRecordShape(field.value.fields,at,depth+1,budget)]);
      }else{
        if(!['int','bool','string'].includes(field.type)||
           (field.type==='int'&&typeof field.value!=='bigint'))
          throw new CompileError('E_RECORD_CAPTURE: requires constexpr Record fields',at);
        shape.push([key,field.type]);
      }
    }
    return shape;
  }
  recordCaptureField(key,at){
    const row=this.aggregateLocals.get(key);
    if(row?.kind!=='Record')return undefined;
    this.checkedRecordShape(row.fields,at);
    return {type:'record',value:row,shape:this.staticRecordShape(row.fields)};
  }
  // Static-only aggregate tree. A length-framed descriptor avoids recursive
  // escaping amplification; leaves are constants or immutable parameter reads.
  staticFieldType(field){
    return field.type==='record'?'record:'+field.shape:
      field.type==='array'?'array:'+field.shape:field.type==='tuple'?'tuple:'+field.shape:field.type;
  }
  staticRecordShape(fields){
    const entries=[...fields].sort(([a],[b])=>a<b?-1:a>b?1:0);
    const frame=x=>x.length+':'+x;
    return 'R'+entries.length+':'+entries.map(([k,v])=>frame(k)+frame(this.staticFieldType(v))).join('');
  }
  readRecordTreeValue(params,allowRuntime,depth,budget){
    const at=this.peek();
    if(depth>32||--budget.left<0)throw new CompileError('E_SOURCE_LIMIT: Record value nesting limit or tree budget',at);
    if(at.value==='['){
      if(depth>=23)throw new CompileError('E_AGGREGATE_DEPTH: static array nesting limit',at);
      this.pos++;
      const items=[];
      if(this.peek().value===']')throw new CompileError('E_TYPE_INFER_AMBIGUOUS: empty Record array needs element type',at);
      do{
        if(items.length>=64)throw new CompileError('E_SOURCE_LIMIT: Record array element limit',at);
        items.push(this.readRecordTreeValue(params,allowRuntime,depth+1,budget));
        if(!this.match(','))break;
        if(this.peek().value===']')break;
      }while(true);
      this.expect(']');
      const types=new Set(items.map(x=>this.staticFieldType(x)));
      if(types.size!==1&&!items.every(x=>x.type==='record'))
        throw new CompileError('E_TYPE_MISMATCH: incompatible Record array elements',at);
      const elem=types.size===1?[...types][0]:'OpenRecord';
      return {type:'array',value:items,shape:elem.length+':'+elem};
    }
    const next=this.ts[this.pos+1];
    const adjacent=at.value==='.'&&at.line===next?.line&&at.col+1===next.col;
    if(at.value==='('&&next?.value==='.'&&this.ts[this.pos+2]?.value===')'){
      this.pos+=3;return {type:'unit',value:null};
    }
    if((adjacent&&next.value==='(')||(at.value==='('&&next?.value==='|')){
      const nested=this.readAggregateFields('Tuple',null,null,false,params,at,allowRuntime,null,null,depth+1,budget);
      const shape=[...nested.fields.values()].map(v=>{const t=this.staticFieldType(v);return t.length+':'+t;}).join('');
      return {type:'tuple',value:nested,shape};
    }
    if(at.value==='{'||(adjacent&&next.value==='{')||(at.value==='('&&next?.kind==='string'&&this.ts[this.pos+2]?.value===':')){
      const nested=this.readAggregateFields('Record',null,null,false,params,at,allowRuntime,null,null,depth+1,budget);
      const shape=this.staticRecordShape(nested.fields);
      return {type:'record',value:nested,shape,inlineTree:true};
    }
    return this.readAggregateScalar(params,allowRuntime);
  }
  readConstRecordOperand(){
    const at=this.peek(),name=this.aggregateIdentifier();
    const record=this.aggregateLocals.get(name);
    if(record?.kind!=='Record'||[...record.fields.values()].some(f=>f.type==='record'||f.type==='array'||f.type==='tuple'||f.type==='int'&&typeof f.value!=='bigint'))
      throw new CompileError('E_RECORD_SPREAD: requires an initialized compile-time scalar Record',at);
    return record;
  }
  // Restricted scalar aggregate profile: immutable literals and direct int
  // parameter reads only. No aggregate ABI, escaping values or effectful inference.
  aggregateConst(params){
    const at=this.peek();this.expect('const');
    const kind=this.id();
    let alias=null, binder=false;
    if(this.match('<')){
      binder=this.match('infer');
      alias=this.aggregateIdentifier(); // bare infer cannot consume the closing angle
      if(['infer','Record','Tuple','struct','int','bool','string','const','let','val',
          'fnc','return','true','false','void','null','self','float','decimal','bigint','uint',
          'i8','i16','i32','i64','u8','u16','u32','u64','f32','f64','String','Bool','Integer',
          'boolean','Any','Unknown','Object','Error','Symbol','Array','List','Vector','Slice',
          'FixedArray','FixedList','Map','OrderedMap','Set','Pair','Entry','Option','Result',
          'Future','Channel','ActorId','ActorKind','ActorRef','Mutex','MutexGuard','SharedMutex',
          'Generator','AsyncGenerator','Iterator','AsyncIterator','Fnc','Function','define',
          'Pointer','ActorMail','ReadLoan','WriteLoan','Atomic','AtomicRef','AtomicBool','AtomicInt',
          'AtomicLong','AtomicI8','AtomicI16','AtomicI32','AtomicI64','AtomicU8','AtomicU16',
          'AtomicU32','AtomicU64','Arc','Weak','Box','Rc','RwLock','RwLockReadGuard',
          'RwLockWriteGuard','UnsafeCell',
          'type','module','class','actor','pub','new','if','else','end','routine'].includes(alias))
        throw new CompileError('E_TYPE_NAME: reserved type name',at);
      this.expect('>');
      if(this.nominalRecords.has(alias))throw new CompileError('E_RECORD_SUBTYPE_TYPE: nominal type is not a structural alias',at);
      if(binder&&(this.aggregateTypes.has(alias)||params.includes(alias)||this.aggregateLocals.has(alias)||this.scalarConsts?.has(alias)))
        throw new CompileError('E_DUPLICATE_TYPE: '+alias,at);
      // Unknown aliases are resolved only after inspecting explicit infer.
    }
    const name=this.aggregateIdentifier();
    if(params.includes(name)||this.aggregateLocals.has(name)||this.aggregateTypes.has(name)||this.nominalRecords.has(name))
      throw new CompileError('duplicate aggregate binding '+name,at);
    if(this.aggregateLocals.size+(this.scalarConsts?.size??0)>=64)
      throw new CompileError('aggregate binding limit',at);
    if(this.scalarConsts?.has(name))
      throw new CompileError('duplicate local binding '+name,at);
    this.expect('=');
    const infer=this.match('infer');
    if(infer){
      if(kind!=='Record'||alias===null||binder||!this.scalarConsts)
        throw new CompileError('E_TYPE_INFER_AMBIGUOUS: infer requires local Record<T>',at);
      if(!this.aggregateTypes.has(alias)){
        if(params.includes(alias)||this.aggregateLocals.has(alias)||this.scalarConsts.has(alias)||alias===name)
          throw new CompileError('E_DUPLICATE_TYPE: '+alias,at);
        binder=true;
      }
    }
    if(alias!==null&&!binder&&!this.aggregateTypes.has(alias))
      throw new CompileError('E_UNKNOWN_TYPE: '+alias,at);
    if(alias===null&&!infer&&this.scalarConsts&&this.readClosedProduct(name,kind,params,at))return;
    let base=null;
    if(kind==='Record'&&this.peek().kind==='id'&&this.ts[this.pos+1]?.value==='with'){
      base=this.readConstRecordOperand();this.expect('with');
    }
    this.readAggregateFields(kind,name,alias,binder,params,at,true,base);
  }
  readAggregateFields(kind,name,alias,binder,params,at,allowRuntime,base=null,nominal=null,depth=0,budget={left:4096}){
    if(depth>32||--budget.left<0)throw new CompileError('E_SOURCE_LIMIT: Record value nesting limit or tree budget',at);
    const dot=this.peek(),brace=this.ts[this.pos+1];
    const adjacentDot=dot.value==='.'&&dot.line===brace?.line&&dot.col+1===brace.col;
    const explicitDot=kind==='Record'&&adjacentDot&&brace?.value==='{';
    const tupleDot=kind==='Tuple'&&adjacentDot&&brace?.value==='(';
    const tupleBar=kind==='Tuple'&&dot.value==='('&&brace?.value==='|';
    const recordBar=kind==='Record'&&dot.value==='{'&&brace?.value==='|';
    if(recordBar&&(nominal||base))throw new CompileError('E_AGGREGATE_KIND: explicit Record cannot construct nominal or update receiver',dot);
    const explicitTuple=tupleDot||tupleBar;
    if(tupleDot)this.pos++;
    if(explicitDot){
      if(nominal||base)throw new CompileError('E_AGGREGATE_KIND: explicit Record cannot construct nominal or update receiver',dot);
      this.pos++;
    }
    const open=this.peek().value;
    if(kind==='struct')this.expect('{');
    else if(kind==='Record'&&(open==='{'||open==='('))this.pos++;
    else this.expect('(');
    if(tupleBar||recordBar)this.expect('|');
    const close=tupleBar||recordBar?'|':open==='{'?'}':')', fields=new Map(base?.fields), explicit=new Set(), spreadConflicts=new Set();
    let entryCount=0,marker=false;
    const braceMarker=kind==='Record'&&open==='{'&&!explicitDot&&!recordBar&&this.peek().value===':'&&
      ['}',','].includes(this.ts[this.pos+1]?.value);
    if(braceMarker&&base)throw new CompileError('E_RECORD_SPREAD: explicit Record marker cannot update receiver',at);
    if(braceMarker||(kind==='Record'&&open==='('&&this.peek().value===':'&&
       [')',','].includes(this.ts[this.pos+1]?.value))){
      if(nominal)throw new CompileError('E_AGGREGATE_KIND: explicit Record cannot construct nominal receiver',at);
      marker=true;this.pos++;
      if(this.match(',')&&this.peek().value===close)
        throw new CompileError('E_RECORD_FIELD: expected item after Record marker',this.peek());
    }
    if(base&&open!=='{')throw new CompileError('E_RECORD_SPREAD: with requires braces',at);
    if(this.peek().value===close && kind==='Record'&&!allowRuntime&&!base&&!explicitDot&&!marker&&!recordBar)
      throw new CompileError('E_EMPTY_AGGREGATE: untyped empty braces are ambiguous',at);
    if(this.peek().value===close && kind==='struct')
      throw new CompileError('E_EMPTY_AGGREGATE: empty Struct not admitted in scalar profile',at);
    while(this.peek().value!==close){
      if(++entryCount>64)throw new CompileError('aggregate entry limit',this.peek());
      if(kind==='Record'&&open==='{'&&this.match('...')){
        if(depth)throw new CompileError('E_RECORD_SPREAD: nested spread outside static profile',at);
        if(nominal)throw new CompileError('E_RECORD_SUBTYPE_LITERAL: spread into nominal Record not admitted',at);
        const source=this.readConstRecordOperand();
        for(const [key,field] of source.fields){
          if(explicit.has(key))throw new CompileError('E_RECORD_SPREAD: spread overrides explicit field '+key,this.peek());
          if(fields.has(key)){
            if(explicitDot)throw new CompileError('E_DUPLICATE_FIELD: '+key,this.peek());
            spreadConflicts.add(key);
          }
          fields.set(key,field);
          if(fields.size>64)throw new CompileError('aggregate field limit',this.peek());
        }
        if(!this.match(','))break;
        if(this.peek().value===close)break;
        continue;
      }
      if(explicit.size>=64)throw new CompileError('aggregate field limit',this.peek());
      const colonCapture=kind!=='Tuple'&&this.match(':');
      if(depth&&colonCapture&&!braceMarker)throw new CompileError('E_RECORD_CAPTURE: nested lexical capture outside static tree profile',at);
      if(colonCapture&&this.peek().kind!=='id')
        throw new CompileError('E_RECORD_CAPTURE: capture requires a lexical identifier',this.peek());
      const capture=colonCapture||(marker&&this.peek().kind==='id'&&
        [',',close].includes(this.ts[this.pos+1]?.value));
      const quotedField=['string','template'].includes(this.peek().kind);
      const computedField=(explicitDot||marker||recordBar)&&!capture&&this.peek().value==='[';
      let key;
      if(kind==='Tuple')key=String(fields.size);
      else if(computedField){
        const label=this.peek();
        this.expect('[');key=this.readRecordKeyOperand();this.expect(']');
        if(marker&&!braceMarker&&(!isIdentifier(key)||key.length>128||AGGREGATE_RESERVED_WORDS.has(key)||key==='infer'))
          throw new CompileError('E_RECORD_LABEL: invalid static identifier',label);
      }else if(kind==='Record'&&(explicitDot||recordBar)&&quotedField){
        key=this.readRecordKeyLiteral();
      }else if(braceMarker&&quotedField){
        key=this.readRecordKeyLiteral();
      }else if(kind==='Record'&&marker&&quotedField){
        const label=this.peek();
        key=this.readRecordKeyLiteral();
        if(!isIdentifier(key)||key.length>128||AGGREGATE_RESERVED_WORDS.has(key)||key==='infer')
          throw new CompileError('E_RECORD_LABEL: invalid static identifier',label);
      }
      else if(kind==='Record'&&depth&&open==='('){
        if(this.peek().kind!=='string'||!this.peek().value.raw.startsWith('\"'))throw new CompileError('E_RECORD_LABEL: nested parenthesized keys must be quoted',this.peek());
        key=this.readRecordKeyLiteral();
      }
      else if(kind==='Record'&&this.peek().kind==='string'){
        const label=this.peek();
        if(!label.value.raw.startsWith('"'))throw new CompileError('E_RECORD_LABEL: ordinary double-quoted identifier required',label);
        key=this.readStaticPairKey();
        if(!isIdentifier(key)||key.length>128||AGGREGATE_RESERVED_WORDS.has(key)||key==='infer')
          throw new CompileError('E_RECORD_LABEL: invalid static identifier',label);
      }else key=this.aggregateIdentifier();
      if(explicit.has(key)||(explicitDot&&fields.has(key)))throw new CompileError('E_DUPLICATE_FIELD: '+key,this.peek());
      explicit.add(key);spreadConflicts.delete(key);
      let field,pairEntry=false;
      if(capture){
        if(nominal)throw new CompileError('E_RECORD_SUBTYPE_LITERAL: capture into nominal Record not admitted',at);
        // Capture only already resolved compile-time scalar bindings. A
        // parameter is not a compile-time constant; do not invent its value.
        field=this.scalarConsts?.get(key)??(kind==='Record'&&!depth?this.recordCaptureField(key,at):undefined);
        if(!field)throw new CompileError('E_TYPE_INFER_AMBIGUOUS: capture needs a local const scalar or closed constexpr Record',this.peek());
      }else{
        // Record punctuation is independent of its delimiter. Keep nominal
        // Struct field grammar and positional Tuple grammar unchanged.
        if(kind==='Record'){
          if((braceMarker||recordBar)&&(quotedField||computedField)){
            if(!this.match('=')||this.peek().value==='>')throw new CompileError('E_RECORD_FIELD: marked brace string key requires equals',this.peek());
          }else if(open==='('&&!allowRuntime&&!marker){
            if(!this.match(':')&&(quotedField||!this.match('=')))
              throw new CompileError('E_LITERAL_KIND: inferred parenthesized Record requires identifier colon or equals fields',this.peek());
          }else if(this.match(':=')){
            if(explicitDot||recordBar)throw new CompileError('E_LITERAL_KIND: reflective Pair field requires typed lowering',this.peek());
            pairEntry=true;
          }
          else if(!this.match(':'))this.expect('=');
        }else if(kind==='struct')this.expect(':');
        const rhs=this.peek();
        const next=this.ts[this.pos+1];
        if(!depth&&kind==='Record'&&!nominal&&!pairEntry&&rhs.kind==='id'&&[',',close].includes(next?.value)){
          field=this.recordCaptureField(rhs.value,at);
          if(field)this.pos++;
        }
        if(!field&&explicitTuple&&rhs.value==='.'&&[',',close].includes(next?.value)){
          this.pos++;field={type:'unit',value:null};
        }else if(!field&&explicitTuple&&rhs.value==='('&&next?.value==='.'&&this.ts[this.pos+2]?.value===')'){
          this.pos+=3;field={type:'unit',value:null};
        }
        if(!field)field=kind==='Record'&&!nominal&&!pairEntry&&!base
          ?this.readRecordTreeValue(params,allowRuntime,depth,budget):this.readAggregateScalar(params,allowRuntime);
      }
      fields.set(key,field);
      if(fields.size>64)throw new CompileError('aggregate field limit',this.peek());
      if(!this.match(',')){
        // Only a complete inline Pair entry may use a newline separator.
        if(open==='{'&&pairEntry&&this.peek().kind==='id'&&this.peek().line>this.ts[this.pos-1].endLine)continue;
        break;
      }
      if(this.peek().value===close)break;
    }
    // Inferred singleton Tuples require a comma. Explicit Tuple context
    // selects product kind; inferred closed scalar grouping is handled above.
    if(kind==='Tuple'&&!explicitTuple&&!allowRuntime&&fields.size===1&&this.ts[this.pos-1]?.value!==',')
      throw new CompileError('E_TUPLE_ARITY: singleton tuple requires trailing comma',at);
    this.expect(close);if(tupleBar)this.expect(')');if(recordBar)this.expect('}');if(!depth)this.expect(';');
    if(spreadConflicts.size)throw new CompileError('E_RECORD_SPREAD: unresolved spread overlap',at);
    if(depth)return {kind,fields};
    if([...fields.values()].some(f=>f.type==='record'||f.type==='array'||f.type==='tuple')){
      if(nominal||kind!=='Record')throw new CompileError('E_AGGREGATE_KIND: nested Record metadata only in structural Record',at);
      // Existing captured Records retain their stricter constexpr validation.
      this.checkedRecordShape(new Map([...fields].filter(([,field])=>field.type==='record'&&!field.inlineTree)),at);
    }
    const shape={kind,fields:new Map([...fields].map(([k,v])=>[k,this.staticFieldType(v)]))};
    if(alias!==null&&!binder){
      const expected=this.aggregateTypes.get(alias);
      if(expected.kind!==kind)throw new CompileError('E_AGGREGATE_KIND: '+alias,at);
      if(expected.fields.size!==shape.fields.size||
          [...expected.fields].some(([k,v])=>shape.fields.get(k)!==v))
        throw new CompileError('E_TYPE_MISMATCH: '+alias,at);
    }
    if(binder&&alias===name)throw new CompileError('E_DUPLICATE_TYPE: '+alias,at);
    if(binder)this.aggregateTypes.set(alias,shape);
    if(nominal){
      if(fields.size!==nominal.fields.size||[...nominal.fields].some(([key,type])=>fields.get(key)?.type!==type))
        throw new CompileError('E_RECORD_SUBTYPE_SHAPE: expected exact nominal Record fields',at);
      this.aggregateLocals.set(name,{kind:'NominalRecord',fields,nominal});return;
    }
    this.aggregateLocals.set(name,{kind,fields});
  }
  aggregateProjection(){
    const at=this.peek(), aggregate=this.aggregateLocals.get(at.value);
    this.pos++;
    let key;
    if(aggregate.kind==='Tuple'){
      this.expect('[');
      const index=this.peek();
      if(index.kind!=='int'||!/^(0|[1-9][0-9]*)$/.test(index.value))
        throw new CompileError('tuple projection requires a static index',index);
      key=index.value;this.pos++;this.expect(']');
    }else if(aggregate.kind==='Record'&&this.match('[')){
      key=this.readRecordKeyOperand();this.expect(']');
    }else{
      this.expect('.');key=this.aggregateIdentifier();
    }
    if(aggregate.kind==='ScalarMap'){
      if(key==='size'){this.expect('(');this.expect(')');return {...aggregate.mapSize};}
      const method=aggregate.nominal?.methods.get(key);
      if(!method)throw new CompileError('E_MAP_SUBTYPE_METHOD: absent on static receiver',at);
      this.expect('(');const args=[{...aggregate.mapSize}];let count=0;
      if(!this.match(')')){
        do{
          if(count>=method.arity)throw new CompileError('E_MAP_SUBTYPE_ARITY',at);
          args.push(this.expr());count++;
        }while(this.match(','));
        this.expect(')');
      }
      if(count!==method.arity)throw new CompileError('E_MAP_SUBTYPE_ARITY',at);
      return {kind:'call',name:method.target,args};
    }
    if(aggregate.nominal&&this.peek().value==='('){
      const method=aggregate.nominal.methods.get(key);
      if(!method)throw new CompileError('E_RECORD_SUBTYPE_METHOD: unknown method',at);
      this.expect('(');
      const args=method.keys.map(k=>{
        const f=aggregate.fields.get(k);
        return typeof f.value==='bigint'?{kind:'int',n:f.value}:{...f.value};
      });
      let count=0;
      if(!this.match(')')){
        do{
          if(count>=method.arity)throw new CompileError('E_RECORD_SUBTYPE_ARITY: too many arguments',at);
          args.push(this.expr());count++;
        }while(this.match(','));
        this.expect(')');
      }
      if(count!==method.arity)throw new CompileError('E_RECORD_SUBTYPE_ARITY: missing arguments',at);
      return {kind:'call',name:method.target,args};
    }
    let field=aggregate.fields.get(key);
    if(!field)throw new CompileError('E_NO_FIELD: '+key,at);
    if(aggregate.kind==='Tuple'&&field.type==='Pair'){
      this.expect('.');this.expect('value');field=field.payload;
    }
    let depth=0;
    while(field.type==='record'||field.type==='array'||field.type==='tuple'){
      if(++depth>64)throw new CompileError('E_AGGREGATE_DEPTH: recursive projection budget',at);
      if(field.type==='array'||field.type==='tuple'){
        this.expect('[');
        const index=this.peek();
        if(index.kind!=='int'||!/^(0|[1-9][0-9]*)$/.test(index.value))
          throw new CompileError('E_ARRAY_INDEX: aggregate projection requires a static index',index);
        this.pos++;this.expect(']');
        const n=BigInt(index.value);
        const length=field.type==='array'?field.value.length:field.value.fields.size;
        if(n>=BigInt(length))throw new CompileError('E_ARRAY_BOUNDS: static aggregate index outside bounds',index);
        field=field.type==='array'?field.value[Number(n)]:field.value.fields.get(String(n));
      }else{
        if(this.match('[')){key=this.readRecordKeyOperand();this.expect(']');}
        else{this.expect('.');key=this.aggregateIdentifier();}
        field=field.value.fields.get(key);
        if(!field)throw new CompileError('E_NO_FIELD: '+key,at);
      }
    }
    if(field.type!=='int')throw new CompileError('JS scalar aggregate profile supports only int projections',at);
    return typeof field.value==='bigint' ? {kind:'int',n:field.value} : {...field.value};
  }
  exportDeclaration(){
    this.expect('export');this.expect('pub');
    let visibility='public';
    if(this.match('[')){this.expect('pkg');this.expect(']');visibility='package';}
    let kind=null;
    if(this.match('class'))kind='class';
    else if(this.match('fnc'))kind='fnc';
    const name=this.id();this.expect(';');
    return {name,kind,visibility};
  }
  parse(){
    const module=this.peek().value==='define' && this.ts[this.pos+1]?.value==='module';
    let moduleClose='end';
    if(module){
      this.pos++;this.expect('module');
      // One flat name, dotted or not. The closing word matches the opening one.
      const at=this.peek(),name=[this.id()];while(this.match('.'))name.push(this.id());
      if(name.length>MAX_MODULE_COMPONENTS)throw new CompileError('E_SOURCE_LIMIT: module name exceeds eight components',at,'E_SOURCE_LIMIT');
      const reserved=name.find(reservedModuleWord);
      if(reserved)throw new CompileError(`E_RESERVED: '${reserved}' is a reserved word and cannot be used in a module name`,at,'E_RESERVED');
      if(this.match('{'))moduleClose='}';else this.match('as');
    }
    const functions=[],exports=[];
    // Preserve module-local type exemplars without changing export/root rules.
    this.aggregateTypes=new Map();this.aggregateLocals=new Map();this.scalarConsts=null;
    const nominalAhead=()=>this.peek().value==='define'&&(this.ts[this.pos+1]?.value==='record'||isBoundedMapHeader(this.ts,this.pos+1,new Set([...this.nominalRecords].filter(([,d])=>d.kind==='map').map(([name])=>name))));
    if(!module&&nominalAhead()){
      // Compiler-generated scalar names are never source-addressable.
      if(this.ts.some(t=>t.kind==='id'&&t.value.startsWith('_atto_record_')))
        throw new CompileError('E_RECORD_SUBTYPE_NAME: reserved internal name',this.peek());
      while(nominalAhead()){
        if(this.ts[this.pos+1].value==='record')this.nominalRecordDeclaration();else this.nominalMapDeclaration();
      }
    }
    while(this.peek().value==='const'&&['Record','Tuple','struct'].includes(this.ts[this.pos+1]?.value)){
      if(this.ts[this.pos+1].value==='struct'||this.ts[this.pos+2]?.value!=='<')
        throw new CompileError('E_MODULE_AGGREGATE_INFER_UNSUPPORTED: expected named Record or Tuple',this.peek());
      this.aggregateConst([]);
    }
    const moduleTypes=this.aggregateTypes,moduleLocals=this.aggregateLocals;
    if(this.nominalRecords.size&&moduleTypes.size)throw new CompileError('E_RECORD_SUBTYPE_PROFILE: module aggregate aliases not admitted',this.peek());
    while(this.peek().kind!=='eof'&&!(module&&this.peek().value===moduleClose)){
      if(this.peek().value==='export'){
        if(module)throw new CompileError('file export requires file-root scope',this.peek());
        if(exports.length>=1024)throw new CompileError('file export budget',this.peek());
        exports.push(this.exportDeclaration());continue;
      }
      if(functions.length>=512)throw new CompileError('function limit',this.peek());
      const markers=new Map();
      while(this.match('@')){
        const token=this.peek(), marker=this.id();
        if(!['noalloc','nocopy'].includes(marker)||markers.has(marker))
          throw new CompileError('E_ANNOTATION: unknown or duplicate guarantee',token);
        markers.set(marker,token);
      }
      // Accept only one define and one pub, in either canonical order.
      // Deliberately do not admit pub define module in this scalar subset.
      let visibility=null, defined=false;
      while(['pub','private','define'].includes(this.peek().value)) {
        if(this.match('define')) { if(defined)throw new CompileError('duplicate define modifier',this.peek());defined=true; }
        else { if(visibility!==null)throw new CompileError('conflicting visibility modifier',this.peek());visibility=this.peek().value;this.pos++; }
      }
      const pub=visibility==='pub', writtenPrivate=visibility==='private';
      // Contextual negative suspension marker: only the named scalar callable
      // header admits it. Do not reserve or rewrite ordinary identifiers.
      if (['nos','nosusp'].includes(this.peek().value) &&
          ['fnc','routine'].includes(this.ts[this.pos+1]?.value)) this.pos++;
      const at=this.peek();
      const abbreviated=(at.value==='int' && ['<-','•'].includes(this.ts[this.pos+1]?.value)) || at.value==='<';
      if(markers.size && at.value!=='fnc' && !abbreviated)
        throw new CompileError('E_ANNOTATION: guarantee requires named callable',at);
      if(!abbreviated&&!this.match('fnc')&&!this.match('routine'))throw new CompileError('unsupported declaration',at);
      const returnFirst=this.peek().value==='int' && ['•','<-'].includes(this.ts[this.pos+1]?.value);
      if(returnFirst){this.expect('int');this.pos++;}
      const angleReturn=!returnFirst&&this.match('<');
      if(angleReturn){this.expect('int');this.expect('>');if(!this.match('<-'))this.match('•');}
      const name=this.id();if(moduleLocals.has(name)||this.nominalRecords.has(name))throw new CompileError('duplicate module binding '+name,at);
      this.expect('(');const params=[];
      if(!this.match(')')){
        do{if(params.length>=128)throw new CompileError('parameter limit');const v=this.intParameter(this.id);if(params.includes(v)||this.nominalRecords.has(v))throw new CompileError('duplicate parameter '+v);params.push(v);}while(this.match(','));
        this.expect(')');
      }
      // The bootstrap parser only supports int functions with a single
      // return expression. Support canonical arrow/end spellings without
      // pretending to support arbitrary statement bodies or async functions.
      let arrow=false;
      if((angleReturn||returnFirst)&&[':', '->'].includes(this.peek().value))
        throw new CompileError('E_RETURN_ANNOTATION: duplicate return type',this.peek());
      if(!returnFirst&&!angleReturn){
        arrow=this.match('->');
        if(!arrow)this.expect(':');
        this.expect('int');
        if(!arrow)arrow=this.match('->');
      }
      const braced=this.match('{');
      if(!braced&&!arrow)throw new CompileError('expected { for colon function body',this.peek());
      if(!braced){if(!this.match('as'))this.match('::');}
      this.aggregateTypes=new Map(moduleTypes);this.aggregateLocals=new Map(moduleLocals);
      for(const param of params)this.aggregateLocals.delete(param);
      this.scalarConsts=new Map();
      while(this.peek().value==='const')this.localConst(params);
      this.expect('return');
      const body=this.expr();this.expect(';');this.expect(braced?'}':'end');
      functions.push({name,params,body,pub,...(writtenPrivate?{writtenPrivate:true}:{})});
      for(const [marker,token] of markers)this.guarantees.push({marker,token,slot:functions.length-1});
    }
    if(module)this.expect(moduleClose);
    if(this.peek().kind!=='eof')throw new CompileError('trailing tokens',this.peek());
    if(!functions.length)throw new CompileError('no functions');
    const resolved=new Map();
    for(const entry of exports){
      if(entry.kind!==null&&entry.kind!=='fnc')
        throw new CompileError('export kind mismatch '+entry.name);
      const family=functions.filter(f=>f.name===entry.name);
      if(!family.length)throw new CompileError('unbound export '+entry.name);
      if(family.some(f=>f.writtenPrivate))throw new CompileError('explicit private declaration cannot be exported: '+entry.name);
      if(entry.visibility==='package'&&family.some(f=>f.pub))
        throw new CompileError('package export conflicts with public declaration '+entry.name);
      const prior=resolved.get(entry.name);
      if(prior&&prior.visibility!==entry.visibility)throw new CompileError('conflicting export visibility '+entry.name);
      if(!prior)resolved.set(entry.name,{visibility:entry.visibility,family});
    }
    for(const entry of resolved.values())if(entry.visibility==='public')entry.family.forEach(f=>{f.pub=true;});
    return [...functions,...this.recordMethods];
  }
  expr(min=0){
    if(++this.depth>256)throw new CompileError('expression nesting limit',this.peek());
    try{
      let left=this.primary();
      while(true){
        const op=this.peek().value;
        if(op==='/')throw new CompileError('unsupported operator '+op,this.peek());
        const prec=op==='*'?20:op==='+'||op==='-'?10:-1;
        if(prec<min)break;
        this.pos++;left={kind:'binary',op,left,right:this.expr(prec+1)};
      }
      return left;
    }finally{this.depth--;}
  }
  productProjection(){
    const at=this.peek(), pair=at.value==='Pair';
    this.pos+=3;
    if(this.match('<')){
      if(pair && this.match('string')){this.expect(',');this.expect('int');}
      else{
        this.expect('int');
        if(pair && this.peek().value===',')
          throw new CompileError('E_PAIR_KEY_TYPE: Pair first generic argument must be string',this.peek());
        if(!pair){this.expect(',');this.expect('int');}
      }
      this.expect('>');
    }
    this.expect('(');
    let first;
    if(pair){
      const key=this.peek();
      if(key.kind!=='string')throw new CompileError('E_PAIR_KEY_TYPE: Pair requires a string key',key);
      // Lexer validates quoted source syntax. Only plain static keys are
      // admitted here: no interpolation, escaped or allocated runtime values.
      const raw=key.value.raw.slice(1,-1);
      if(!/^[\x20-\x7e]*$/.test(raw) || /[\\$]/.test(raw))
        throw new CompileError('E_PAIR_KEY_UNSUPPORTED: scalar projection requires plain static string',key);
      this.pos++;
    }else first=this.expr();
    this.expect(',');
    // Pair's proven static key has no effects. Entry must evaluate both
    // scalar expressions exactly once, in source order, even if one is discarded.
    const second=this.expr();
    this.expect(')');
    if(!this.match('.'))throw new CompileError('E_PRODUCT_ESCAPE_UNSUPPORTED: owned product ABI unavailable',at);
    const field=this.id();
    if(pair && field==='second')return second;
    if(!pair && (field==='key'||field==='value')){
      // Preserve the old literal-only byte output. No dynamic operand is folded.
      if(first.kind==='int'&&second.kind==='int')return field==='key'?first:second;
      return {kind:'entryProjection',field,first,second};
    }
    throw new CompileError('E_PRODUCT_PROJECTION_UNSUPPORTED: incompatible or non-scalar member',at);
  }
  primary(){
    const t=this.peek();
    if(this.recordMethodBody){
      if(t.kind==='id'&&this.recordMethodBody.has(t.value)){
        this.pos++;
        if(this.peek().value==='('||this.peek().value==='.')throw new CompileError('E_RECORD_SUBTYPE_BODY: scalar parameter is not callable or a receiver',t);
        return {kind:'var',name:t.value};
      }
      if(!(t.kind==='int'||(t.kind==='sym'&&['+','-','('].includes(t.value))||(t.kind==='id'&&t.value==='self')))
        throw new CompileError('E_RECORD_SUBTYPE_BODY: only self fields, integer parameters and arithmetic admitted',t);
    }
    if(t.kind==='id' && t.value==='spawn' && this.ts[this.pos+1]?.kind==='id')
      throw new CompileError('E_SPAWN_OPTIONS_UNSUPPORTED: actor spawn requires typed initialization, resource admission and runtime lowering',t);
    if(productFactoryAt(this.ts,this.pos))return this.productProjection();
    if(this.match('-')){
      // The absolute magnitude 2^63 is legal only as a negated literal.
      // All other positive literals must remain within signed i64.
      const next=this.peek();
      if(next.kind==='int' && BigInt(next.value.replaceAll('_',''))===(1n<<63n)){
        this.pos++;return {kind:'int',n:-(1n<<63n)};
      }
      return {kind:'neg',inner:this.expr(30)};
    }
    if(this.match('+'))return this.expr(30);
    if(this.match('(')){const v=this.expr();this.expect(')');return v;}
    if(t.kind==='int'){this.pos++;const n=BigInt(t.value.replaceAll('_',''));if(n>I64_MAX)throw new CompileError('positive int outside signed i64',t);return {kind:'int',n};}
    if(t.kind==='string'||t.kind==='template')
      throw new CompileError('quoted strings and template interpolation require typed String lowering; unsupported in JS scalar-v1',t);
    if(t.kind==='id' && t.value==='rt'){
      this.pos++;
      const op=this.peek();
      if(op.kind!=='id')throw new CompileError('expected runtime operation after rt',op);
      if(['ref','unref','deref','raw'].includes(op.value))
        throw new CompileError('pointer-style runtime operation rt '+op.value+' is not valid Oreslang source',op);
      if(op.value==='mut' && this.ts[this.pos+1]?.value!=='borrow')
        throw new CompileError("'rt mut' only supports borrowing; use 'rt mut borrow value'",op);
      throw new CompileError('runtime ownership operation requires typed lowering in the JS scalar backend',op);
    }
    if(t.kind==='id'&&t.value==='Integer'&&this.ts[this.pos+1]?.value==='.'){
      // Named integer operations replace the reserved %, ^ and ^^ operators.
      this.pos+=2;
      const name=this.peek();
      const ops={rem:'%',mod:'mod',bit_xor:'^'};
      if(name.kind!=='id'||!Object.hasOwn(ops,name.value))throw new CompileError('Integer.'+name.value+' is unsupported; use Integer.rem, Integer.mod or Integer.bit_xor',name);
      this.pos++;this.expect('(');const left=this.expr();this.expect(',');const right=this.expr();this.expect(')');
      return {kind:'binary',op:ops[name.value],left,right};
    }
    if(t.kind==='id'&&this.scalarConsts?.has(t.value)){
      const scalar=this.scalarConsts.get(t.value);this.pos++;
      if(scalar.type!=='int')throw new CompileError('JS scalar profile supports only int reads',t);
      return {kind:'int',n:scalar.value};
    }
    if(t.kind==='id'&&this.aggregateLocals?.has(t.value))return this.aggregateProjection();
    if(t.kind==='id'){
      this.pos++;
      if(this.match('(')){
        const args=[];
        if(!this.match(')')){
          do{
            if(args.length>=128)throw new CompileError('argument limit');
            const label=this.peek(), sep=this.ts[this.pos+1];
            // The scalar lexer emits == as separate tokens; never admit
            // the first half as a label. Pair := is a separate token.
            if(label.kind==='id' && sep?.kind==='sym' && [':','='].includes(sep.value)
              && !(sep.value==='=' && this.ts[this.pos+2]?.value==='=')){
              this.pos+=2;
              args.push({kind:'namedArg',name:label.value,value:this.expr()});
            }else args.push(this.expr());
          }while(this.match(','));
          this.expect(')');
        }
        return {kind:'call',name:t.value,args};
      }
      return {kind:'var',name:t.value};
    }
    throw new CompileError('unexpected '+t.value,t);
  }
}
// The isolated parser is a bootstrap adapter. Future language frontends
// should produce this versioned IR instead of duplicating parser semantics.

// Closed, nonescaping immutable i64 slots only. This accepts canonical lexer
// tokens, not source substrings, and uses checked arithmetic before promotion.
function lowerReusableSlot(tokens,source) {
  let at=0;
  const bad=()=>{throw new CompileError('E_POINTER_SLOT_PROFILE: invalid closed reusable scalar slot',tokens[Math.min(at,tokens.length-1)]);};
  const is=(kind,value)=>tokens[at]?.kind===kind && tokens[at]?.value===value;
  const need=(kind,value)=>{if(!is(kind,value))bad();return tokens[at++];};
  const word=v=>need('id',v), sym=v=>need('sym',v);
  const reserved=new Set('main int RawPointer Pointer pub fnc let mut val return ref deref unref null true false to empty await suspends rt if else end actor class struct define new copy borrow drop take share freeze weak pin while for task select defer recover throw raise panic trap import export from as use namespace module const unsafe'.split(' '));
  const name=()=>{const t=tokens[at];if(t?.kind!=='id'||!/^[a-z_][a-z0-9_]{0,95}$/.test(t.value)||reserved.has(t.value))bad();at++;return t.value;};
  const number=()=>{const t=tokens[at];if(t?.kind!=='int'||!/^[0-9]+$/.test(t.value))bad();const n=BigInt(t.value);if(n>I64_MAX)bad();at++;return n;};
  const op=v=>{const a=word(v),b=sym('!');if(a.line!==b.line||b.col!==a.col+v.length||!/[ \t\r\n\v\f]/.test(source[b.offset+1]??''))bad();};
  word('pub');word('fnc');word('main');sym('(');sym(')');sym(':');word('int');sym('{');word('let');
  const owners=new Map(),values=new Map();
  while(!is('id','mut')){
    if(owners.size>=16)bad();
    const n=name();sym(':');word('int');sym('=');const v=number();sym(';');
    if(values.has(n))bad();owners.set(n,v);values.set(n,v);word('let');
  }
  word('mut');word('RawPointer');sym('<');word('int');sym('>');const slot=name();
  if(values.has(slot))bad();sym('=');word('RawPointer');sym('.');word('empty');sym('<');word('int');sym('>');sym('(');sym(')');sym(';');
  let bound,ops=0;
  while(!is('id','return')){
    if(++ops>32)bad();
    if(is('id','ref')){
      op('ref');word(slot);word('to');const n=name();if(bound!==undefined||!owners.has(n))bad();bound=n;
    }else if(is('id','val')){
      word('val');const n=name();sym('=');op('deref');word(slot);
      if(bound===undefined||n===slot||values.has(n))bad();values.set(n,owners.get(bound));
    }else if(is('id','unref')){
      op('unref');word(slot);if(bound===undefined)bad();bound=undefined;
    }else bad();
    sym(';');
  }
  if(bound!==undefined)bad();word('return');
  const term=()=>{if(tokens[at]?.kind==='int')return number();const n=name();if(!values.has(n))bad();return values.get(n);};
  let result=term(),terms=1;
  while(is('sym','+')||is('sym','-')){
    if(++terms>32)bad();const add=is('sym','+');at++;const rhs=term();
    result=add?result+rhs:result-rhs;
    if(result<-(1n<<63n)||result>I64_MAX)bad();
  }
  sym(';');sym('}');need('eof','<eof>');
  // Numeric data only: the ordinary scalar IR validator still owns emission.
  const literal=result===-(1n<<63n)?'(-9223372036854775807 - 1)':String(result);
  return 'pub fnc main(): int { return '+literal+'; }';
}

function checkedSourceTokens(source, allowLambdaPairs = false) {
  const {tokens,ownershipBang}=lex(source, allowLambdaPairs);
  // Removed pseudo-operation: reject the actual token pair, even in dead code.
  for(let i=0;i+1<tokens.length;i++) {
    const a=tokens[i],b=tokens[i+1];
    if(a.kind==='id'&&a.value==='rt'&&b.kind==='id'&&b.value==='fail')
      throw new CompileError(E_REMOVED_RT_FAIL + ': use typed throw! or raise!',a, E_REMOVED_RT_FAIL);
  }
  // Reject affine Future violations at the compiler core boundary before IR.
  // Valid Future code still cannot execute in the scalar-only JS backend.
  preflightCoreFutureOwnership(tokens,(code,message,token)=>{throw new CompileError(code+': '+message,token);});
  if(ownershipBang)
    throw new CompileError('OWNERSHIP_BANG_BACKEND_UNSUPPORTED: checked JS ownership lowering required',ownershipBang);
  rejectExecutionDomains(tokens,(message,token)=>{throw new CompileError(message,token);});
  rejectUnsupportedHttpActors(tokens,(message,token)=>{throw new CompileError(message,token);});
  rejectSingletonDeclarations(tokens);
  rejectUnloweredInvertedClasses(tokens);
  rejectUnloweredActorHeap(tokens);
  rejectUnsupportedSelect(tokens);
  rejectAmbiguousProductFactories(tokens);
  return tokens;
}
// Match only the typed scalar local signature admitted by int-const-lambda-v1.
// The lexer already canonicalizes all four may-suspend spellings.
function ordinaryScalarSlot(tokens, marker) {
  let i=marker-1;
  function take(value) {
    if (tokens[i]?.value !== value) return false;
    i--;
    return true;
  }
  if (!take('=') || !take('int') || !take('->') || !take(')')) return false;
  if (!take('(')) {
    do {
      if (!take('int') && !take('bool')) return false;
    } while (take(','));
    if (!take('(')) return false;
  }
  if (!take('fnc') || !take(':') || tokens[i]?.kind!=='id') return false;
  return ['const','val'].includes(tokens[i-1]?.value);
}

function rejectSuspension(tokens) {
  // Diagnose repeated or conflicting color tokens before the existing
  // scalar-only positive-effect rejection. Require a named callable
  // introducer immediately after the marker run; do not rewrite tokens.
  const colors=new Set(['nos','nosusp','suspends']);
  for(let i=0;i<tokens.length;i++){
    if(tokens[i].kind!=='id'||!colors.has(tokens[i].value))continue;
    let j=i;
    while(tokens[j]?.kind==='id'&&colors.has(tokens[j].value))j++;
    if(j-i>1&&['fnc','routine'].includes(tokens[j]?.value))
      throw new CompileError('E_DUPLICATE_EFFECT: conflicting or duplicate suspension markers',tokens[i+1]);
    i=j-1;
  }
  for (let i=0; i<tokens.length; i++) {
    const t=tokens[i];
    if (t.kind==='id' && t.value==='suspends' && tokens[i+1]?.value==='|' &&
        ordinaryScalarSlot(tokens,i))
      throw new CompileError('E_CALLBACK_EFFECT: expected non-suspending fnc, received suspends lambda',t);
  }
  // Preserve the existing scalar effect-admission decision.
  const suspension=tokens.find(t=>t.kind==='id'&&t.value==='suspends');
  if(suspension)throw new CompileError('E_SUSPENDS_UNSUPPORTED: scalar-v1 has no callable continuation lowering',suspension);
}
// Only proven scalar moves and resolved direct calls qualify. Follow each
// edge once, including nested argument expressions. The scalar IR validator
// has already rejected unknown targets, malformed slots and eager cycles.
function verifyScalarCopyEffects(functions,guarantees) {
  const queue=[], via=new Map();
  function enqueue(slot,parent,token) {
    if (via.has(slot)) return;
    via.set(slot,{parent,token});
    queue.push(slot);
  }
  for (const {marker,slot,token} of guarantees)
    if (marker==='nocopy') enqueue(slot,null,token);
  for (let i=0;i<queue.length;i++) {
    const slot=queue[i], {token}=via.get(slot);
    const work=[functions[slot].body];
    while (work.length) {
      const e=work.pop();
      if (e.kind==='int'||e.kind==='param') continue;
      if (e.kind==='call') {
        enqueue(e.target,slot,token);
        for(const arg of e.args) work.push(arg);
        continue;
      }
      const path=[];
      for(let j=slot;j!==null;j=via.get(j).parent) path.push(functions[j].name);
      throw new CompileError('E_NOCOPY: unproven payload-copy effects in '+path.reverse().join(' -> '),token);
    }
  }
}

export function compileToIR(source) {
  const tokens=checkedSourceTokens(source);
  if(tokens.some(t=>t.kind==='id'&&t.value==='RawPointer'))
    return compileToIR(lowerReusableSlot(tokens,source));
  rejectSuspension(tokens);
  const parser=new Parser(tokens);
  const parsed=parser.parse();
  try {
    const ir=createScalarIR(parsed);
    // A JS engine's BigInt storage and allocation behavior are not statically
    // controlled by this ESM backend. Never silently accept @noalloc.
    const allocation=parser.guarantees.find(x=>x.marker==='noalloc');
    if(allocation)throw new CompileError('E_NOALLOC: JS engine allocation effects are unverified',allocation.token);
    verifyScalarCopyEffects(ir.functions,parser.guarantees);
    return ir;
  } catch (error) {
    // Keep the source frontend's stable diagnostics while preserving
    // strict "scalar IR" diagnostics for direct compileIR callers.
    if(error?.name==='ScalarIRError' && typeof error.message==='string' &&
       error.message.startsWith('error: scalar IR: ')) {
      const mapped = new CompileError(error.message.slice('error: scalar IR: '.length));
      if(error instanceof UnresolvedScalarName) mapped.unresolvedName=error.fact;
      throw mapped;
    }
    throw error;
  }
}
export function compileIR(input) {
  return emitValidated(input,new Map()).code;
}
// Canonical checked IR includes exact function slots and call target indices.
// Full source and IR validation precede reuse; exports are rebuilt every time.
// Metered and trusted emission have distinct memo keys; trusted output is unchanged.
export function compileIRUntrusted(input) {
  return emitValidated(input,new Map(),true).code;
}
function emitValidated(input,prior,metered=false,relocatable=false) {
  const ir = validateScalarIR(input);
  const next=new Map();let emitted=0,reused=0;
  const fns = ir.functions;
  let occurrence=0;
  // Explicit preorder of validated expressions; independent of object key order.
  function templateShape(e,slots){
    switch(e.kind){
      case 'int':return ['int',e.value];
      case 'param':return ['param',e.index];
      case 'neg':return ['neg',templateShape(e.inner,slots)];
      case 'binary':return ['binary',e.op,templateShape(e.left,slots),templateShape(e.right,slots)];
      case 'entryProjection':return ['entryProjection',e.field,templateShape(e.first,slots),templateShape(e.second,slots)];
      case 'call':{slots.push(e.target);return ['call',e.args.map(a=>templateShape(a,slots))];}
      default:throw new CompileError('invalid scalar relocation expression');
    }
  }
  function lower(e, depth = 0) {
    if (depth > 384) throw new CompileError('expression depth limit during lowering');
    if (e.kind === 'int') return e.value + 'n';
    if (e.kind === 'param') return '_p' + e.index;
    if (e.kind === 'neg') return 'BigInt.asIntN(64,-(' + lower(e.inner, depth+1) + '))';
    if (e.kind === 'binary') {
      // Inline so programs without Integer.mod keep byte-identical output.
      if (e.op === 'mod')
        return '((a,b)=>{if(b===0n)throw new RangeError("ORES_I64_DIVISION_BY_ZERO: checked signed 64-bit remainder by zero");const r=a%b;return r<0n?BigInt.asIntN(64,b>0n?r+b:r-b):r;})(' +
          lower(e.left, depth+1) + ',' + lower(e.right, depth+1) + ')';
      return 'BigInt.asIntN(64,(' + lower(e.left, depth+1) + ')' + e.op + '(' +
        lower(e.right, depth+1) + '))';
    }
    if (e.kind === 'entryProjection') {
      // Argument evaluation is eager and left-to-right, with no mutable
      // aggregate object or host property lookup. Both expressions lower once.
      return '((a,b)=>'+(e.field==='key'?'a':'b')+')('+
        lower(e.first, depth+1)+','+lower(e.second, depth+1)+')';
    }
    if (e.kind === 'call') {
      return '_f' + (relocatable?'@'+(++occurrence)+'@':e.target) + '(' + e.args.map(arg => lower(arg, depth+1)).join(',') + ')';
    }
    throw new CompileError('invalid IR expression');
  }
  const out = [
    '// Oreslang JS scalar subset. Signed i64 wrapping is PROVISIONAL, not proven Java parity.',
    'function _int(v){if(typeof v!=="bigint"||v<-(1n<<63n)||v>(1n<<63n)-1n)throw new TypeError("Oreslang int requires a signed i64 BigInt");return v;}',
  ];
  if(metered) out.push(...ENTRY_METERING_PRELUDE);
  fns.forEach((f,i) => {
    const slots=[i];
    const key=JSON.stringify(relocatable?['scalar-reloc-v1',metered,f.params.length,templateShape(f.body,slots)]:[metered,i,f]);
    let template=prior.get(key);
    if(template===undefined){
      occurrence=0;
      const params=f.params.map((_,j)=>'_p'+j);
      template=['function _f'+(relocatable?'@0@':i)+'('+params.join(',')+'){',...(metered?['_cooperate();']:[]),...params.map(p=>'_int('+p+');'),'return '+lower(f.body)+';','}'].join('\n');
      emitted++;
    }else reused++;
    let body=template;
    if(relocatable){
      let cursor=0;
      body=template.replace(/@(\d+)@/g,(_,id)=>{
        if(id!==String(cursor)||cursor>=slots.length)throw new CompileError('invalid scalar relocation template');
        return String(slots[cursor++]);
      });
      if(cursor!==slots.length||body.includes('@'))throw new CompileError('incomplete scalar relocation template');
    }
    next.set(key,template);out.push(body);
  });
  // String-literal export names prevent ECMAScript keyword collisions.
  fns.forEach((f,i) => {
    if (f.pub) out.push('export { _f' + i + ' as ' + JSON.stringify(f.name) + ' };');
  });
  return {code:out.join('\n')+'\n',next,emitted,reused};
}
/** One previous validated scalar module. No persisted cache or skipped type checking.
 * Budget covers UTF-8 key/template payload, not JS heap or temporary output. */
export class IncrementalSession {
  #memo=new Map();
  #budget;
  #retainedBytes=0;
  constructor(byteBudget=4*1024*1024){
    if(!Number.isSafeInteger(byteBudget)||byteBudget<0||byteBudget>4*1024*1024)
      throw new CompileError('invalid incremental byte budget');
    this.#budget=byteBudget;
  }
  get retainedBytes(){return this.#retainedBytes;}
  build(source,{cold=false,relocatable=false}={}){
    if(typeof cold!=='boolean')throw new CompileError('invalid cold build mode');
    if(typeof relocatable!=='boolean')throw new CompileError('invalid relocation mode');
    const result=emitValidated(compileToIR(source),cold?new Map():this.#memo,false,relocatable);
    const encoder=new TextEncoder();
    let retained=0;
    for(const [key,template] of result.next){
      const k=encoder.encode(key).length, v=encoder.encode(template).length;
      if(k>this.#budget-retained||v>this.#budget-retained-k){
        // A successful over-budget build may return its output, but no
        // partial next generation is eligible for reuse.
        this.#memo=new Map();
        this.#retainedBytes=0;
        return {code:result.code,emitted:result.emitted,reused:result.reused};
      }
      retained+=k+v;
    }
    this.#memo=result.next;
    this.#retainedBytes=retained;
    return {code:result.code,emitted:result.emitted,reused:result.reused};
  }
}
import {emitOpaqueNewtypes} from './opaque-newtype-emitter.mjs';

function compileNominalTokens(tokens) {
  rejectSuspension(tokens);
  try {
    return emitOpaqueNewtypes(tokens, AGGREGATE_RESERVED_WORDS);
  } catch (error) {
    if (!(error instanceof SyntaxError) || !error.code) throw error;
    throw Object.assign(new CompileError(error.message, tokens[error.index]), {code:error.code});
  }
}
export function compileOpaqueNewtypes(source) {
  return compileNominalTokens(checkedSourceTokens(source));
}

export function compile(source) {
  if (typeof source === "string" && source.includes("Signal")) {
    const ts = checkedSourceTokens(source, true);
    if (ts.some((t,i) => t.value === "Signal" && ts[i-1]?.value === "=" && ts[i+1]?.value === "<"))
      return emitReactiveInt(ts, CompileError, AGGREGATE_RESERVED_WORDS);
  }
  // Match real declarations only. Keep scalar IR and untrusted entry points
  // closed until they can represent and meter nominal Result operations.
  if (typeof source === 'string' && source.includes('newtype')) {
    const ts = checkedSourceTokens(source, true);
    if (ts[0]?.kind === 'id' && ts[0].value === 'define' &&
        ts[1]?.kind === 'id' && ts[1].value === 'newtype')
      return compileNominalTokens(ts);
  }
  // Never reinterpret an unsupported lambda as a scalar expression. The
  // dedicated closed-call v1 profile is validated before any JS emission;
  // all other | source remains fail-closed until typed closure lowering.
  // A const fnc without pipes still needs the dedicated parser so it
  // produces an E_SYNTAX denial, never an accidental legacy scalar fallback.
  // Also detect legacy anonymous fnc(...) and parenthesized (...) ->
  // lambda heads. Inspect lexer tokens, not matches inside quoted source or
  // comments, before imposing the canonical E_SYNTAX diagnostic.
  const possibleLegacyHead = typeof source === 'string' &&
    (/\bfnc\s*\(/.test(source) ||
      /\bfnc\s+[A-Za-z_]\w*\s*=/.test(source) ||
      /=\s*\(\s*(?:int|bool)\s+[A-Za-z_]\w*\s*\)\s*(?:->|:)/.test(source));
  if (typeof source === 'string' &&
      (source.includes('|') || source.includes('•') || /\bconst\s+fnc\b/.test(source) || possibleLegacyHead)) {
    const tokens = checkedSourceTokens(source, true);
    const hasConstFnc = tokens.some((t, i) =>
      t.value === 'const' && tokens[i + 1]?.value === 'fnc');
    const hasMarkedFnc = tokens.some((t, i) =>
      t.kind === 'id' && t.value === 'fnc' && tokens[i+1]?.kind === 'id' && tokens[i+2]?.value === '=');
    const hasUnpipedAnonymous = tokens.some((t, i) =>
      t.value === '=' && (
        (tokens[i + 1]?.value === 'fnc' && tokens[i + 2]?.value === '(') ||
        (tokens[i + 1]?.value === '(' && tokens[i + 2]?.kind === 'id' &&
          tokens[i + 3]?.kind === 'id' && tokens[i + 4]?.value === ')' &&
          ['->', ':'].includes(tokens[i + 5]?.value))
      ));
    // A bare bar is not evidence of a callable binding: actor state leases,
    // conditions and unrelated pipe syntax must retain ordinary admission and
    // diagnostics. Only the bounded const-lambda declaration opts into this
    // profile. Token matching deliberately excludes comment/string contents.
    const hasVoidLambda = tokens.some((t, i) =>
      t.kind === 'id' && t.value === 'const' &&
      tokens[i + 1]?.kind === 'id' &&
      tokens[i + 2]?.value === '=' &&
      tokens[i + 3]?.value === '|');
    // Plain const has historically selected the void profile. Route only
    // explicit int result annotations to the closed scalar int emitter.
    const hasPlainIntLambda = tokens.some((t, i) => {
      if (t.kind !== 'id' || t.value !== 'const' ||
          tokens[i + 1]?.kind !== 'id' || tokens[i + 2]?.value !== '=' ||
          tokens[i + 3]?.kind !== 'sym' || tokens[i + 3]?.value !== '|') return false;
      // The scalar emitter has at most eight parameters. Limit lookahead
      // independently; the real parser still checks names, arity and syntax.
      const end = Math.min(i + 40, tokens.length);
      for (let j = i + 4; j < end; j++) {
        if (tokens[j].kind !== 'sym' || tokens[j].value !== '|') continue;
        const a = tokens[j + 1]?.value, b = tokens[j + 2]?.value;
        const c = tokens[j + 3]?.value, d = tokens[j + 4]?.value;
        const leading = ((a === ':' || a === '=>') && b === 'int') ||
          (a === '(' && (b === ':' || b === '=>') && c === 'int' && d === ')') ||
          (a === '->' && ((b === 'int' && c === '{') ||
            (b === '<' && c === 'int' && d === '>') ||
            (b === '(' && c === 'int' && d === ')')));
        if (leading || a !== '->') return leading;
        // Only inspect the bounded body of this declaration, never a
        // subsequent statement. Dispatch is a hint; the emitter validates
        // every token and rejects captures, duplicate contracts and bad types.
        let k = j + 2;
        const bound = Math.min(k + 24, tokens.length);
        if (tokens[k]?.kind === 'sym' && tokens[k]?.value === '{') {
          k++;
          while (k < bound && tokens[k]?.value !== ';' &&
                 tokens[k]?.value !== '}' && tokens[k]?.value !== '{') k++;
          if (tokens[k]?.value !== ';' || tokens[k+1]?.value !== '}') return false;
          k += 2;
        } else {
          while (k < bound && !['as',';','{','}'].includes(tokens[k]?.value)) k++;
        }
        return k < bound && tokens[k]?.kind === 'id' && tokens[k]?.value === 'as' &&
          tokens[k+1]?.kind === 'sym' && tokens[k+1]?.value === '<' &&
          tokens[k+2]?.kind === 'id' && tokens[k+2]?.value === 'int' &&
          tokens[k+3]?.kind === 'sym' && tokens[k+3]?.value === '>';
      }
      return false;
    });
    const hasTypedLocalCallable = tokens.some((t, i) =>
      t.kind === 'id' && (t.value === 'val' || t.value === 'const') &&
      tokens[i + 1]?.kind === 'id' &&
      tokens[i + 2]?.value === ':' &&
      tokens[i + 3]?.value === 'fnc' &&
      tokens[i + 4]?.value === '(');
    const hasLeadingResult = tokens.some((token, i) =>
      token.kind === 'id' && token.value === 'const' &&
      tokens[i + 1]?.kind === 'id' && tokens[i + 2]?.value === '=' &&
      ((tokens[i + 3]?.value === '<' && tokens[i + 4]?.kind === 'id' &&
        tokens[i + 5]?.value === '>' && tokens[i + 6]?.value === '|') ||
       (tokens[i + 3]?.kind === 'id' && tokens[i + 4]?.value === '•')));
    if (hasVoidLambda || hasConstFnc || hasMarkedFnc || hasUnpipedAnonymous || hasTypedLocalCallable || hasLeadingResult) {
      // This trusted closed profile has no untrusted, IR, incremental, raw
      // pointer or effect lowering. Refuse these inputs before direct emission.
      rejectSuspension(tokens);
      if(tokens.some(t=>t.kind==='id'&&t.value==='RawPointer'))
        throw new CompileError('raw pointer lowering unavailable in direct lambda profile');
      return hasConstFnc || hasMarkedFnc || hasUnpipedAnonymous || hasTypedLocalCallable || hasPlainIntLambda || hasLeadingResult
        ? compileIntConstLambdaDirect(tokens)
        : compileVoidLambdaDirect(tokens);
    }
  }
  return compileIR(compileToIR(source));
}
export function compileUntrusted(source) {
  return compileIRUntrusted(compileToIR(source));
}
export function check(source) {
  compile(source);
  return true;
}

// Closed check-only portable v1 pilot. Never infer identity from prose.
// File identity is a logical leaf supplied by the caller; no host paths.
export function checkPortableUnresolvedName(source,file) {
  const failure=(code,phase,message)=>({exitCode:2,record:{schemaVersion:1,code,severity:'error',phase,message,subject:null,primary:null,related:[],fixes:[]}});
  const unsupported=()=>failure('ATTO-E-CAPABILITY-UNSUPPORTED','capability','Portable diagnostic mapping unavailable in this closed scalar profile.');
  const ascii=s=>typeof s==='string'&&/^[A-Za-z_][A-Za-z0-9_]{0,127}$/.test(s);
  if(typeof file!=='string'||!file.endsWith('.atto')||!ascii(file.slice(0,-5)))return failure('ATTO-E-IO','io','Source input unavailable.');
  if(typeof source!=='string'||source.startsWith('\uFEFF')||source.includes('\0'))
    return failure('ATTO-E-IO','io','Source input unavailable.');
  let t;
  try {t=checkedSourceTokens(source);} catch {return unsupported();}
  const fixed=['pub','fnc','main','(',')',':','int','{','return',null,';','}','<eof>'];
  if(t.length!==fixed.length||fixed.some((v,j)=>v!==null&&t[j].value!==v)||
    !['id','int'].includes(t[9].kind))return unsupported();
  try {check(source);return {exitCode:0,record:null};}
  catch(error) {
    const tok=t[9],name=tok.value;
    if(!(error instanceof CompileError)||error.unresolvedName?.kind!=='value'||
      error.unresolvedName.subject!==name||tok.kind!=='id'||!ascii(name)||
      !Number.isSafeInteger(tok.offset)||tok.offset<0||
      source.slice(tok.offset,tok.offset+name.length)!==name)return unsupported();
    const encoder=new TextEncoder();
    const startByte=encoder.encode(source.slice(0,tok.offset)).length;
    return {exitCode:1,record:{schemaVersion:1,code:'ATTO-E-NAME-UNRESOLVED',severity:'error',
      phase:'resolve',message:"Cannot resolve name '"+name+"'.",subject:name,
      primary:{file,startByte,endByte:startByte+name.length},related:[],fixes:[]}};
  }
}

// Syntax-only. Do not grant scheduling authority or emit executable IR.
const lifecycleOps = new Set(['checkpoint','fork','migrate','hibernate',
  'restore','suspend','resume','terminate']);
export function inspectActorLifecycle(source) {
  const {tokens} = lex(source);
  let i = 0;
  function take(kind, value) {
    const t = tokens[i++];
    if (t.kind !== kind || (value !== undefined && t.value !== value))
      throw new CompileError('E_SYNTAX: expected ' + (value ?? kind), t);
    return t;
  }
  function name(target = false) {
    const t = take('id');
    if ((AGGREGATE_RESERVED_WORDS.has(t.value) && !(target && t.value === 'actor')) ||
        source.slice(t.offset,t.offset+t.value.length) !== t.value)
      throw new CompileError('E_RESERVED: invalid lifecycle name', t);
    return t.value;
  }
  let binding = null;
  if (tokens[0].value === 'const') {
    take('id','const');
    binding = name();
    take('sym','=');
  }
  const op = take('id');
  const operation = op.value;
  const capture = operation === 'checkpoint' || operation === 'fork';
  if (!lifecycleOps.has(operation) || capture !== (binding !== null))
    throw new CompileError('E_SYNTAX: invalid lifecycle operation or binding', op);
  const bang = take('sym','!');
  if (bang.offset !== op.offset + operation.length ||
      !/[ \t\r\n\v\f]/.test(source[bang.offset+1] ?? ''))
    throw new CompileError(E_BANG_KEYWORD_WHITESPACE + ': expected keyword! operand', bang, E_BANG_KEYWORD_WHITESPACE);
  const operand = name(operation !== 'fork' && operation !== 'restore');
  let destination = null;
  if (operation === 'migrate') {
    take('sym',',');
    destination = name();
  }
  take('sym',';');
  take('eof');
  return Object.freeze({binding,operation,operand,destination});
}

/** Opt-in trusted-host profile. No native code runs at compile time.
 * Never feed this artifact into the untrusted scalar module loader. */
export function lowerNativeMain(source, policy) {
  if (policy?.profile !== 'regular') throw new CompileError('E_NATIVE_DENIED');
  const {tokens, ownershipBang} = lex(source);
  let index = 0;
  function reject() {
    throw new CompileError('E_NATIVE_SOURCE', tokens[index] ?? tokens.at(-1));
  }
  function take(value) {
    if (tokens[index]?.value !== value) reject();
    index++;
  }
  function name() {
    const token = tokens[index];
    if (token.kind !== 'id' || !/^[a-z_][a-z_0-9]{0,62}$/.test(token.value) ||
        ['mut','suspends','main','int','pub','fnc','import','from','return','const','let','val'].includes(token.value))
      reject();
    index++;
    return token.value;
  }
  function scalar() {
    const negative = tokens[index].value === '-';
    if (negative) index++;
    if (tokens[index].kind !== 'int') reject();
    const n = BigInt(tokens[index++].value.replaceAll('_','')) * (negative ? -1n : 1n);
    if (BigInt.asIntN(64,n) !== n) reject();
    return n;
  }
  if (ownershipBang) reject();
  take('import');
  const alias = name();
  take('from');
  const literal = tokens[index++];
  const match = literal.kind === 'string' &&
    /^"native:([a-z_][a-z_0-9]{0,62})"$/.exec(literal.value.raw);
  if (!match) reject();
  const pkg = match[1];
  for (const token of [';','pub','fnc','main','(']) take(token);
  let parameter;
  if (tokens[index].value === 'Bytes') {
    take('Bytes');
    parameter = name();
    if (parameter === alias) reject();
  }
  take(')');
  take(':');
  const returnsBytes = tokens[index].value === 'Bytes';
  if (returnsBytes && parameter === undefined) reject();
  take(returnsBytes ? 'Bytes' : 'int');
  take('{');
  if (!returnsBytes && tokens[index].value === 'const')
    return lowerArchiveScope({tokens,position:()=>index,take,name,alias,parameter,pkg,policy});
  for (const token of ['return',alias,'.']) take(token);
  const symbol = name();
  take('(');
  let plan;
  if (parameter !== undefined) {
    take(parameter);
    plan = Object.freeze({package:pkg, symbol, signature:returnsBytes ? 'bytes->bytes' : 'bytes->i64'});
  } else {
    const a = scalar();
    take(',');
    const b = scalar();
    plan = Object.freeze({package:pkg, symbol, signature:'i64,i64->i64', a, b});
  }
  for (const token of [')',';','}','<eof>']) take(token);
  authorizeNativeMain(policy, plan);
  return plan;
}

// Straight-line ownership profile. Only the compiler can create or refer
// to the owner slot. Instructions carry scalar indices, never a handle.
function lowerArchiveScope({tokens, position, take, name, alias, parameter, pkg, policy}) {
  const peek = () => tokens[position()];
  function fail(code) { throw new CompileError(code, peek(), code); }
  const plan = {package:pkg, symbol:'session_blocking', signature:'archive-session-v1'};
  authorizeNativeMain(policy, plan);
  if (pkg !== 'archive_store' || !parameter) fail('E_NATIVE_HANDLE_TYPE');
  const reserved = new Set(['defer','await','spawn','take','borrow','share','close']);
  if (reserved.has(alias) || reserved.has(parameter)) fail('E_NATIVE_HANDLE_NAME');
  const used = new Set([alias,parameter]);
  function binding() {
    const id = name();
    if (used.has(id) || reserved.has(id)) fail('E_NATIVE_HANDLE_NAME');
    used.add(id);
    return id;
  }
  function sequence(...values) { for (const value of values) take(value); }
  function typedOwner(type) {
    if (peek().value === 'NativeHandle') {
      sequence('NativeHandle','<');
      if (peek().value !== alias) fail('E_NATIVE_HANDLE_TYPE');
      sequence(alias,'.');
      if (peek().value !== type) fail('E_NATIVE_HANDLE_TYPE');
      sequence(type,'>');
    }
    return binding();
  }
  take('const');
  const owner = typedOwner('Archive');
  sequence('=',alias,'.','open_blocking','(',')',';');
  const steps = [];
  const locals = new Map();
  const resources = new Map();
  function emit(step) {
    if (steps.length >= 64) fail('E_NATIVE_HANDLE_LIMIT');
    return steps.push(Object.freeze(step)) - 1;
  }
  // One lexical identity per acquisition, even when the adapter reuses
  // its internal slot. Keep retired identities to diagnose stale accesses.
  function acquire(id, parent) {
    if (parent?.closed) fail('E_NATIVE_USE_AFTER_CLOSE');
    if (parent?.child) fail('E_NATIVE_HANDLE_BUSY');
    const resource = {slot:resources.size,parent,child:null,closed:false,deferred:false};
    resources.set(id,resource);
    if (parent) parent.child = resource;
    return resource;
  }
  const root = acquire(owner,null);
  function close(defer) {
    const id = peek().value;
    const resource = resources.get(id);
    if (!resource) fail('E_NATIVE_HANDLE_OPERAND');
    if (resource.closed || resource.deferred) fail('E_NATIVE_DOUBLE_CLOSE');
    if (resource.child) fail('E_NATIVE_LIVE_CHILD');
    sequence(id,'.','close','(',')',';');
    if (defer) resource.deferred = true;
    else {
      resource.closed = true;
      if (resource.parent) {
        resource.parent.child = null;
        emit({op:'close',slot:resource.slot});
      }
    }
  }
  function result() {
    const id = peek().value;
    const receiver = resources.get(id);
    if (!receiver) {
      const slot = locals.get(id);
      if (slot === undefined) fail('E_NATIVE_HANDLE_OPERAND');
      name();
      return slot;
    }
    if (tokens[position()+1]?.value !== '.') fail('E_NATIVE_HANDLE_ESCAPE');
    if (receiver.closed) fail('E_NATIVE_USE_AFTER_CLOSE');
    sequence(id,'.');
    const op = name();
    take('(');
    let row;
    if (op === 'verify_blocking') {
      row = locals.get(peek().value);
      if (row === undefined) fail('E_NATIVE_HANDLE_OPERAND');
      name();
      take(',');
    } else if (receiver !== root || op !== 'append_blocking') fail('E_NATIVE_HANDLE_METHOD');
    if (peek().value !== parameter) fail('E_NATIVE_HANDLE_OPERAND');
    sequence(parameter,')');
    return emit({op,row,slot:receiver.slot});
  }
  while (peek().value !== 'return') {
    if (peek().value === 'defer') {
      take('defer');
      close(true);
    } else if (resources.has(peek().value)) {
      close(false);
    } else if (peek().value === 'const') {
      take('const');
      if (peek().value === 'int') {
        take('int');
        const local = binding();
        take('=');
        locals.set(local,result());
        take(';');
      } else {
        const id = typedOwner('Statement');
        sequence('=',owner,'.','prepare_verify_blocking','(',')',';');
        const child = acquire(id,root);
        emit({op:'prepare_verify_blocking',slot:child.slot});
      }
    } else fail('E_NATIVE_HANDLE_ESCAPE');
  }
  take('return');
  const output = result();
  sequence(';','}','<eof>');
  return Object.freeze({...plan, steps:Object.freeze(steps), output});
}

function authorizeNativeMain(policy, plan) {
  if (policy?.profile !== 'regular' || policy.package !== plan.package ||
      policy.symbol !== plan.symbol || policy.signature !== plan.signature)
    throw new CompileError('E_NATIVE_DENIED');
}

// Read intrinsic typed array metadata rather than trusting shadowable
// byteLength, buffer or iterator properties on caller-owned views.
function snapshotNativeBytes(input, limit = 16777216) {
  try {
    const proto = Object.getPrototypeOf(Uint8Array.prototype);
    const get = key => Object.getOwnPropertyDescriptor(proto,key).get.call(input);
    if (get(Symbol.toStringTag) !== 'Uint8Array' || get('byteLength') > limit)
      throw new Error();
    // Reject shared backing even in other realms. A simultaneous writer
    // could otherwise change the payload while the copy is being made.
    Object.getOwnPropertyDescriptor(ArrayBuffer.prototype,'byteLength').get.call(get('buffer'));
    return new Uint8Array(input);
  } catch {
    throw new TypeError('E_NATIVE_BYTES');
  }
}

// Resource slots are host-only and never enter the scalar result array.
// Remove a resource before invoking close. Even a throwing destructor
// consumes the resource and must not prevent its parent from closing.
async function executeNativeScope(policy,plan,input) {
  const live = new Map();
  const values = [];
  const errors = [];
  async function release(slot) {
    const handle = live.get(slot);
    live.delete(slot);
    await handle.close();
  }
  try {
    const needsStatements = plan.steps.some(step => step.op === 'prepare_verify_blocking');
    live.set(0,await policy.openSession(needsStatements));
    for (const [index,{op,row,slot}] of plan.steps.entries()) {
      authorizeNativeMain(policy,plan);
      if (op === 'prepare_verify_blocking') {
        live.set(slot,await live.get(0).prepare());
      } else if (op === 'close') {
        await release(slot);
      } else {
        const receiver = live.get(slot);
        const value = op === 'append_blocking'
          ? await receiver.append(input) : await receiver.verify(values[row],input);
        if (typeof value !== 'bigint' || BigInt.asIntN(64,value) !== value ||
            (op === 'append_blocking' ? value <= 0n : value !== BigInt(input.length)))
          throw new RangeError('E_NATIVE_RESULT');
        values[index] = value;
      }
    }
  } catch (error) {
    errors.push(error);
  } finally {
    for (const slot of [...live.keys()].reverse()) {
      try { await release(slot); }
      catch (error) { errors.push(error); }
    }
  }
  if (errors.length > 1) throw new AggregateError(errors,'E_NATIVE_CLEANUP');
  if (errors.length) throw errors[0];
  return values[plan.output];
}

export function compileNativeMain(source, policy) {
  const plan = lowerNativeMain(source, policy);
  return Object.freeze({async main(...args) {
    authorizeNativeMain(policy, plan);
    if (plan.signature === 'archive-session-v1') {
      if (typeof policy.openSession !== 'function') throw new Error('E_NATIVE_DENIED');
      if (args.length !== 1) throw new TypeError('E_NATIVE_BYTES');
      const input = snapshotNativeBytes(args[0],1048576);
      return executeNativeScope(policy,plan,input);
    }
    const returnsBytes = plan.signature === 'bytes->bytes';
    const bytes = returnsBytes || plan.signature === 'bytes->i64';
    if (bytes && args.length !== 1) throw new TypeError('E_NATIVE_BYTES');
    const result = bytes
      ? await policy.invoke(plan.package, plan.symbol, snapshotNativeBytes(args[0]))
      : await policy.invoke(plan.package, plan.symbol, plan.a, plan.b);
    if (returnsBytes) return snapshotNativeBytes(result,1048576);
    if (typeof result !== 'bigint' || BigInt.asIntN(64,result) !== result)
      throw new RangeError('E_NATIVE_RESULT');
    return result;
  }});
}
