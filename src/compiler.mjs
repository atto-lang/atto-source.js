import {identifierCharAt,isIdentifierStart,isIdentifierPart,isIdentifier} from './portable-unicode-identifier-v1.mjs';
import {missingBangKeywordSeparator} from './bang-keyword-separator.mjs';
import {createScalarIR, validateScalarIR} from './scalar-ir.mjs';
import {rejectExecutionDomains} from './execution-domain-admission.mjs';
import {rejectUnsupportedHttpActors} from './http-actor-admission.mjs';
import {scanStringLiteral} from './string-literal-syntax.mjs';
import {preflightCoreFutureOwnership} from './core-future-ownership.mjs';
/** Experimental fail-closed Oreslang scalar-to-ESM compiler. */
const MAX_BYTES = 262144;
const I64_MAX = (1n << 63n) - 1n;
export class CompileError extends Error {
  constructor(message, where) {
    super('error: ' + message + (where ? ' at ' + where.line + ':' + where.col : ''));
    this.name = 'CompileError';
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
function lex(src) {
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
        throw new CompileError('E_BANG_KEYWORD_WHITESPACE: ASCII whitespace required after '+s+'!',loc);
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
    }else if(src.startsWith('.(',i)||src.startsWith('.{',i)){add('sym',src.slice(i,i+2),loc);advance();advance();}
    else if(src.startsWith('...',i)){add('sym','...',loc);advance();advance();advance();}
    else if(src.startsWith('->',i)||src.startsWith('=>',i)||src.startsWith('<-',i)||src.startsWith('::',i)||src.startsWith(':=',i)){add('sym',src.slice(i,i+2),loc);advance();advance();}
    else if(src[i]==='%')throw new CompileError("'%' is reserved and is not AttoLang source syntax; use Integer.rem(a, b) or Integer.mod(a, b)",loc);
    else if(src[i]==='^')throw new CompileError(src.startsWith('^^',i)?"'^^' is reserved and is not AttoLang source syntax; use Xor(a, b)":"'^' is reserved and is not AttoLang source syntax; use Integer.bitXor(a, b)",loc);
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
  // Only compile-time scalar literals in local const bindings. No dynamic
  // evaluation, aggregate values or runtime reflection in this bootstrap path.
  readAggregateScalar(params, allowRuntime) {
    const token=this.peek();let type,value;
    if(token.value==='('&&[')', '.'].includes(this.ts[this.pos+1]?.value)){
      this.expect('(');this.match('.');this.expect(')');
      return {type:'Unit',value:null};
    }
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
    }else if(token.kind==='id'&&this.aggregateLocals?.has(token.value)&&this.ts[this.pos+1]?.value==='.'){
      // Only a closed constexpr Pair key may enter the scalar String metadata
      // path. Do not enable runtime String expressions or arbitrary projections.
      return this.readConstPairKeyProjection();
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
          this.expect('int');const parameter=this.aggregateIdentifier();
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
      keys.add(key);
      // This existing scalar Map admission proves only static keys, integer
      // payloads and cardinality. Both Entry arrows preserve that subset;
      // quoted-colon compatibility remains, and no generic Entry ABI is added.
      if(!this.match(':')&&!this.match('->'))this.expect('=>');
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
          this.expect('int');
          const parameter=this.aggregateIdentifier();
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
    const kind=open==='('||open==='.('? 'Tuple':'Record';
    const outerClose=kind==='Tuple'?')':'}';
    this.expect(open);
    const explicit=!open.startsWith('.')&&this.match('|');
    const close=explicit?'|':outerClose;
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
    this.expect(close);
    if(explicit)this.expect(outerClose);
    this.expect('as');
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
      if(!field||!['int','bool','string','Unit'].includes(field.type)||field.type==='int'&&typeof field.value!=='bigint')
        throw new CompileError('E_DESTRUCTURE_FIELD: requires initialized constant scalar',at);
      return field;
    });
    if([...source.fields.values()].some(f=>!['int','bool','string','Unit'].includes(f.type)||f.type==='int'&&typeof f.value!=='bigint'))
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
  // Only an empty built-in Map is represented here, not a general Map ABI.
  // Retain its static key/value types even though the scalar size is zero.
  emptyMapMetadata(key='String',value='Any'){
    return {kind:'ScalarMap',type:'Map<'+key+','+value+'>',mapSize:{kind:'int',n:0n}};
  }
  emptyTypedMapAhead(){
    const t=this.ts,p=this.pos+1;
    if(t[p]?.kind!=='id'||t[p].value!=='Map')return false;
    let i=p+1;
    if(t[i]?.value==='<'||t[i]?.value==='['){
      const close=t[i++].value==='<'?'>':']';
      if(t[i]?.kind!=='id'||t[i+1]?.value!==','||t[i+2]?.kind!=='id'||t[i+3]?.value!==close)return false;
      i+=4;
    }
    return t[i]?.kind==='id'&&t[i+1]?.value==='='&&t[i+2]?.value==='{'&&t[i+3]?.value==='}';
  }
  localEmptyTypedMap(params){
    const at=this.peek();this.expect('const');this.expect('Map');
    let key='String',value='Any';
    const open=this.peek().value;
    if(open==='<'||open==='['){
      this.pos++;key=this.id();this.expect(',');value=this.id();this.expect(open==='<'?'>':']');
      if(key==='string')key='String';if(value==='string')value='String';
      if(!['String','int','bool'].includes(key)||!['String','int','bool','Any'].includes(value))
        throw new CompileError('E_EMPTY_MAP_TYPE: unsupported scalar map type',at);
    }
    const name=this.aggregateIdentifier();
    if(params.includes(name)||this.aggregateLocals.has(name)||this.scalarConsts.has(name)||
       this.aggregateTypes.has(name)||this.nominalRecords.has(name))
      throw new CompileError('E_MAP_SUBTYPE_BINDING: duplicate binding',at);
    if(this.aggregateLocals.size+this.scalarConsts.size>=64)throw new CompileError('aggregate binding limit',at);
    this.expect('=');this.expect('{');this.expect('}');this.expect(';');
    this.aggregateLocals.set(name,this.emptyMapMetadata(key,value));
  }
  localConst(params){
    const at=this.peek(), next=this.ts[this.pos+1]?.value;
    if(this.emptyTypedMapAhead()){this.localEmptyTypedMap(params);return;}
    if(next==='Unit'){
      this.expect('const');this.expect('Unit');
      const name=this.aggregateIdentifier();
      if(params.includes(name)||this.aggregateLocals.has(name)||this.scalarConsts.has(name)||
         this.aggregateTypes.has(name)||this.nominalRecords.has(name))
        throw new CompileError('duplicate local binding '+name,at);
      if(this.aggregateLocals.size+this.scalarConsts.size>=64)throw new CompileError('aggregate binding limit',at);
      this.expect('=');
      const unit=this.readAggregateScalar([],false);
      if(unit.type!=='Unit')throw new CompileError('E_TYPE_MISMATCH: expected Unit',at);
      this.expect(';');this.scalarConsts.set(name,unit);return;
    }
    if(['(','{','.(','.{'].includes(next)){this.localDestructureCapture(params);return;}
    if(next==='[')throw new CompileError('E_DESTRUCTURE_ARRAY_UNSUPPORTED: array capture requires typed layout',at);
    if(['Record','Tuple','struct'].includes(next)){
      this.aggregateConst(params);return;
    }
    const nominal=this.nominalRecords.get(next);
    const scalarMapType=next==='Map'&&this.ts[this.pos+2]?.value==='<'&&
      ['String','string'].includes(this.ts[this.pos+3]?.value)&&this.ts[this.pos+4]?.value===','&&
      this.ts[this.pos+5]?.value==='int'&&this.ts[this.pos+6]?.value==='>';
    if(nominal?.kind==='map'||scalarMapType||(next==='Map'&&[...this.nominalRecords.values()].some(d=>d.kind==='map'))){this.localMap(params,nominal);return;}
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
      if(source?.kind!=='Pair'||source.fields.get('value')?.type!=='int')
        throw new CompileError('E_PAIR_TYPE: expected initialized Pair<int> alias',origin);
      this.expect(';');
      this.aggregateLocals.set(name,{kind:'Pair',key:source.key,fields:new Map(source.fields)});
      return;
    }
    // Name-derived Pair binding is distinct from a Record field.
    if(this.match(':=')){
      this.readLocalPair(name,name,at);return;
    }
    this.expect('=');
    if(['id','string'].includes(this.peek().kind)&&this.ts[this.pos+1]?.value===':='){
      const key=this.peek().kind==='string'?this.readStaticPairKey():this.aggregateIdentifier();
      this.expect(':=');this.readLocalPair(name,key,at);return;
    }
    if(productFactoryAt(this.ts,this.pos)&&this.peek().value==='Pair'){
      this.pos+=3;
      const typed=this.match('<');
      if(typed){if(this.match('string'))this.expect(',');this.expect('int');this.expect('>');}
      this.expect('(');const key=this.readStaticPairKey();this.expect(',');
      const field=this.readNestedAggregate([],false,1,null,false);
      if(typed&&field.type!=='int')throw new CompileError('E_PAIR_TYPE: expected int payload',at);
      this.expect(')');this.expect(';');
      this.aggregateLocals.set(name,this.pairMetadata(key,field).aggregate);return;
    }
    if(this.peek().kind==='id'&&this.ts[this.pos+1]?.value==='with'){
      const base=this.readConstRecordOperand();
      this.expect('with');this.readAggregateFields('Record',name,null,false,params,at,false,base);return;
    }
    const open=this.peek().value;
    if(open==='{'&&this.ts[this.pos+1]?.value==='}'){
      this.expect('{');this.expect('}');this.expect(';');
      this.aggregateLocals.set(name,this.emptyMapMetadata());return;
    }
    if(open==='['){
      const field=this.readNestedAggregate([],false,0);
      this.expect(';');this.aggregateLocals.set(name,field.aggregate);return;
    }
    if(open==='.('||open==='.{'){
      this.readAggregateFields(open==='.('?'Tuple':'Record',name,null,false,params,at,false);return;
    }
    if(open==='('){
      const first=this.ts[this.pos+1], sep=this.ts[this.pos+2];
      if(first?.value===')'||first?.value==='.'){
        const value=this.readAggregateScalar([],false);
        this.expect(';');this.scalarConsts.set(name,value);return;
      }
      if(first?.value==='|'){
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
      // Grouping of a complete constexpr scalar is not a one-slot Tuple.
      // Require a closing delimiter and binding terminator before consuming.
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
      if(first?.value!==':' && sep?.value!==':' && sep?.value!=='='){
        throw new CompileError('E_TUPLE_CONTEXT: anonymous tuple requires (|...|)',first);
      }
    }
    if(open==='{'||open==='('||open==='struct'){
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
  decodeRecordKeyText(raw,token){

    let decoded='';
    for(let i=0;i<raw.length;i++){
      const ch=raw[i];
      if(ch!=='\\'){decoded+=ch;continue;}
      const escaped=raw[++i];
      if(escaped==='n')decoded+='\n';
      else if(escaped==='r')decoded+='\r';
      else if(escaped==='t')decoded+='\t';
      else if(escaped==='u'){
        // The lexer already validates complete hex escapes and surrogate pairs.
        decoded+=String.fromCharCode(Number.parseInt(raw.slice(i+1,i+5),16));i+=4;
      }else if("\\'\"`$".includes(escaped)&&escaped!==undefined)decoded+=escaped;
      else throw new CompileError('E_RECORD_LABEL: unsupported static label escape',token);
    }
    if(decoded.length>4096)throw new CompileError('E_RECORD_LABEL: static label length limit',token);
    return decoded;
  }
  constexprKeyBinding(name,at,interpolation){
    const v=this.scalarConsts?.get(name);
    if(v?.type==='string'&&v.value?.parts?.every(p=>p.kind==='text'))
      return this.decodeRecordKeyText(v.value.raw.slice(1,-1),at);
    if(interpolation&&(v?.type==='int'&&typeof v.value==='bigint'||v?.type==='bool'&&typeof v.value==='boolean'))
      return String(v.value);
    throw new CompileError('E_RECORD_LABEL: computed key requires initialized constexpr string or scalar interpolation',at);
  }
  readStaticRecordKey(computed=false){
    const token=this.peek(), literal=token.value;
    if(!['string','template'].includes(token.kind))
      throw new CompileError('E_RECORD_LABEL: static string required',token);
    let key='';
    for(const part of literal.parts){
      if(part.kind==='text')key+=this.decodeRecordKeyText(part.raw,token);
      else{
        const name=part.source.trim();
        if(!computed||!isIdentifier(name))
          throw new CompileError('E_RECORD_LABEL: interpolation requires a constexpr lexical scalar',token);
        key+=this.constexprKeyBinding(name,token,true);
      }
      if(key.length>4096)throw new CompileError('E_RECORD_LABEL: static label length limit',token);
    }
    this.pos++;return key;
  }
  readComputedRecordKey(){
    const at=this.peek();this.expect('[');
    let key='',parts=0;
    do{
      if(++parts>64)throw new CompileError('E_RECORD_LABEL: computed key part limit',at);
      const t=this.peek();
      if(['string','template'].includes(t.kind))key+=this.readStaticRecordKey(true);
      else if(t.kind==='id'){this.pos++;key+=this.constexprKeyBinding(t.value,t,false);}
      else throw new CompileError('E_RECORD_LABEL: computed key requires constexpr string',t);
      if(key.length>4096)throw new CompileError('E_RECORD_LABEL: static label length limit',at);
    }while(this.match('+'));
    this.expect(']');return key;
  }
  readConstPairKeyProjection(){
    const at=this.peek();let aggregate=this.aggregateLocals.get(at.value);
    this.pos++;
    for(let depth=0;depth<24;depth++){
      if(!['Record','Pair'].includes(aggregate?.kind))
        throw new CompileError('E_PAIR_KEY_UNSUPPORTED: closed constexpr Pair projection required',at);
      this.expect('.');
      const field=this.aggregateIdentifier();
      if(aggregate.kind==='Pair'&&field==='key'){
        // Reuse the existing recursive constexpr/budget checks before making
        // any String metadata observable. Keep the decoded key unchanged.
        const pair=this.closedCaptureValue(aggregate,at,depth);
        const raw=JSON.stringify(pair.aggregate.key);
        return {type:'string',value:{raw,parts:[{kind:'text',raw:raw.slice(1,-1)}]}};
      }
      const child=aggregate.fields.get(field);
      if(!child)throw new CompileError('E_NO_FIELD: '+field,at);
      aggregate=child.aggregate;
    }
    throw new CompileError('E_AGGREGATE_DEPTH: Pair key projection limit',at);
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
    const field=this.readNestedAggregate([],false,1,null,false);
    this.expect(';');
    this.aggregateLocals.set(name,this.pairMetadata(key,field).aggregate);
  }
  readConstRecordOperand(){
    const at=this.peek(),name=this.aggregateIdentifier();
    const record=this.aggregateLocals.get(name);
    if(record?.kind!=='Record'||[...record.fields.values()].some(f=>f.type==='int'&&typeof f.value!=='bigint'))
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
    let base=null;
    if(kind==='Record'&&this.peek().kind==='id'&&this.ts[this.pos+1]?.value==='with'){
      base=this.readConstRecordOperand();this.expect('with');
    }
    this.readAggregateFields(kind,name,alias,binder,params,at,true,base);
  }
  readAggregateFields(kind,name,alias,binder,params,at,allowRuntime,base=null,nominal=null){
    const expected=alias!==null&&!binder?this.aggregateTypes.get(alias):null;
    if(expected&&expected.kind!==kind)throw new CompileError('E_AGGREGATE_KIND: '+alias,at);
    const fields=this.readAggregateLiteral(kind,params,at,allowRuntime,base,nominal,0,expected);
    this.expect(';');
    const shape={kind,fields:new Map([...fields].map(([k,v])=>[k,v.type])),
      members:new Map([...fields].map(([k,v])=>[k,{type:v.type,shape:v.shape}]))};
    if(expected){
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
  // Nested products are closed constexpr metadata, not runtime aggregate
  // allocation. A structural type key includes every nested field name/type;
  // record names are sorted only for shape comparison, not value evaluation.
  pairMetadata(key,field){
    const type='Pair<'+field.type+'>';
    if(type.length>16384)throw new CompileError('E_AGGREGATE_SHAPE_LIMIT',this.peek());
    const shape={kind:'Pair',members:new Map([['value',{type:field.type,shape:field.shape}]])};
    return {type,shape,aggregate:{kind:'Pair',key,fields:new Map([['value',field]])}};
  }
  // Closed constexpr Record/Pair metadata only. Capture retains the complete
  // nominal Pair, never its payload or association key as the outer label.
  closedCaptureValue(record,at,depth){
    let budget=1024;
    const visit=(aggregate,level)=>{
      if(level>=24||--budget<0)
        throw new CompileError('E_AGGREGATE_DEPTH: closed Record capture limit',at);
      if(!['Record','Pair'].includes(aggregate?.kind)||!(aggregate.fields instanceof Map))
        throw new CompileError('E_RECORD_CAPTURE: closed constexpr Record or Pair required',at);
      const childValue=field=>{
        if(--budget<0)throw new CompileError('E_AGGREGATE_SHAPE_LIMIT',at);
        if(field?.aggregate)return visit(field.aggregate,level+1);
        if(!field||!(
          field.type==='int'&&typeof field.value==='bigint'||
          field.type==='bool'&&typeof field.value==='boolean'||
          field.type==='string'&&typeof field.value?.raw==='string'||
          field.type==='Unit'&&field.value===null
        ))throw new CompileError('E_RECORD_CAPTURE: non-constexpr field',at);
        return field;
      };
      if(aggregate.kind==='Pair'){
        if(typeof aggregate.key!=='string'||aggregate.fields.size!==1||!aggregate.fields.has('value'))
          throw new CompileError('E_RECORD_CAPTURE: invalid constexpr Pair shape',at);
        return this.pairMetadata(aggregate.key,childValue(aggregate.fields.get('value')));
      }
      const entries=[...aggregate.fields].sort(([a],[b])=>a<b?-1:a>b?1:0);
      let type='Record{';
      const members=new Map();
      for(const [key,field] of entries){
        const child=childValue(field);
        type+=JSON.stringify(key)+':'+child.type+',';
        if(type.length>16384)throw new CompileError('E_AGGREGATE_SHAPE_LIMIT',at);
        members.set(key,{type:child.type,shape:child.shape});
      }
      return {type:type+'}',shape:{kind:'Record',members},aggregate};
    };
    return visit(record,depth);
  }
  readNestedAggregate(params,allowRuntime,depth,expected=null,allowPair=true,allowRecordReference=false){
    const at=this.peek(), next=this.ts[this.pos+1]?.value;
    const pairAhead=['id','string'].includes(at.kind)&&next===':=';
    if(pairAhead){
      if(!allowPair)throw new CompileError('E_PAIR_CHAIN: repeated ungrouped :=',at);
      if(depth>=24)throw new CompileError('E_AGGREGATE_DEPTH: nested product depth limit',at);
      const key=at.kind==='string'?this.readStaticPairKey():this.aggregateIdentifier();
      this.expect(':=');
      return this.pairMetadata(key,this.readNestedAggregate([],false,depth+1,expected?.shape?.kind==='Pair'?expected.shape.members.get('value'):null,false));
    }
    if(productFactoryAt(this.ts,this.pos)&&at.value==='Pair'){
      if(depth>=24)throw new CompileError('E_AGGREGATE_DEPTH: nested product depth limit',at);
      this.pos+=3;
      const typed=this.match('<');
      if(typed){if(this.match('string'))this.expect(',');this.expect('int');this.expect('>');}
      this.expect('(');const key=this.readStaticPairKey();this.expect(',');
      const field=this.readNestedAggregate([],false,depth+1,expected?.shape?.kind==='Pair'?expected.shape.members.get('value'):null,true);
      this.expect(')');
      if(typed&&field.type!=='int')throw new CompileError('E_PAIR_TYPE: expected int payload',at);
      return this.pairMetadata(key,field);
    }
    // Context is supplied only by an already resolved structural alias.
    // Never infer an expected member from an open Record or a value's size.
    if(allowRecordReference&&at.kind==='id'&&['Record','Pair'].includes(this.aggregateLocals.get(at.value)?.kind)&&
       [',','}',')',']','|'].includes(next)){
      const field=this.closedCaptureValue(this.aggregateLocals.get(at.value),at,depth);
      this.pos++;
      return field;
    }
    const emptyParens=at.kind==='sym'&&at.value==='('&&next===')';
    const emptyBraces=at.kind==='sym'&&at.value==='{'&&next==='}';
    const emptyBrackets=at.kind==='sym'&&at.value==='['&&next===']';
    const contextualKind=(expected?.type==='Record{}'&&(emptyParens||emptyBraces))?'Record':
      (expected?.type==='Tuple{}'&&(emptyParens||emptyBrackets))?'Tuple':null;
    if(contextualKind){
      this.pos+=2;
      return {type:expected.type,shape:expected.shape,aggregate:{kind:contextualKind,fields:new Map()}};
    }
    if(at.kind==='sym'&&at.value==='['){
      if(depth>=24)throw new CompileError('E_AGGREGATE_DEPTH: nested product depth limit',at);
      this.expect('[');
      const fields=new Map();
      // A sibling's inferred type checks homogeneity but cannot supply
      // speculative context for an unmarked empty literal.
      const resolvedElement=expected?.shape?.kind==='Array'?expected.shape.element:null;
      let element=resolvedElement;
      while(this.peek().value!==']'){
        if(fields.size>=64)throw new CompileError('E_ARRAY_LITERAL_LIMIT',at);
        const field=this.readNestedAggregate([],false,depth+1,resolvedElement);
        if(element&&element.type!==field.type)throw new CompileError('E_ARRAY_ELEMENT_TYPE: exact homogeneous element type required',at);
        if(!element)element={type:field.type,shape:field.shape};
        fields.set(String(fields.size),field);
        if(!this.match(','))break;
      }
      this.expect(']');
      if(!element)throw new CompileError('E_TYPE_INFER_AMBIGUOUS: empty Array needs resolved element type',at);
      const type='Array<'+element.type+'>';
      if(type.length>16384)throw new CompileError('E_AGGREGATE_SHAPE_LIMIT',at);
      return {type,shape:{kind:'Array',element},aggregate:{kind:'Array',fields}};
    }
    if(emptyBraces){
      this.expect('{');this.expect('}');
      const map=this.emptyMapMetadata();
      return {type:map.type,aggregate:map};
    }
    // A nested ordinary record is classified only by a complete static
    // field prefix at this delimiter depth, never by scanning nested '='.
    // Parenthesized := remains Pair syntax; quoted-colon braces are Map
    // syntax (not supported by this closed nested Map profile).
    const first=this.ts[this.pos+1], sep=this.ts[this.pos+2];
    const named=at.kind==='sym'&&['{','('].includes(at.value)&&
      (first?.kind==='id'||first?.kind==='string'||first?.kind==='template'&&sep?.value==='=')&&sep?.kind==='sym'&&
      (sep.value==='='||sep.value===':'&&(at.value==='('||first.kind==='id')||
       at.value==='{'&&sep.value===':='&&first.kind==='id');
    // Current accepted edition: (:v) is a one-field Record, not Pair.
    // The proposed comma-marker/Pair revision has not been ratified.
    const capturedRecord=at.kind==='sym'&&['{','('].includes(at.value)&&
      first?.kind==='sym'&&first.value===':'&&sep?.kind==='id';
    const markedRecord=at.kind==='sym'&&['{','('].includes(at.value)&&first?.value===':'&&
      [',',at.value==='{'?'}':')'].includes(sep?.value);
    const kind=at.kind==='sym'&&(at.value==='.{'||at.value==='{'&&next==='|'||named||capturedRecord||markedRecord)?'Record':
      at.kind==='sym'&&(at.value==='.('||at.value==='('&&next==='|')?'Tuple':null;
    if(!kind)return this.readAggregateScalar(params,allowRuntime);
    if(depth>=24)throw new CompileError('E_AGGREGATE_DEPTH: nested product depth limit',at);
    const fields=this.readAggregateLiteral(kind,[],at,false,null,null,depth+1,
      expected?.shape?.kind===kind?expected.shape:null);
    const entries=[...fields];
    if(kind==='Record')entries.sort(([a],[b])=>a<b?-1:a>b?1:0);
    let type=kind+'{';
    for(const [key,field] of entries){
      type+=JSON.stringify(key)+':'+field.type+',';
      if(type.length>16384)throw new CompileError('E_AGGREGATE_SHAPE_LIMIT',at);
    }
    type+='}';
    const shape={kind,members:new Map(entries.map(([k,v])=>[k,{type:v.type,shape:v.shape}]))};
    return {type,shape,aggregate:{kind,fields}};
  }
  readAggregateLiteral(kind,params,at,allowRuntime,base,nominal,depth,expected=null){
    const open=this.peek().value;
    let close=')', tupleOuter=false, explicitTuple=false, explicitRecord=false, groupedBracket=false, normalizedMarker=false, braceColonMarker=false;
    if(open==='.{'||open==='.('){
      if(nominal||kind!==(open==='.{'?'Record':'Tuple'))
        throw new CompileError('E_AGGREGATE_KIND: explicit dot aggregate kind mismatch',at);
      this.pos++;close=open==='.{'?'}':')';
      explicitRecord=open==='.{';explicitTuple=open==='.(';
    }else if(kind==='struct'){this.expect('{');close='}';}
    else if(kind==='Record'&&(open==='{'||open==='(')){
      this.pos++;close=open==='{'?'}':')';
      if(open==='('&&this.peek().value===':'&&[',',')'].includes(this.ts[this.pos+1]?.value)){
        if(nominal)throw new CompileError('E_RECORD_SUBTYPE_LITERAL: explicit structural Record cannot construct nominal subtype',at);
        this.expect(':');
        normalizedMarker=true;
        if(this.match(',')&&this.peek().value===')')
          throw new CompileError('E_LITERAL_KIND: empty marked Record uses (:)',this.peek());
      }
      if(open==='{'&&this.peek().value===':'&&[',','}'].includes(this.ts[this.pos+1]?.value)){
        if(nominal)throw new CompileError('E_RECORD_SUBTYPE_LITERAL: explicit structural Record cannot construct nominal subtype',at);
        this.expect(':');braceColonMarker=true;
        if(this.match(',')&&this.peek().value==='}')
          throw new CompileError('E_LITERAL_KIND: empty marked Record uses {:}',this.peek());
      }
      if(open==='{'&&!braceColonMarker&&this.match('|')){
        if(nominal)throw new CompileError('E_RECORD_SUBTYPE_LITERAL: explicit Record cannot construct nominal Record subtype',at);
        explicitRecord=true;close='|';
      }
    }else if(kind==='Tuple'){
      if(this.match('(')){
        if(this.match('|')){close='|';tupleOuter=true;explicitTuple=true;}
        else if(allowRuntime&&this.match('[')){close=']';groupedBracket=true;}
      }else if(allowRuntime&&this.match('['))close=']';
      else if(allowRuntime&&this.match('|'))close='|';
      else throw new CompileError('E_TUPLE_CONTEXT: expected tuple literal',at);
    }else this.expect('(');
    const fields=new Map(base?.fields), explicit=new Set(), spreadConflicts=new Set();
    let entryCount=0;
    const braceRecord=kind==='Record'&&(open==='{'||open==='.{');
    if(base&&!braceRecord)throw new CompileError('E_RECORD_SPREAD: with requires braces',at);
    if(this.peek().value===close && kind==='struct')
      throw new CompileError('E_EMPTY_AGGREGATE: empty Struct not admitted in scalar profile',at);
    while(this.peek().value!==close){
      if(++entryCount>64)throw new CompileError('aggregate entry limit',this.peek());
      if(braceRecord&&this.match('...')){
        if(depth>0)throw new CompileError('E_RECORD_SPREAD: nested spread not admitted in scalar profile',at);
        if(nominal)throw new CompileError('E_RECORD_SUBTYPE_LITERAL: spread into nominal Record not admitted',at);
        const source=this.readConstRecordOperand();
        for(const [key,field] of source.fields){
          if(explicit.has(key))throw new CompileError('E_RECORD_SPREAD: spread overrides explicit field '+key,this.peek());
          if(fields.has(key))spreadConflicts.add(key);
          fields.set(key,field);
          if(fields.size>64)throw new CompileError('aggregate field limit',this.peek());
        }
        if(!this.match(','))break;
        if(this.peek().value===close)break;
        continue;
      }
      if(explicit.size>=64)throw new CompileError('aggregate field limit',this.peek());
      const capture=kind!=='Tuple'&&(
        this.peek().kind==='sym'&&this.match(':')||
        (normalizedMarker||braceColonMarker)&&this.peek().kind==='id'&&[',',close].includes(this.ts[this.pos+1]?.value));
      if(capture&&this.peek().kind!=='id')
        throw new CompileError('E_RECORD_CAPTURE: capture requires a lexical identifier',this.peek());
      const computedLabel=kind==='Record'&&(explicitRecord||normalizedMarker||braceColonMarker)&&this.peek().value==='[';
      const quotedLabel=kind==='Record'&&['string','template'].includes(this.peek().kind);
      let key;
      if(kind==='Tuple')key=String(fields.size);
      else if(computedLabel){
        const label=this.peek();key=this.readComputedRecordKey();
        if(!braceRecord&&(!isIdentifier(key)||key.length>128||AGGREGATE_RESERVED_WORDS.has(key)||key==='infer'))
          throw new CompileError('E_RECORD_LABEL: invalid static identifier',label);
      }else if(quotedLabel){
        const label=this.peek();
        const staticEquals=explicitRecord||normalizedMarker||braceColonMarker||this.ts[this.pos+1]?.value==='=';
        if(staticEquals&&!nominal)key=this.readStaticRecordKey(explicitRecord||normalizedMarker||braceColonMarker);
        else{
          if(label.kind!=='string'||!label.value.raw.startsWith('"'))
            throw new CompileError('E_RECORD_LABEL: legacy double-quoted identifier required',label);
          key=this.readStaticPairKey();
        }
        if((!braceRecord||!staticEquals||nominal)&&(!isIdentifier(key)||key.length>128||AGGREGATE_RESERVED_WORDS.has(key)||key==='infer'))
          throw new CompileError('E_RECORD_LABEL: invalid static identifier',label);
      }else key=this.aggregateIdentifier();
      if(explicit.has(key))throw new CompileError('E_DUPLICATE_FIELD: '+key,this.peek());
      explicit.add(key);spreadConflicts.delete(key);
      let field,pairEntry=false;
      if(capture){
        if(nominal)throw new CompileError('E_RECORD_SUBTYPE_LITERAL: capture into nominal Record not admitted',at);
        // Capture only already resolved compile-time scalar bindings. A
        // parameter is not a compile-time constant; do not invent its value.
        field=this.scalarConsts?.get(key);
        if(!field&&kind==='Record'&&['Record','Pair'].includes(this.aggregateLocals.get(key)?.kind))
          field=this.closedCaptureValue(this.aggregateLocals.get(key),at,depth+1);
        // Typed local Records already admit immutable int parameters on
        // explicit RHS fields. A lexical capture is the same scalar slot.
        // Never use this path for nested constexpr products or nominal types.
        if(!field&&kind==='Record'&&allowRuntime&&depth===0&&params.includes(key))
          field={type:'int',value:{kind:'var',name:key}};
        if(!field)throw new CompileError('E_TYPE_INFER_AMBIGUOUS: capture needs an initialized local constexpr binding or admitted immutable parameter',this.peek());
      }else{
        // Record punctuation is independent of its delimiter. Keep nominal
        // Struct field grammar and positional Tuple grammar unchanged.
        if(kind==='Record'){
          if(computedLabel||(explicitRecord||normalizedMarker||braceColonMarker||depth>0&&open==='{'||this.ts[this.pos-1]?.kind==='template')&&quotedLabel){
            if(!this.match('='))throw new CompileError('E_LITERAL_KIND: explicit/nested Record quoted labels require equals, not Map entries',this.peek());
          }else if(normalizedMarker||open==='('&&!allowRuntime){
            if(!this.match(':')&&!this.match('='))throw new CompileError('E_LITERAL_KIND: inferred parenthesized Record requires colon or equals fields',this.peek());
          }else if(this.match(':='))pairEntry=true;
          else if(!this.match(':'))this.expect('=');
        }else if(kind==='struct')this.expect(':');
        if(kind==='Tuple'&&explicitTuple&&this.peek().kind==='sym'&&this.peek().value==='.'&&
           [',',close].includes(this.ts[this.pos+1]?.value)){
          this.pos++;field={type:'Unit',value:null};
        }else field=nominal||kind==='struct'?this.readAggregateScalar(params,allowRuntime):
          this.readNestedAggregate(params,allowRuntime,depth,expected?.members?.get(key),true,kind==='Record');
      }
      fields.set(key,field);
      if(fields.size>64)throw new CompileError('aggregate field limit',this.peek());
      if(!this.match(',')){
        // Only a complete inline Pair entry may use a newline separator.
        if(braceRecord&&pairEntry&&this.peek().kind==='id'&&this.peek().line>this.ts[this.pos-1].endLine)continue;
        break;
      }
      if(this.peek().value===close)break;
    }
    // A concrete Tuple declaration supplies context for a singleton without
    // a comma. Uncontextualized scalar grouping never reaches this branch.
    if(kind==='Tuple'&&!allowRuntime&&!explicitTuple)
      throw new CompileError('E_TUPLE_CONTEXT: anonymous tuple requires (|...|)',at);
    this.expect(close);
    if(tupleOuter||groupedBracket)this.expect(')');
    if(explicitRecord&&open==='{')this.expect('}');
    if(spreadConflicts.size)throw new CompileError('E_RECORD_SPREAD: unresolved spread overlap',at);
    return fields;
  }
  readAggregateProjectionKey(aggregate){
    if(aggregate.kind==='Tuple'||aggregate.kind==='Array'){
      this.expect('[');
      const index=this.peek();
      if(index.kind!=='int'||!/^(0|[1-9][0-9]*)$/.test(index.value))
        throw new CompileError('tuple projection requires a static index',index);
      this.pos++;this.expect(']');return index.value;
    }
    if(aggregate.kind==='Record'&&this.match('[')){
      if(!['string','template'].includes(this.peek().kind))throw new CompileError('E_RECORD_LABEL: expected static string projection key',this.peek());
      const key=this.readStaticRecordKey();this.expect(']');return key;
    }
    this.expect('.');return this.aggregateIdentifier();
  }
  aggregateProjection(){
    const at=this.peek(), aggregate=this.aggregateLocals.get(at.value);
    this.pos++;
    let key=this.readAggregateProjectionKey(aggregate);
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
    while(field.aggregate){
      key=this.readAggregateProjectionKey(field.aggregate);
      if(field.aggregate.kind==='ScalarMap'){
        if(key!=='size')throw new CompileError('E_MAP_SUBTYPE_METHOD: absent on static receiver',at);
        this.expect('(');this.expect(')');return {...field.aggregate.mapSize};
      }
      field=field.aggregate.fields.get(key);
      if(!field)throw new CompileError('E_NO_FIELD: '+key,at);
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
    if(module){this.pos++;this.expect('module');this.id();this.match('as');}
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
    while(this.peek().kind!=='eof'&&!(module&&this.peek().value==='end')){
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
        do{if(params.length>=128)throw new CompileError('parameter limit');this.expect('int');const v=this.id();if(params.includes(v)||this.nominalRecords.has(v))throw new CompileError('duplicate parameter '+v);params.push(v);}while(this.match(','));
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
      for(const [marker,token] of markers)this.guarantees.push({marker,token});
    }
    if(module)this.expect('end');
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
      const ops={rem:'%',mod:'mod',bitXor:'^'};
      if(name.kind!=='id'||!Object.hasOwn(ops,name.value))throw new CompileError('Integer.'+name.value+' is unsupported; use Integer.rem, Integer.mod or Integer.bitXor',name);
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
        if(!this.match(')')){do{if(args.length>=128)throw new CompileError('argument limit');args.push(this.expr());}while(this.match(','));this.expect(')');}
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

export function compileToIR(source) {
  const {tokens,ownershipBang}=lex(source);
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
  if(tokens.some(t=>t.kind==='id'&&t.value==='RawPointer'))
    return compileToIR(lowerReusableSlot(tokens,source));
  // Keep existing affine Future and ownership diagnostics ahead of the
  // unsupported-effect admission decision; never emit a synchronous guest.
  const suspension=tokens.find(t=>t.kind==='id'&&t.value==='suspends');
  if(suspension)throw new CompileError('E_SUSPENDS_UNSUPPORTED: scalar-v1 has no callable continuation lowering',suspension);
  const parser=new Parser(tokens);
  const parsed=parser.parse();
  try {
    const ir=createScalarIR(parsed);
    // A JS engine's BigInt storage and allocation behavior are not statically
    // controlled by this ESM backend. Never silently accept @noalloc.
    const allocation=parser.guarantees.find(x=>x.marker==='noalloc');
    if(allocation)throw new CompileError('E_NOALLOC: JS engine allocation effects are unverified',allocation.token);
    const copy=parser.guarantees.find(x=>x.marker==='nocopy');
    if(copy){
      // Whole-module, closed scalar proof. No aggregate projections, host
      // calls, arithmetic helpers or dynamic dispatch admitted in v1.
      const scalar=e=>e.kind==='int'||e.kind==='param'||
        (e.kind==='call'&&e.args.every(scalar));
      if(!ir.functions.every(f=>scalar(f.body)))
        throw new CompileError('E_NOCOPY: unproven payload-copy effects in scalar module',copy.token);
    }
    return ir;
  } catch (error) {
    // Keep the source frontend's stable diagnostics while preserving
    // strict "scalar IR" diagnostics for direct compileIR callers.
    if(error?.name==='ScalarIRError' && typeof error.message==='string' &&
       error.message.startsWith('error: scalar IR: ')) {
      throw new CompileError(error.message.slice('error: scalar IR: '.length));
    }
    throw error;
  }
}
export function compileIR(input) {
  return emitValidated(input,new Map()).code;
}
// Canonical checked IR includes exact function slots and call target indices.
// Full source and IR validation precede reuse; exports are rebuilt every time.
function emitValidated(input,prior) {
  const ir = validateScalarIR(input);
  const next=new Map();let emitted=0,reused=0;
  const fns = ir.functions;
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
      return '_f' + e.target + '(' + e.args.map(arg => lower(arg, depth+1)).join(',') + ')';
    }
    throw new CompileError('invalid IR expression');
  }
  const out = [
    '// Oreslang JS scalar subset. Signed i64 wrapping is PROVISIONAL, not proven Java parity.',
    'function _int(v){if(typeof v!=="bigint"||v<-(1n<<63n)||v>(1n<<63n)-1n)throw new TypeError("Oreslang int requires a signed i64 BigInt");return v;}',
  ];
  fns.forEach((f,i) => {
    const key=JSON.stringify([i,f]);
    let body=prior.get(key);
    if(body===undefined){
      const params=f.params.map((_,j)=>'_p'+j);
      body=['function _f'+i+'('+params.join(',')+'){',...params.map(p=>'_int('+p+');'),'return '+lower(f.body)+';','}'].join('\n');
      emitted++;
    }else reused++;
    next.set(key,body);out.push(body);
  });
  // String-literal export names prevent ECMAScript keyword collisions.
  fns.forEach((f,i) => {
    if (f.pub) out.push('export { _f' + i + ' as ' + JSON.stringify(f.name) + ' };');
  });
  return {code:out.join('\n')+'\n',next,emitted,reused};
}
/** One previous validated scalar module. No persisted cache or skipped type checking. */
export class IncrementalSession {
  #memo=new Map();
  build(source,{cold=false}={}){
    const result=emitValidated(compileToIR(source),cold?new Map():this.#memo);
    this.#memo=result.next;
    return {code:result.code,emitted:result.emitted,reused:result.reused};
  }
}
export function compile(source) {
  return compileIR(compileToIR(source));
}
export function check(source) {
  compile(source);
  return true;
}
