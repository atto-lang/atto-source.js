import {projectedWrapperPlans,emitProjectedCall} from './projected-wrapper-v1.mjs';
import {lowerForwarding} from './callback-forwarding.mjs';
import {attachReceiverMethod,checkScalarReceiver,lowerScalarReceivers,readReceiverBody,readScalarReceiver,scalarReceiverClasses} from './scalar-receiver.mjs';
import {booleanInstructions} from './text-pattern-v1.mjs';
import {regexDispatch} from './regex-dispatch-v1.mjs';
import {specializeLocalCalls} from './local-call-specialization.mjs';
import {hasPipeTemplateOpener,scanPipeTemplate} from './pipe-template-v1.mjs';
import {instantiateSharedReturnV1} from './shared-return-lifetime-v1.mjs';
import {selectCheckedI64KernelsV1} from './wasm-i64-kernel-v1.mjs';
import {lowerContextualScalar} from './contextual-scalar-v1.mjs';
import {selectTrapStatusProjection} from './trap-status-projection-v2.mjs';
import {identifierCharAt,isIdentifierStart,isIdentifierPart,isIdentifier} from './portable-unicode-identifier-v1.mjs';
import {joinModuleNames} from './module-names.mjs';
import {joinLibraryNames} from './library-names.mjs';
import {validateNamedStageBody,emitNamedStage} from './closed-named-stage.mjs';
import {lowerVerifiedQuantitySource} from './verified-quantity-source.mjs';
import {MEASURE_SOURCE,requestsMeasurePrelude} from './measure-prelude.mjs';
import {missingBangKeywordSeparator} from './bang-keyword-separator.mjs';
import {validLocalString,validateProgramIRV2,PROGRAM_IR_VERSION,PROGRAM_IR_DIALECT,PROGRAM_IR_INT_MODEL} from './program-ir-v2.mjs';
import {TESTING_SCALAR_SOURCE, TESTING_SCALAR_EXPORTS} from './compiler-owned-testing-scalar.mjs';
import {rejectExecutionDomains} from './execution-domain-admission.mjs';
import {checkSession} from './protocol-session.mjs';
import {rejectUnsupportedHttpActors} from './http-actor-admission.mjs';
import {isCoreConstructor,isProtectedPreludeIdentity,coreVariantPattern} from './automatic-prelude.mjs';
import {coreBooleanIntrinsic,isCoreBooleanUnit} from './core-boolean-intrinsics.mjs';
/**
 * Experimental Oreslang program-to-ESM v2 slice:
 * flat runtime modules, private/public functions, qualified calls, integer matches.
 * Standalone parser until the shared typed frontend and IR become available.
 * DOES NOT implement classes, actors, imports, or the type-only namespace grammar.
 */
const MAX_BYTES = 262144, MAX_TOKENS = 30000, MAX_DEPTH = 192;
const MIN = -(1n << 63n), MAX = (1n << 63n) - 1n;

const CLASS_METHOD_RESERVED=new Set([
  'default','new','class','export','import','null','this','super','extends','static',
  'constructor','prototype','__proto__','define','pub','as','end','self','int',
  'void','return','mut','private','actor','fnc','routine','bool','Symbol','let',
  'val','const','if','ifnot','unless','fi','then','else','guard','await','task','spawn','module','trait',
  'interface','type','rt','gen','generator','async','suspend','suspends','yield',
  'Iterator','AsyncIterator'
]);
const CLASS_METHOD_CALLABLE_KEYWORDS=new Set([
  'mtd','method','stop','do','done','loop','block','select','readch','writech',
  'nb','true','false'
]);
const GENERATOR_RESERVED=new Set([
  'import','from','as','extends','implements','try','catch','throw','raise','panic',
  'recover','finally','end','fi','if','ifnot','unless','do','else','then','new','spawn','stop','done',
  'await','rt','async','suspend','suspends','critical','gen','generator','nlex','trap',
  'actor','isoactor','def','fnc','routine','while','for','of','loop','block','break',
  'continue','yield','guard','super','elseif','elif','switch','match','matches','is','default',
  'eq','neq','nb','select','readch','writech','cb','shared','untrusted','type','types',
  'typeof','interface','trait','struct','impl','abstract','void','static','pub','private',
  'return','defer','val','const','let','mut','borrow','self','true','false','null','obj',
  'arr','Iterator','AsyncIterator','int','define','class','enum','pattern','module',
  'contract','conforms','namespace','gpu','cpu','quantum','over','structural','bool','pure',
  'Some','None','Ok','Err','using','requires','serial','critical-read','critical-write','nb-select'
]);
export class ProgramCompileError extends Error {
  constructor(message, loc, code=null) {
    super('error: program v2: ' + message + (loc ? ' at ' + loc.line + ':' + loc.col : ''));
    this.name = 'ProgramCompileError';
    // Stable contract diagnostics are opt-in; preserve legacy messages.
    this.code=code;
  }
}
const fail = (message, loc, code=null) => {throw new ProgramCompileError(message, loc, code);};
const sourceLineEnd = ch => ch==='\n'||ch==='\r'||ch==='\u0085'||ch==='\u2028'||ch==='\u2029';

/**
 * Align source-profile negotiation with Java CheckedI64SourceHeader.
 * Provisional JS arithmetic stays checked for unmarked source too, but a
 * malformed or displaced explicit opt-in must never be silently ignored.
 * Only actual line-comment tokens count; block/quoted lookalikes do not.
 */
function requireWellFormedCheckedI64Header(source, allowPipeStdout = false) {
  const directive='// oreslang:checked-i64-v1\n';
  const prefix='oreslang:checked-i64';
  const enabled=source.startsWith(directive);
  let depth=0,quote=null;
  for(let i=0;i<source.length;){
    const ch=source[i], next=source[i+1];
    if(quote!==null) {
      if(ch==='\\'&&i+1<source.length){i+=2;continue;}
      if(ch===quote)quote=null;
      i++;
      continue;
    }
    if(depth!==0) {
      if(ch==='/'&&next==='*'){depth++;i+=2;continue;}
      if(ch==='*'&&next==='/'){depth--;i+=2;continue;}
      i++;
      continue;
    }
    if(allowPipeStdout && hasPipeTemplateOpener(source,i)) {
      // A directive lookalike inside a static template is payload, not code.
      // The typed-local lexer independently restricts every dynamic hole.
      try { i=scanPipeTemplate(source,i,{collect:false}).end; }
      catch(error) { if(error instanceof SyntaxError)fail(error.message); throw error; }
      continue;
    }
    if(ch==='"'||ch==="'"){quote=ch;i++;continue;}
    if(ch==='/'&&next==='*'){depth=1;i+=2;continue;}
    if(ch==='/'&&next==='/'){
      let stop=i+2;
      while(stop<source.length&&!sourceLineEnd(source[stop]))stop++;
      let marker=i+2;
      while(marker<stop&&' \t\r\v\f'.includes(source[marker]))marker++;
      if(source.startsWith(prefix,marker)&&(!enabled||i!==0))
        fail('checked-i64-v1: malformed, duplicated, displaced or unsupported directive');
      i=stop;
      continue;
    }
    i++;
  }
  return enabled;
}
function validateSourceText(source) {
  // UTF-8 is never shorter than the source UTF-16 code-unit count. Reject
  // obviously oversized input before walking it or allocating an encoding.
  if(typeof source!=='string'||source.length>MAX_BYTES)
    fail('oversized or invalid source');
  // TextEncoder replaces lone UTF-16 surrogates. Reject before encoding so
  // comments and other lexically ignored regions cannot change byte identity.
  for(let i=0;i<source.length;i++){
    const unit=source.charCodeAt(i);
    if(unit===0)fail('NUL in source');
    if(unit===0x1b||unit===0x7f)
      fail('terminal control in source at UTF-16 offset '+i);
    if(unit===0x061c||unit===0x200e||unit===0x200f||
       (unit>=0x202a&&unit<=0x202e)||(unit>=0x2066&&unit<=0x2069))
      fail('bidirectional Unicode control in source at UTF-16 offset '+i);
    // All supported Unicode source line separators are handled consistently by the lexer and directive scanner.
    if(unit>=0xd800&&unit<=0xdbff){
      const lo=source.charCodeAt(i+1);
      if(!(lo>=0xdc00&&lo<=0xdfff))fail('invalid UTF-16 source');
      i++;
    }else if(unit>=0xdc00&&unit<=0xdfff)fail('invalid UTF-16 source');
  }
}
function normalizeProcessSymbolName(input) {
  if(typeof input!=='string'||input.length>1024)
    fail('Symbol source name exceeds normalization budget');
  for(let i=0;i<input.length;i++){
    const unit=input.charCodeAt(i);
    if(unit>=0xd800&&unit<=0xdbff){
      const lo=input.charCodeAt(i+1);
      if(!(lo>=0xdc00&&lo<=0xdfff))fail('unpaired UTF-16 surrogate in Symbol');
      i++;
    }else if(unit>=0xdc00&&unit<=0xdfff)fail('unpaired UTF-16 surrogate in Symbol');
  }
  const value=input.normalize('NFC');
  const bytes=new TextEncoder().encode(value).length;
  if(bytes<1||bytes>256)fail('Symbol name requires 1..256 UTF-8 bytes');
  for(const ch of value){
    const cp=ch.codePointAt(0);
    if(cp<0x20||(cp>=0x7f&&cp<=0x9f)||/[\p{Cf}\p{Zl}\p{Zp}]/u.test(ch)||
       cp===0x061c||cp===0x200e||cp===0x200f||
       (cp>=0x202a&&cp<=0x202e)||(cp>=0x2066&&cp<=0x2069))
      fail('control, line-separator, or bidi character in Symbol');
  }
  return value;
}
export function tokenizeCountedProfileSource(source) { return tokenize(source); }
// Separate opt-in lexer entry: only the closed scheduled profile consumes take! formals.
export function tokenizeScheduledUnwindSource(source) { return tokenize(source,true); }
// Explicit metadata lexer entry preserves source locations and ordinary
// trivia; default compiler tokenization still rejects annotation markers.
export function tokenizeClosedMetadataProfileSource(source) { return tokenize(source,false,true); }
// Raw source gaps survive decoding of literals without changing the public token shape.
const spacedTokens = new WeakSet();

// Only the checked dense compiler consumes this additional token.
export function tokenizeDenseSource(source) {
  return tokenize(source,false,false,false,false,true,false,true);
}

function tokenize(source, scheduledFutureFormals=false, metadataProfile=false, allowPipeStdout=false, allowPipeLocals=false, localConstSigil=false, captureOperands=false, dense=false) {
  validateSourceText(source);
  if (new TextEncoder().encode(source).length > MAX_BYTES) fail('oversized or invalid source');
  requireWellFormedCheckedI64Header(source,allowPipeStdout||allowPipeLocals);
  const result = [];
  let pos = 0, line = 1, col = 1;
  function advance() {
    const ch=source[pos];
    if(sourceLineEnd(ch)){if(ch!=='\n'||source[pos-1]!=='\r')line++;col=1;}
    else col++;
    pos++;
  }
  let spaced = false;
  function emit(kind, value, start) {
    if (result.length >= MAX_TOKENS) fail('token budget exceeded', start);
    result.push({kind, value, ...start});
    if (spaced) spacedTokens.add(result.at(-1));
  }
  // Recognize only an argument boundary of the existing closed literal stdio
  // profile. Bounded backwards scan; no arbitrary expression or metadata can
  // become a pipe value. The parser still checks capability, arity and scope.
  function directStdioLiteralBoundary() {
    let i=result.length-1, previous=0;
    const is=(at,kind,value)=>result[at]?.kind===kind&&result[at].value===value;
    while(is(i,'sym',',')) {
      if(++previous>=32)return false;
      i--;
      const t=result[i];
      if(t?.kind==='localString'||(t?.kind==='id'&&['true','false'].includes(t.value)))i--;
      else if(t?.kind==='int'){
        i--;
        if(is(i,'sym','-'))i--;
      }else return false;
    }
    return is(i,'sym','(')&&result[i-1]?.kind==='id'&&
      ['print','println','log'].includes(result[i-1].value)&&
      is(i-2,'sym','.')&&is(i-3,'id','stdio')&&
      !is(i-4,'sym','.');
  }
  while (pos < source.length) {
    const start = {line, col};
    spaced = pos > 0 && (source[pos-1] === " " || source[pos-1] === "\t");
    const c = source[pos];
    if (/\s/.test(c)||c==='\u0085') {advance(); continue;}
    if (source.startsWith('//',pos)) {
      while (pos < source.length && !sourceLineEnd(source[pos])) advance();
      continue;
    }
    if (source.startsWith('/*',pos)) {
      advance(); advance(); let nesting = 1;
      while (nesting && pos < source.length) {
        if (source.startsWith('/*',pos)) {
          if (++nesting > 64) fail('comment nesting exceeded',start);
          advance(); advance();
        } else if (source.startsWith('*/',pos)) {
          nesting--; advance(); advance();
        } else advance();
      }
      if (nesting) fail('unterminated comment',start);
      continue;
    }
    if (hasPipeTemplateOpener(source,pos)) {
      // Static literals only: explicit typed local initializer or existing
      // capability-checked stdout call. Other profiles/providers fail closed.
      const prefix=result.slice(-6).map(t=>t.value).join(' ');
      const stdoutLiteral=allowPipeStdout && (
        (['stdio . out . write (','process . stdout . write (','stdio . stdout . write ('].includes(prefix) &&
         result.slice(-6).every((t,i)=>t.kind===(i%2===0?'id':'sym')))||
        directStdioLiteralBoundary());
      const tail=result.slice(-4);
      const typedLocal=allowPipeLocals && tail.length===4 &&
        ['let','val','const'].includes(tail[0].value) && tail[0].kind==='id' &&
        ['string','String'].includes(tail[1].value) && tail[1].kind==='id' &&
        tail[2].kind==='id' && tail[3].kind==='sym' && tail[3].value==='=';
      const admitted=stdoutLiteral||typedLocal;
      let literal;
      try { literal=scanPipeTemplate(source,pos,{collect:admitted,staticOnly:admitted&&!typedLocal}); }
      catch(error) {
        if(error instanceof SyntaxError)fail(error.message,start);
        throw error;
      }
      if(!admitted)
        fail('E_PIPE_TEMPLATE_BACKEND_UNSUPPORTED: typed String and checked-provider lowering required',start);
      if(literal.holes!==0&&typedLocal){
        if(literal.holes!==literal.ranges.length||literal.holes>8||
           literal.segments.length!==literal.holes+1||
           literal.segments.some(v=>!validLocalString(v)))
          fail('E_PIPE_TEMPLATE_PROFILE: bounded scalar interpolation required',start);
        // A first checked-expression slice: a bound i64 +/- a canonical
        // nonnegative decimal literal. Do not admit calls, mutation or coercion.
        const holes=literal.ranges.map(r=>{
          const value=source.slice(r.begin,r.end).trim();
          const identifier=n=>n.length<=64&&isIdentifier(n);
          if(identifier(value))return {kind:'variable',name:value};
          const parts=/^([^+\-\r\n]+?)[ \t]*([+-])[ \t]*(0|[1-9][0-9]{0,18})$/u.exec(value);
          const name=parts?.[1].trim();
          if(!parts||!identifier(name)||BigInt(parts[3])>MAX)
            fail('E_PIPE_TEMPLATE_PROFILE: only bound scalar identifiers or checked i64 +/- literal admitted',start);
          return {kind:'binary',op:parts[2],left:{kind:'variable',name},right:{kind:'int',value:parts[3]}};
        });
        while(pos<literal.end)advance();
        emit('pipeString','<pipe-string>',start);
        result.at(-1).segments=literal.segments;
        result.at(-1).holes=holes;
        continue;
      }
      const value=literal.segments[0];
      if(literal.holes!==0||literal.segments.length!==1||!validLocalString(value))
        fail('E_STRING_PROFILE: invalid Unicode or byte budget',start);
      while(pos<literal.end)advance();
      emit('localString','<local-string>',start);
      result.at(-1).literal=value;
      continue;
    }
    if (c==='#') {
      advance();
      let value='';
      const quote=source[pos];
      if(quote==='"'||quote==="'"){
        advance();
        let closed=false;
        while(pos<source.length){
          if(source[pos]===quote){advance();closed=true;break;}
          let ch=source[pos];
          if(ch==='\n'||ch==='\r')fail('raw newline in quoted Symbol literal',start);
          advance();
          if(ch==='\\'){
            if(pos>=source.length)fail('unterminated quoted Symbol escape',start);
            const escaped=source[pos];advance();
            if(escaped==='u'){
              let code=0;
              for(let i=0;i<4;i++){
                if(pos>=source.length)fail('incomplete Unicode Symbol escape',start);
                const digit=source[pos];advance();
                const hex=digit>='0'&&digit<='9'?digit.charCodeAt(0)-48:
                  digit>='a'&&digit<='f'?digit.charCodeAt(0)-87:
                  digit>='A'&&digit<='F'?digit.charCodeAt(0)-55:-1;
                if(hex<0)fail('invalid Unicode Symbol escape',start);
                code=(code<<4)|hex;
              }
              ch=String.fromCharCode(code);
            }else if(escaped==='n')ch='\n';
            else if(escaped==='r')ch='\r';
            else if(escaped==='t')ch='\t';
            else if(escaped==='"'||escaped==="'"||escaped==='\\')ch=escaped;
            else fail('invalid quoted Symbol escape',start);
          }
          value+=ch;
        }
        if(!closed)fail('unterminated quoted Symbol literal',start);
        value=normalizeProcessSymbolName(value);
      }else{
        if(pos>=source.length||!/[A-Za-z_]/.test(source[pos]))
          fail("expected Symbol name immediately after '#'",start);
        while(pos<source.length&&/[A-Za-z0-9_]/.test(source[pos])){
          value+=source[pos];advance();
        }
        if(value.length>128)fail('unquoted Symbol literal exceeds 128 ASCII bytes',start);
        value=normalizeProcessSymbolName(value);
      }
      emit('symbol',value,start);
    } else if(c==='"'&&result.at(-1)?.value==='('&&result.at(-2)?.value==='Error'&&
              result.at(-3)?.value==='new'&&['throw','throw!','raise','raise!','panic','panic!'].includes(result.at(-4)?.value)){
      // Only a bounded literal core Error message, not a general string expression.
      advance();let message='';
      while(pos<source.length&&source[pos]!=='"'){
        const ch=source[pos];
        if(ch==='\\'||sourceLineEnd(ch)||ch.charCodeAt(0)<32||ch.charCodeAt(0)>126)
          fail('E_ERROR_MESSAGE: only unescaped printable ASCII Error literals are admitted',start);
        if(message.length>=256)fail('E_ERROR_MESSAGE: literal exceeds 256 bytes',start);
        message+=ch;advance();
      }
      if(pos>=source.length)fail('E_ERROR_MESSAGE: unterminated Error literal',start);
      advance();emit('errorMessage',message,start);
    } else if ((c==='"' || c==="'") && result.length && result[result.length-1].value==='from') {
      // Quoted strings are *only* admissible in the compiler-owned std import
      // declaration below. General string expressions remain unsupported.
      const quote=c;
      advance();
      let value='';
      while(pos < source.length && source[pos] !== quote) {
        const ch=source[pos];
        if(ch==='\\'||ch==='\n'||ch==='\r'||ch.charCodeAt(0)<32)
          fail('invalid or escaped module import string',start);
        value+=ch;advance();
        if(value.length>128)fail('module import path exceeds 128 bytes',start);
      }
      if(pos>=source.length)fail('unterminated module import string',start);
      advance();emit('str',value,start);
    } else if(c==='"'||c==="'"){
      const quote=c;
      advance();let value='';
      let unknownEscape=false;
      while(pos<source.length&&source[pos]!==quote){
        let ch=source[pos];advance();
        if(sourceLineEnd(ch)||ch.charCodeAt(0)<32)
          fail('E_STRING_PROFILE: raw control in string',start);
        if(ch==='\\'){
          if(pos>=source.length)fail('E_STRING_ESCAPE: truncated escape',start);
          ch=source[pos];advance();
          if(sourceLineEnd(ch))fail('E_STRING_ESCAPE: multiline continuation unsupported',start);
          if(!['u','n','t','r','\\','"',"'"].includes(ch))unknownEscape=true;
          if(ch==='u'){
            const hex=source.slice(pos,pos+4);
            if(!/^[0-9A-Fa-f]{4}$/.test(hex))fail('E_STRING_ESCAPE: invalid Unicode escape',start);
            ch=String.fromCharCode(parseInt(hex,16));
            for(let i=0;i<4;i++)advance();
          }else ch=ch==='n'?'\n':ch==='r'?'\r':ch==='t'?'\t':ch;
        }
        value+=ch;
        if(value.length>256)fail('E_STRING_PROFILE: local string exceeds 256 bytes',start);
      }
      if(pos>=source.length)fail('E_STRING_PROFILE: unterminated string',start);
      if(!validLocalString(value))fail('E_STRING_PROFILE: invalid Unicode or byte budget',start);
      advance();
      // Never let quoted payload text masquerade as a keyword or delimiter.
      emit('localString','<local-string>',start);
      result.at(-1).literal=value;
      if(unknownEscape)result.at(-1).unknownEscape=true;
    } else if (c==='⧖'||c==='∂') {
      emit('id','suspends',start); result.at(-1).lexeme=c; advance();
    } else if (isIdentifierStart(identifierCharAt(source,pos))) {
      let word = '';
      while (pos < source.length && isIdentifierPart(identifierCharAt(source,pos))) {
        const ch=identifierCharAt(source,pos);word+=ch;for(let j=0;j<ch.length;j++)advance();
      }
      if (word.length > 128) fail('identifier limit',start);
      // Match adjacent identifier tokens, not comment or literal text.
      if (word==='fail' && result.at(-1)?.kind==='id' && result.at(-1).value==='rt')
        fail('E_REMOVED_RT_FAIL: use typed throw! or raise!',result.at(-1));
      if (word==='unsafe') fail('E_UNSAFE_UNSUPPORTED: unsafe effects and native grants are unavailable in JS guest code',start);
      // Never parse a contextual ownership bang as a macro or ordinary call;
      // only local scalar plans may discharge a captureTake token.
      if (missingBangKeywordSeparator(word, source.slice(pos)))
        fail('E_BANG_KEYWORD_WHITESPACE: ASCII whitespace required after '+word+'!',start);
      if(!dense && word==='mut' && source[pos]==='!' && source[pos+1]!=='=' &&
         !(source.startsWith('!eq',pos)&&!isIdentifierPart(identifierCharAt(source,pos+3)))) advance();
      if (['copy','take','move','borrow','share'].includes(word) && source[pos]==='!' &&
          source[pos+1]!=='=' &&
          !(source.slice(pos+1,pos+3)==='eq' && !isIdentifierPart(identifierCharAt(source,pos+3))))
        {
          if(dense&&word==='borrow'){advance();emit('borrow','borrow!',start);continue;}
          if(captureOperands&&word==='take'){advance();emit('captureTake','take!',start);continue;}
          else if(scheduledFutureFormals&&word==='take'){advance();word='take!';}
          else if(word==='copy'){advance();word+='!';if(source[pos]==='!'){advance();word+='!';}}
          else fail('OWNERSHIP_BANG_BACKEND_UNSUPPORTED: typed ownership and worker transfer lowering required',start);
        }
      // Canonical bang exceptional control requires typed Error/Result and
      // checked guest unwind; no fallback to an ordinary JS exception.
      if(['trap','throw','raise','panic'].includes(word) && source[pos]==='!' &&
         source[pos+1]!=='=' && !(source.startsWith('!eq',pos)&&!isIdentifierPart(identifierCharAt(source,pos+3))))
        {
          const preserveSuffix=word==='trap'&&source[pos+1]==='?';
          if(!/[ \t\r\n\v\f]/.test(source[pos+(preserveSuffix?2:1)]??''))
            fail('E_BANG_KEYWORD_WHITESPACE: ASCII whitespace required after '+word+(preserveSuffix?'!?':'!'),start);
          if(word==='trap'&&!['=','|>','return','('].includes(result.at(-1)?.value))
            fail('EXCEPTION_BANG_BACKEND_UNSUPPORTED: typed guest effects and Result lowering required',start);
          if(word!=='trap'&&!['{',';','then','else','do'].includes(result.at(-1)?.value))
            fail('EXCEPTION_BANG_BACKEND_UNSUPPORTED: exceptional control must be a statement',start);
          advance();word+='!';
          if(preserveSuffix){advance();word+='?';}
        }
      // Reject all unsupported protected state declarations before scalar artifacts exist.
      if (word==='state' &&
          ((result.at(-1)?.kind==='id' && result.at(-1).value==='define') ||
           (result.at(-1)?.kind==='id' && result.at(-1).value==='pub' && result.at(-2)?.kind==='id' && result.at(-2).value==='define')))
        fail('STATE_CONTAINER_BACKEND_UNSUPPORTED: typed protected-state loans and native ESM lowering required',start);
      if(word==='regex'&&source[pos]==='!'&&source[pos+1]!=='='&&
         !(source.startsWith('!eq',pos)&&!isIdentifierPart(identifierCharAt(source,pos+3)))){
        if(!/[ \t\r\n\v\f]/.test(source[pos+1]??''))fail('E_REGEX_SEPARATOR',start);
        advance();emit('sym','regex!',start);continue;
      }
      if(word==='return'&&source[pos]==='?'){
        advance();word+='?';
        if(source[pos]==='='){advance();word+='=';}
        emit('sym',word,start);
        continue;
      }
      emit('id',word==='susp'?'suspends':word,start);
      if(word==='susp')result.at(-1).lexeme=word;
    } else if (/[0-9]/.test(c)) {
      let number = '';
      while (pos < source.length && /[0-9_]/.test(source[pos])) {
        number += source[pos]; advance();
      }
      if (number.length > 64 || !/^[0-9]+(?:_[0-9]+)*$/.test(number)) fail('invalid int literal',start);
      if(source[pos]==='.' && /[0-9]/.test(source[pos+1]??'')){
        number+='.';advance();
        while(pos<source.length && /[0-9]/.test(source[pos])){number+=source[pos];advance();}
        if(number.length>128||!Number.isFinite(Number(number.replaceAll('_',''))))fail('invalid float literal',start);
        emit('float',number.replaceAll('_',''),start);
      }else emit('int',number,start);
    } else if (source.startsWith('&&',pos) || source.startsWith('||',pos)) {
      // Atto's symbolic boolean operators are aliases of the existing
      // lazy `and`/`or` IR. Never lower these to eager JS bitwise ops.
      const spelling=source.slice(pos,pos+2);
      emit('id',spelling==='&&'?'and':'or',{...start,spelling});
      advance(); advance();
    } else if (['<=','>=','==','!='].some(op=>source.startsWith(op,pos))) {
      emit('sym',source.slice(pos,pos+2),start); advance(); advance();
    } else if (source.startsWith('->',pos) || source.startsWith('<-',pos) || source.startsWith('::',pos) || source.startsWith('|>',pos)) {
      emit('sym',source.slice(pos,pos+2),start); advance(); advance();
    } else if (c==='•') {
      emit('sym',c,start); advance();
    } else if (c==='%') {
      fail("'%' is reserved and is not AttoLang source syntax; use Integer.rem(a, b) or Integer.mod(a, b)",start);
    } else if (source.startsWith('^?',pos)) {
      const marker=source.startsWith('^?=',pos)?'^?=':'^?';
      emit('sym',marker,start);
      for(let n=0;n<marker.length;n++)advance();
    } else if (source.startsWith('^^',pos)) {
      emit('sym','^^',start); advance(); advance();
    } else if (c==='@' && (metadataProfile===true || localConstSigil===true || /^@(?:requires|ensures)\b/.test(source.slice(pos,pos+10)))) {
      emit('sym',c,start); advance();
    } else if ('(){}[]:,;+-*/=.<>!¬?^&|$'.includes(c)) {
      emit('sym',c,start); advance();
    } else fail('unsupported character',start);
  }
  emit('eof','<eof>',{line,col});
  return result;
}
/**
 * JS program-v2 supports a restricted tagged Option/Result value ABI,
 * but has no compiler-owned guest throw/raise/panic classification or trap
 * unwind boundary. Reject source trap before resolution/ESM publication.
 * Match lexer tokens, never raw text: comments containing 'trap' are inert.
 */
function rejectUnsupportedTrapEffect(tokens) {
  const admitted = new Set();
  for (let i=0;i<tokens.length;i++) {
    const token=tokens[i];
    if (token.kind==='id' && (['trap','trap!','trap!?'].includes(token.value))) {
      // Only the statically validated inferred local binding slice is admitted.
      // All other contexts retain the existing fail-closed admission.
      if(tokens[i-3]?.value==='val'&&tokens[i-2]?.kind==='id'&&tokens[i-1]?.value==='='){admitted.add(i);continue;}
      // Closed typed Result<int,Error> locals are the same validated trap IR.
      if((tokens.slice(i-9,i-2).map(t=>t.value).join(' ')==='val Result < int , Error >'||tokens.slice(i-9,i-2).map(t=>t.value).join(' ')==='val Result < bool , Error >'||tokens.slice(i-12,i-2).map(t=>t.value).join(' ')==='val Result < Option < int > , Error >')&&tokens[i-2]?.kind==='id'&&tokens[i-1]?.value==='='){admitted.add(i);continue;}
      // A nested trap may only follow the opening parentheses of an already
      // admitted trap operand. The typed parser still validates the whole tree.
      let outer=i-1;
      while(tokens[outer]?.value==='(')outer--;
      if(outer<i-1&&admitted.has(outer)){admitted.add(i);continue;}
      if(token.value==='trap!'&&tokens[i-1]?.value==='|>')continue;
      if(tokens[i-1]?.value==='return'&&tokens[i+1]?.kind==='id'&&
         tokens.slice(i+2,i+10).map(t=>t.value).join(' ')==='. unwrap ( ) |> match < int'&&tokens[i+10]?.value==='>'&&tokens[i+11]?.value==='over')continue;
      fail('trap requires verified ordinary-throw effect and cleanup lowering; Option/Result values alone are not a trap boundary',token);
    }
  }
}
function rejectUnsupportedStaticSelect(tokens) {
  const startsStaticSelect = next =>
    next && ['{','over','first','fair','random'].includes(next.value);
  for (let i=0;i<tokens.length;i++) {
    const token=tokens[i];
    if (token.kind==='id' && token.value==='select' &&
        startsStaticSelect(tokens[i+1])) {
      fail(
        'static select requires checked Channel/Future arbitration, actor-lane continuation, ownership and cancellation lowering in the JS backend',
        token
      );
    }
  }
}
// Bounded explicit lifetime signature admission. The only understood body
// is a direct shared return of an original parameter. Even this remains
// artifact-free until the production guest loan ABI is implemented.
function rejectExplicitLifetimeSignature(tokens, begin, fail) {
  let end=begin;
  while(end<tokens.length&&end-begin<280&&!['>','(', '{',';','<eof>'].includes(tokens[end].value))end++;
  if(tokens[end]?.value!=='>'||!tokens.slice(begin,end).some((t,i)=>
    t.kind==='id'&&['lt','lifetime'].includes(t.value)&&tokens[begin+i+1]?.value==='!'))return;
  const pos=tokens[begin];
  const invalid=why=>fail(why,pos,'E_LIFETIME');
  const unsupported=()=>fail('generic shared-return signature requires typed borrow-result guest lowering',pos,'E_LIFETIME_GUEST_UNSUPPORTED');
  const at=i=>tokens[i]?.value;
  const word=i=>tokens[i]?.kind==='id'?tokens[i].value:null;
  const reserved=name=>GENERATOR_RESERVED.has(name)||CLASS_METHOD_RESERVED.has(name)||isProtectedPreludeIdentity(name);
  const types=[],regions=[];
  let p=begin;
  while(p<end){
    const name=word(p);
    if(name===null)invalid('expected generic binder');
    if(['lt','lifetime'].includes(name)&&at(p+1)==='!'){
      const bang=tokens[p+1],id=tokens[p+2];
      if(!id||id.kind!=='id'||bang.line!==tokens[p].line||bang.col!==tokens[p].col+name.length||
        (id.line===bang.line&&id.col<=bang.col+1))invalid('lifetime binder requires contiguous bang and a separator');
      if(id.value==='static'||reserved(id.value)||regions.includes(id.value))invalid('duplicate or reserved lifetime binder');
      regions.push(id.value);p+=3;
    }else{
      if(reserved(name)||types.includes(name))invalid('invalid generic type binder');
      types.push(name);p++;
    }
    if(p===end)break;
    if(at(p)!==','||p+1>=end)invalid('malformed generic binder list');
    p++;
  }
  if(regions.length>64||types.length>4)fail('too many lifetime/type binders',pos,'E_SOURCE_LIMIT');
  const borrow=j=>{
    if(word(j)!=='Borrow'||at(j+1)!=='<'||at(j+3)!==','||word(j+4)!=='lt'||
      at(j+5)!=='='||at(j+7)!=='>')unsupported();
    const ty=types.indexOf(word(j+2)),lt=regions.indexOf(word(j+6));
    if(ty<0)invalid('unknown generic pointee type');
    if(lt<0)invalid('unbound lifetime or unproved static lifetime');
    return {ty,lt};
  };
  p=end+1;
  if(at(p++)!=='(')unsupported();
  const params=[];
  let flag=null;
  if(word(p)==='bool'&&word(p+1)!==null&&at(p+2)===','){
    flag=word(p+1);if(reserved(flag))invalid('invalid selector parameter');p+=3;
  }
  while(true){
    const type=borrow(p),name=word(p+8);
    if(name===null)unsupported();
    if(name===flag||reserved(name)||params.some(x=>x.name===name))invalid('duplicate or reserved parameter');
    if(params.length===64)fail('too many borrowed inputs',pos,'E_SOURCE_LIMIT');
    params.push({...type,name});
    p+=9;
    if(at(p)===')'){p++;break;}
    if(at(p++)!==',')unsupported();
  }
  if(![':', '->'].includes(at(p)))unsupported();
  const result=borrow(p+1);p+=9;
  if(at(p)!=='{')unsupported();
  let returned;
  if(flag!==null){
    if(word(p+1)!=='if'||word(p+2)!==flag||at(p+3)!=='{'||
      word(p+4)!=='return'||at(p+6)!==';'||at(p+7)!=='}'||
      word(p+8)!=='return'||at(p+10)!==';'||at(p+11)!=='}')unsupported();
    returned=[word(p+5),word(p+9)];
  }else{
    if(word(p+1)!=='return'||at(p+3)!==';'||at(p+4)!=='}')unsupported();
    returned=[word(p+2)];
  }
  const origins=[];
  for(const name of returned){
    const slot=params.findIndex(x=>x.name===name);
    if(slot<0)invalid('return is not an original borrowed parameter');
    if(params[slot].ty!==result.ty)invalid('returned pointee type differs');
    if(!origins.includes(slot))origins.push(slot);
  }
  // Use the actual shared-return host verifier for every possible origin.
  // These one-point dummy caller facts check universal signature bounds only,
  // never grant a concrete caller loan or authorize guest emission.
  const proof=instantiateSharedReturnV1(1,regions.length,params.map(x=>x.lt),result.lt,
    origins,[],params.map(()=>0n),params.map(()=>1n),0n);
  if(proof.status!=='ACCEPTED')invalid('returned parameter lifetime is not universally justified');
  unsupported();
}

class Parser {
  constructor(tokens,coreBooleanModules=new Set(),onWarning=()=>{},trapOptionalV2=false) {this.onWarning=onWarning;this.trapOptionalV2=trapOptionalV2;this.tokens = tokens;this.i = 0;this.depth = 0;this.expressions = 0;this.statementNodes = 0;this.coreBooleanModules=coreBooleanModules;this.scalarDenotations=new Map();this.literalDenotations=new Map();this.denotationTargets=new Map();this.patternConstants=new Map();this.patternEnums=new Map();this.patternUses=new Set();this.patternTypeNames=new Set();this.patternTypeAliases=new Map();this.patternAliasUses=new Set();this.unaryAliases=new Set();this.scalarGenericNames=new Set();}
  peek() {return this.tokens[this.i];}
  eat(s) {if(this.peek().value === s) {this.i++; return true;} return false;}
  expect(s) {if(!this.eat(s)) fail('expected ' + s + ', found ' + this.peek().value,this.peek());}
  // Task-local updates use the same explicit form as ordinary locals.
  updateAhead() {
    const at=k=>this.tokens[this.i+k];
    return at(0)?.value==='set'&&at(1)?.kind==='id'&&at(2)?.value==='<-';
  }
  updateName() {
    this.expect('set');
    const name=this.name();this.expect('<-');return name;
  }
  name() {
    const t = this.peek();
    if (t.kind !== 'id' || !(isIdentifier(t.value)||t.modulePath) || t.value==='ifnot'||t.value==='unless'||t.value==='suspends') fail('identifier expected',t);
    this.i++; return t.value;
  }
  generatorIdentifier() {
    const t=this.peek(),value=t.value;
    if(t.kind!=='id'||!isIdentifier(value)||GENERATOR_RESERVED.has(value))
      fail('invalid or reserved generator identifier '+value,t);
    this.i++;return value;
  }
  classIdentifier() {
    const t=this.peek(),value=t.value;
    if(t.kind!=='id'||!isIdentifier(value)||CLASS_METHOD_RESERVED.has(value)||
       value==='Option'||value==='Result'||value==='Integer')
      fail('invalid or reserved class/member identifier '+value,t);
    this.i++;return value;
  }
  callableName() {
    const t=this.peek(),value=t.value;
    if(t.kind!=='id'||!isIdentifier(value)||
       (CLASS_METHOD_RESERVED.has(value)&&!CLASS_METHOD_CALLABLE_KEYWORDS.has(value)))
      fail('invalid or reserved callable name '+value,t);
    this.i++;return value;
  }
  eatMethodMarker() {
    const marker=this.peek().value;
    if(marker!=='mtd'&&marker!=='method'&&marker!=='fnc')return false;
    const next=this.tokens[this.i+1],after=this.tokens[this.i+2];
    const prefix=next?.value==='<' || (['int','bool','void'].includes(next?.value)&&['<-','•'].includes(after?.value));
    if(prefix){
      if(marker==='method')fail('obsolete method introducer; use mtd',this.peek());
      this.i++;return true;
    }
    const isMarker=value=>value==='mtd'||value==='method'||value==='fnc';
    const following=this.tokens[this.i+3];
    if(next?.kind==='id'&&isMarker(next.value)&&after?.kind==='id'&&
       (following?.value==='('||following?.value==='<'))
      fail('DUPLICATE_METHOD_INTRODUCER: use one instance marker',this.peek());
    if(!next||next.kind!=='id')return false;
    // Reject obsolete generic-looking declarations too, without enabling generic methods.
    if(marker==='method'&&(after?.value==='('||after?.value==='<'))
      fail('OBSOLETE_METHOD_INTRODUCER: obsolete method introducer; use mtd or a bare method name',this.peek());
    if(after?.value!=='(')return false;
    const value=next.value;
    if(CLASS_METHOD_RESERVED.has(value)&&!CLASS_METHOD_CALLABLE_KEYWORDS.has(value))
      return false;
    this.i++;return true;
  }
  // A parenthesized scalar remains an ordinary argument. Only an explicit
  // fixed tuple (comma or empty) or a brace Record gets apply metadata.
  immediateApplyTupleAhead() {
    if(this.peek().value!=='(')return false;
    if(this.tokens[this.i+1]?.value===')')return true;
    let depth=0;
    for(let i=this.i+1;i<this.tokens.length&&i-this.i<=MAX_TOKENS;i++){
      const v=this.tokens[i].value;
      if(['(','[','{'].includes(v))depth++;
      else if([')',']','}'].includes(v)){
        if(depth===0)return false;
        depth--;
      }else if(v===','&&depth===0)return true;
    }
    return false;
  }
  immediateApplyProduct() {
    const record=this.eat('{');
    if(!record)this.expect('(');
    const close=record?'}':')',args=[];
    if(!this.eat(close)){
      do{
        if(args.length>=128)fail('argument limit',this.peek());
        let name=null;
        if(record){
          name=this.name();
          // Record fields may use contiguous :=; ordinary named actuals
          // still reject Pair expressions and Tuple elements stay whole.
          const colon=this.peek();
          if(this.eat(':')){
            if(this.peek().value==='='){
              const equals=this.peek();
              if(colon.line!==equals.line||colon.col+1!==equals.col)
                fail('expected contiguous := Record field separator',equals);
              this.i++;
            }
          }else if(!this.eat('='))fail('expected static Record field separator',this.peek());
        }
        args.push({name,expr:this.expression()});
        if(this.eat(close))break;
        this.expect(',');
        if(this.eat(close))break;
      }while(true);
    }
    this.expect(')');
    return {args,applyProduct:record?'record':'tuple'};
  }
  storedApplyProductFactory() {
    const factory=this.name();
    this.expect('.');this.expect('of');this.expect('(');
    const fields=[],seen=new Set();
    if(!this.eat(')')){
      do {
        if(fields.length>=32)fail('E_STORED_APPLY_PROFILE: Product field limit',this.peek());
        let name=null;
        if(factory==='Record'){
          name=this.name();
          if(seen.has(name))fail('duplicate Record field '+name,this.peek());
          seen.add(name);
          const colon=this.peek(),equals=this.tokens[this.i+1];
          if(colon.value!==':'||equals?.value!=='='||colon.line!==equals.line||colon.col+1!==equals.col)
            fail('E_STORED_APPLY_PROFILE: Record.of requires contiguous := fields',colon);
          this.i+=2;
        }
        fields.push({name,expr:this.expression()});
        if(this.eat(')'))break;
        this.expect(',');
        if(this.eat(')'))break;
      }while(true);
    }
    return {factory,fields};
  }
  // Only standalone roots and explicit groups may acquire bare call commas.
  // Program-v2 does not admit ordinary numeric module/member properties in
  // this expression path; never grant a nominal/module receiver bare dispatch.
  // Marker recognition uses token locations, never overload arity.
  invocationAt(i) {
    const [prev,a,b,c]=this.tokens.slice(i-1,i+3);
    if(!prev||!a||!b||!c||prev.line!==a.line||a.line!==b.line||
       a.col+a.value.length!==b.col)return false;
    if(a.value==='do'&&b.value==='!')return a.col>prev.col+prev.value.length;
    if(a.col!==prev.col+prev.value.length)return false;
    if(a.value==='::')return b.value==='do';
    if(a.value!=='.'||!['do','!'].includes(b.value))return false;
    // Ordinary receivers can have an actual method named do.
    return b.value!=='do'||(c.value!=='.'&&(c.value!=='('||c.col>b.col+2));
  }
  explicitArgs(allowSlots=false) {
    let marker=this.tokens[this.i+1];
    this.i+=2;
    if(marker.value==='do'&&this.peek().value==='!'&&this.peek().line===marker.line&&
       this.peek().col===marker.col+2)marker=this.tokens[this.i++];
    const next=this.peek();
    if([';',')','|>'].includes(next.value)){
      if(marker.value!=='!')fail('E_INVOKE_ZERO: use do! for a zero-argument call',marker);
      return [];
    }
    if(next.line!==marker.line||next.col<=marker.col+marker.value.length||
       (marker.value==='do'&&next.value==='!'))
      fail('E_INVOKE: separate arguments from the marker',next);
    return this.argumentsAfterOpen(marker.line,allowSlots,true);
  }
  // Called only for a selected virtual operation. A short argument list
  // may collect commas only at a root or in an explicit expression group.
  virtualArgs(slots,allowBare){
    const member=this.tokens[this.i-1],next=this.peek();
    // A separated group is the first operand of a bare call.
    if((!allowBare||next.col===member.col+member.value.length&&next.line===member.line)&&this.eat('(')){
      if(this.peek().value===')')fail('E_INVOKE_ZERO: empty virtual call requires !',member);
      return this.argumentsAfterOpen(null,slots);
    }
    // A terminal call cannot acquire another invocation marker. A separate
    // :: token followed by a comma is still a legal whole partial slot.
    if(member.value==='call'&&this.invocationAt(this.i))
      fail('E_VIRTUAL_CHAIN: invocation marker must be terminal',next);
    if(this.invocationAt(this.i))return this.explicitArgs(slots);
    if(next.value==='!'&&next.line===member.line&&next.col===member.col+member.value.length){
      this.i++;
      if(![';',')','|>'].includes(this.peek().value))
        fail('E_INVOKE_ZERO: bare member! takes no operands',this.peek());
      return [];
    }
    if([';',')','|>'].includes(next.value))
      fail('E_INVOKE_ZERO: empty virtual call requires !',member);
    if(!allowBare||next.line!==member.line||next.col<=member.col+member.value.length||next.value==='!')
      fail('E_VIRTUAL_PATH: group nested calls and separate virtual arguments',next);
    return this.argumentsAfterOpen(member.line,slots,true);
  }
  namedItemAt(i) {
    const first=this.tokens[i], next=this.tokens[i+1];
    if(!next||!spacedTokens.has(first)||first.line!==next.line)return false;
    if(first.value===':')return next.kind==='id'&&next.col===first.col+1;
    return first.kind==='id'&&(next.value==='='||
      (next.value===':'&&next.col===first.col+first.value.length));
  }
  endRoot() {
    if(this.namedEnd===this.i){this.namedEnd=undefined;return;}
    this.expect(';');
  }
  bareRootExpression(grouped=false) {
    const t=this.tokens,i=this.i;
    // Constructors share the same argument boundary and lexical rules.
    const prefixNew=t[i].value==='new'&&t[i+1]?.kind==='id';
    const virtualNew=t[i].kind==='id'&&t[i+1]?.value==='::'&&t[i+2]?.value==='new';
    if(prefixNew||virtualNew){
      const first=i+(prefixNew?2:3);
      if(this.namedItemAt(first)){
        const head=t[first-1];
        let start=i;
        while(start>0&&t[start-1].line===head.line)start--;
        const indent=t[first].line===head.line?0:t[first].col;
        if(indent&&indent<=t[start].col)fail('expected indented constructor arguments',t[first]);
        if(prefixNew)this.expect('new');
        const name=this.name();
        if(virtualNew){this.expect('::');this.expect('new');}
        const layout={indent};
        const args=this.argumentsAfterOpen('root',false,false,true,layout);
        if(!layout.commas&&!grouped&&(this.peek().kind==='eof'||this.peek().line>t[this.i-1].line))
          this.namedEnd=this.i;
        else if(this.peek().value!==(grouped?')':';'))fail('expected end of constructor call',this.peek());
        const receiver={kind:'newClass',name,args};
        (this.freshConstructions??=[]).push(receiver);
        return receiver;
      }
    }
    // Resolve an explicitly bound self invocation before interpreting a
    // same-named member as a file function or a virtual transformation.
    if(t[i].value==='self'&&t[i+1]?.value==='.'&&t[i+2]?.kind==='id'){
      const marker=this.invocationAt(i+3);
      const call=t[i+3]?.value==='::'&&t[i+4]?.value==='call';
      if(marker||call){
        this.i+=2;
        const name=this.callableName();
        if(call){
          if(!this.scopedCallAhead())fail('expected contiguous ::call',this.peek());
          this.i+=2;
        }
        const args=call?this.virtualArgs(false,true):this.explicitArgs();
        return this.expression(0,{kind:'selfCall',name,args},true);
      }
    }
    if(t[i].kind==='id'&&!['new','true','false','copy!','copy!!'].includes(t[i].value)){
      const scoped=t[i+1]?.value==='::';
      if(t[i+1]?.value==='!'&&t[i].line===t[i+1].line&&
         t[i].col+t[i].value.length===t[i+1].col&&[';',')','|>'].includes(t[i+2]?.value)){
        const name=this.name();
        this.i++;
        return this.expression(0,{kind:'call',qualifier:null,name,args:[]},true);
      }
      // ::ref forms a reference. Require a contiguous path and a complete
      // expression so it cannot swallow operands or a trailing invocation.
      const method=t[i+1]?.value==='.'&&t[i+2]?.kind==='id';
      const sep=method?i+3:i+1;
      if(method&&t[i+2].value!=='do'&&t[sep]?.value==='!'&&[';',')'].includes(t[sep+1]?.value)&&
         t[sep].line===t[sep-1].line&&t[sep].col===t[sep-1].col+t[sep-1].value.length){
        const qualifier=this.name();this.expect('.');const name=this.name();this.expect('!');
        return {kind:'call',qualifier,name,args:[]};
      }
      if(t[sep]?.value==='::'&&t[sep+1]?.value==='ref'){
        if(t[sep+2]?.value==='::'&&t[sep+3]?.value==='ref')fail('E_VIRTUAL_REFERENCE: cannot reference an intrinsic',t[sep+3]);
        for(let j=i;j<=sep;j++){
          if(t[j].line!==t[j+1].line||t[j].col+t[j].value.length!==t[j+1].col)
            fail('E_CALLABLE_REF: expected contiguous reference',t[j]);
        }
        if(![';',')'].includes(t[sep+2]?.value)||['pkg','imports'].includes(t[i].value))
          fail('E_CALLABLE_REF: expected a local callable reference',t[i]);
        const root={kind:'variable',name:this.name()};
        if(method){
          this.expect('.');
          const name=this.name();
          this.i+=2;
          return {kind:'methodRef',receiver:root,name};
        }
        this.i+=2;
        return {kind:'functionRef',target:root};
      }
      const direct=this.invocationAt(i+1);
      const member=!direct&&['.','::'].includes(t[i+1]?.value)&&t[i+2]?.kind==='id';
      const virtual=member&&['compose','and_then','partial','curry','call','arity','signature'].includes(t[i+2].value);
      // Only consume an explicit virtual path. Never claim a qualified
      // package/import path or manufacture a hole from a path separator.
      const suffix=t[i+3]?.value==='::'&&t[i+4]?.kind==='id'?t[i+4].value:null;
      if(scoped&&suffix&&(virtual||['arity','signature','ref','do'].includes(t[i+2].value))&&
         !['pkg','imports'].includes(t[i].value)){
        if(suffix==='ref')fail('E_VIRTUAL_REFERENCE: cannot reference an intrinsic',t[i+4]);
        if(['call','do','ref'].includes(t[i+2].value)||!['call','do'].includes(suffix))
          fail('E_VIRTUAL_CHAIN: complete the operation before another selection',t[i+4]);
      }
      if(scoped&&virtual&&['call','arity'].includes(t[i+2].value)){
        for(let j=i;j<i+2;j++){
          if(t[j].line!==t[j+1].line||t[j].col+t[j].value.length!==t[j+1].col)
            fail('E_VIRTUAL_PATH: expected contiguous callable operation',t[j]);
        }
      }
      if(scoped&&virtual&&t[i+2].value==='signature'){
        for(let j=i;j<i+(suffix?4:2);j++){
          if(t[j].line!==t[j+1].line||t[j].col+t[j].value.length!==t[j+1].col)
            fail('E_VIRTUAL_PATH: expected contiguous signature operation',t[j]);
        }
      }
      const chain=virtual&&suffix==='call';
      const explicit=member&&this.invocationAt(i+3);
      if(direct||explicit||chain||(scoped&&virtual)){
        const first=this.name(),qualifier=member?first:null;
        const viaScope=scoped||(member&&t[i+3]?.value==='::');
        if(viaScope&&['pkg','imports'].includes(first))
          fail('E_VIRTUAL_PATH: qualified namespace requires normal lookup',t[i]);
        if(member)this.i++;
        const name=member?this.name():first;
        if(scoped&&member&&!virtual)
          fail('E_VIRTUAL_PATH: unsupported virtual operation',t[i+2]);
        let args;
        if(chain){
          this.i++;
          this.name();
          // ::call invokes the selected operation, never its future result.
        }
        const slots=member&&['partial','curry'].includes(name)&&name;
        args=chain||scoped&&member?this.virtualArgs(slots,true):this.explicitArgs(slots);
        return this.expression(0,{kind:'call',qualifier,name,args,...(viaScope?{virtualPath:true}:{})},true);
      }
    }
    if(t[i].value==='new'||(t[i+1]?.value==='::'&&t[i+2]?.value==='new'&&t[i+3]?.value==='(')||(t[i+1]?.value==='.'&&t[i+3]?.value==='::'&&t[i+4]?.value==='call')){
      const saved=this.invocationRoot;
      this.invocationRoot=i;
      try{return this.expression(0,null,true);}finally{this.invocationRoot=saved;}
    }
    // Only claim an expression root or a group. A leading operator stays
    // with the ordinary expression grammar. No overload lookup is needed.
    const root=t[i],dotted=t[i+1]?.value==='.'&&t[i+2]?.kind==='id';
    const callee=dotted?t[i+2]:root,first=t[i+(dotted?3:1)];
    if(root.kind==='id'&&(!GENERATOR_RESERVED.has(root.value)||(dotted&&root.value==='self'))&&
       !['true','false','new','not','trap','take','borrow','share'].includes(root.value)&&
       // Operators such as `trap!`, `trap!?` and `copy!` are never callee names.
       !/[!?]$/.test(root.value)&&
       (!dotted||!['apply','do'].includes(callee.value))&&first&&
       // `sync task { … }` is an inline task, never a call to something named sync.
       !(root.value==='sync'&&first.value==='task')&&
       (first.line>callee.line||first.col>callee.col+callee.value.length)&&
       (this.namedItemAt(i+(dotted?3:1))||['int','float','localString','symbol','pipeString'].includes(first.kind)||
        ['true','false'].includes(first.value)||first.kind==='id'&&!GENERATOR_RESERVED.has(first.value)&&
        !['eq','neq','is','as','matches','and','or','ashr','then','else','end','fi'].includes(first.value))){
      const name=this.name();
      let member=name;
      if(dotted){this.expect('.');member=this.name();}
      let indent=0;
      if(first.line>callee.line){
        let start=i;
        while(start>0&&this.tokens[start-1].line===callee.line)start--;
        if(first.col>this.tokens[start].col)indent=first.col;
      }
      const named=(indent||first.line===callee.line)&&this.namedItemAt(this.i);
      const layout={indent,prefixLine:first.line===callee.line?callee.line:null};
      const args=this.argumentsAfterOpen('root',false,false,named,layout);
      const lineCall=(named||layout.mixed)&&!layout.commas;

      if(lineCall&&!grouped&&(this.peek().kind==='eof'||this.peek().line>this.tokens[this.i-1].line))this.namedEnd=this.i;
      else if(this.peek().value!==(grouped?')':';'))fail('expected end of bare invocation',this.peek());
      if(dotted&&name==='self')return {kind:'selfCall',name:member,args};
      return {kind:'call',qualifier:dotted?name:null,name:member,args};
    }
    return this.legacyRootExpression();
  }
  legacyRootExpression() {
    const [receiver,dot,member,first]=this.tokens.slice(this.i,this.i+4);
    if(receiver?.kind!=='id'||dot?.value!=='.'||!['call','apply'].includes(member?.value)||
       !first||first.line!==member.line||first.col<=member.col+member.value.length||
       first.value==='(')return this.expression(0,null,true);
    const starts=['int','float','localString','symbol','pipeString'].includes(first.kind)||
      ['-','+','!','¬',':','true','false','not','copy!','copy!!'].includes(first.value)||
      first.kind==='id'&&!GENERATOR_RESERVED.has(first.value)&&
        !['eq','neq','is','as','matches','and','or','ashr','then','else','end','fi'].includes(first.value);
    if(!starts)return this.expression();
    this.i+=3;
    let args;
    if(member.value==='call')args=this.argumentsAfterOpen(member.line);
    else{
      const start=this.i,expr=this.expression();
      this.bareRegion(start,this.i,member.line);
      if(this.peek().value===',')fail('E_BARE_INTRINSIC: apply takes exactly one Product',this.peek());
      args=[{name:null,expr}];
    }
    return {kind:'call',qualifier:receiver.value,name:member.value,args,bareIntrinsic:true};
  }
  bareRegion(start,end,line){
    let depth=0;
    for(const token of this.tokens.slice(start,end)){
      if(token.kind==='sym'&&['(','[','{'].includes(token.value))depth++;
      else if(token.kind==='sym'&&[')',']','}'].includes(token.value))depth--;
      else if(depth===0&&((line!=='root'&&token.line!==line)||['|>','<|'].includes(token.value)))
        fail('E_BARE_INTRINSIC: group pipeline or multiline argument',token);
    }
  }
  argumentsAfterOpen(bareLine=null,allowSlots=false,explicit=false,namedLine=false,layout=null) {
    const args=[];let namedSeen=false;
    let separator;
    const more=()=>{
      const previous=this.tokens[this.i-1];
      // Finish the ordinary expression before testing the next token for a
      // label. A nested call, operator or internal comma belongs to that value.
      if(!namedLine&&layout?.prefixLine===previous.line&&args.length===1&&
         !namedSeen&&this.peek().line===previous.line&&this.namedItemAt(this.i)){
        namedLine=true;
        layout.mixed=true;
      }
      if(!namedLine)return this.eat(',');
      const aligned=layout?.indent ? this.peek().line>previous.line&&this.peek().col===layout.indent :
        this.peek().line===previous.line;
      const next=!layout?.indent&&this.eat(',')?'comma':
        aligned&&this.namedItemAt(this.i)?'space':null;
      if(!next)return false;
      if(separator&&separator!==next)fail('cannot mix commas and spaces between arguments',this.peek());
      separator=next;
      return true;
    };
    if(bareLine!==null||!this.eat(')')) {
      do {
        if(args.length>=128)fail('argument limit',this.peek());
        if(bareLine!==null&&bareLine!=='root'&&this.peek().line!==bareLine)fail('E_BARE_INTRINSIC: same-line argument required',this.peek());
        const start=this.i;
        let name=null;
        // Preserve a candidate second-position Product for Fnc.apply or
        // its lexical alias. Only checked library resolution consumes it.
        if(bareLine===null&&allowSlots==='candidate'&&args.length===1&&
           args[0].expr.kind==='variable'&&(this.peek().value==='{'||this.immediateApplyTupleAhead())){
          args.push({name:null,expr:{kind:'libraryProduct',...this.immediateApplyProduct()}});
          return args;
        }
        if(allowSlots&&(this.eat('$')||(allowSlots==='partial'&&this.eat('::')))){
          if(![',',')',...(bareLine===null?[]:[';'])].includes(this.peek().value))
            fail('E_PARTIAL_SLOT: $ must occupy a whole slot',this.peek());
          this.partialSlots=(this.partialSlots??0)+1;
          args.push({name:null,expr:{kind:'partialHole',at:this.tokens[start]}});
          continue;
        }
        // A leading colon at an immediate argument boundary is a name pun.
        // Parse the ordinary lexical read, not a Record or an extra ABI slot.
        if(this.peek().kind==='sym'&&this.eat(':')){
          const token=this.peek(),next=this.tokens[this.i+1];
          if(token.kind!=='id'||(!namedLine&&(next?.kind!=='sym'||!(bareLine===null?[',',')']:[',',')',';']).includes(next.value))))
            fail('named argument shorthand requires a single identifier',token);
          const expr=this.expression();
          if(expr.kind!=='variable'||expr.name!==token.value)
            fail('named argument shorthand requires a lexical variable',token);
          if(bareLine!==null)this.bareRegion(start,this.i,bareLine);
          args.push({name:expr.name,expr,pun:true,loc:token});namedSeen=true;
          continue;
        }
        if(this.peek().kind==='id'&&[':', '='].includes(this.tokens[this.i+1]?.value)&&
           (!layout||args.length>0||this.namedItemAt(this.i))){
          // Both immediate call-label separators use the same checked slot binder.
          // Equality (==) is not a label. Pair (:=) has no scalar ABI here.
          if(this.tokens[this.i+1]?.value===':'&&this.tokens[this.i+2]?.value==='=')
            fail('Pair expressions are unsupported in scalar call arguments',this.peek());
          name=this.name();this.i++;namedSeen=true;
        }else if(namedSeen)fail('positional argument cannot follow a named argument',this.peek(),'E_NAMED_ORDER');
        args.push({name,expr:this.expression(explicit?1:0),...(name===null?{}:{loc:this.tokens[start]})});
        if(namedLine&&this.tokens[start].line!==this.tokens[this.i-1].line)
          fail('named argument spans lines',this.tokens[start]);
        if(bareLine!==null)this.bareRegion(start,this.i,bareLine);
      } while(more());
      if(layout)layout.commas=separator==='comma';
      if(bareLine===null)this.expect(')');
    }
    return args;
  }
  // Accept both legacy `int value` and canonical AttoLang `value: int`.
  // The decision is token-based, not a text rewrite, so comments and typed
  // compound values cannot change parameter binding or evaluation order.
  typedParameter(readName,allowDenotation=false) {
    if (this.peek().kind==='id' && this.tokens[this.i+1]?.value===':') {
      const name=readName();this.expect(':');
      if (['int','bool','Symbol','Option','Result'].includes(name))
        fail('type keyword cannot be a name-first parameter',this.peek());
      return {name,type:this.valueType(allowDenotation)};
    }
    const type=this.valueType(allowDenotation),name=readName();
    return {name,type};
  }
  scalarDenotation() {
    const start=this.peek();
    this.expect('denote');
    if(this.peek().value==='pub'||this.peek().value==='private')
      fail('denotation visibility unsupported in this profile',this.peek(),'E_UNSUPPORTED');
    this.expect('type');
    const name=this.name();
    if(!/^[A-Z][A-Za-z0-9_]*$/.test(name)||isProtectedPreludeIdentity(name)||
       GENERATOR_RESERVED.has(name)||CLASS_METHOD_RESERVED.has(name)||
       ['Object','Actor','ActorRef','ActorMail','Error','Option','Result','Integer','String',
        'Boolean','Float','Array','List','Vector','Tuple','Record','Map','Set','Pair','Entry',
        'Pointer','Channel','Future','Task','Duration','UUID','Any','Never','Sendable',
        'Serializable','Copyable','DeepCopyable','Newable','Atomic','Mutex','RwLock'].includes(name)||
       this.denotationTargets.has(name)||this.literalDenotations.has(name))
      fail('duplicate, reserved or unsupported denotation name '+name,start,'E_DUPLICATE');
    if(this.denotationTargets.size+this.literalDenotations.size>=512)fail('denotation count limit',start,'E_SOURCE_LIMIT');
    this.expect('=');
    if(this.peek().kind==='int'||this.peek().value==='-'){
      const members=new Set();
      do {
        if(members.size>=128)fail('literal union member budget exceeded',this.peek(),'E_DENOTE_LIMIT');
        const value=this.integer(this.eat('-'));
        if(members.has(value))fail('duplicate literal union member',this.peek(),'E_DENOTE_DUPLICATE_MEMBER');
        members.add(value);
      }while(this.eat('|'));
      this.expect(';');
      this.literalDenotations.set(name,members);
      return;
    }
    const rhs=this.peek();
    if(rhs.kind!=='id')
      fail('unsupported scalar denotation RHS',rhs,'E_UNSUPPORTED_TYPE');
    this.i++;
    this.expect(';');
    this.denotationTargets.set(name,rhs);
  }
  resolveDenotations() {
    // Resolve the whole bounded prefix, including unused names. Iterative
    // traversal avoids recursive stack growth; each successful path is
    // memoized. A union target stays a union, never an unchecked int alias.
    for(const name of this.denotationTargets.keys()){
      if(this.scalarDenotations.has(name)||this.literalDenotations.has(name))continue;
      const path=[],seen=new Set();
      let current=name,type,members;
      for(;;){
        if(current==='int'||current==='bool'){type=current;break;}
        if(this.scalarDenotations.has(current)){type=this.scalarDenotations.get(current);break;}
        if(this.literalDenotations.has(current)){members=this.literalDenotations.get(current);break;}
        if(seen.has(current))
          fail('cyclic type denotation '+current,this.denotationTargets.get(current),'E_DENOTE_CYCLE');
        const target=this.denotationTargets.get(current);
        if(!target)
          fail('unresolved denotation target '+current,this.denotationTargets.get(path.at(-1)),'E_UNSUPPORTED_TYPE');
        seen.add(current);path.push(current);current=target.value;
      }
      for(const alias of path){
        if(members)this.literalDenotations.set(alias,members);
        else this.scalarDenotations.set(alias,type);
      }
    }
  }
  valueType(allowDenotation=false) {
    if(this.literalDenotations.has(this.peek().value)){
      if(allowDenotation)return 'denote:'+this.tokens[this.i++].value;
      fail('literal denotation requires a proven immutable local initializer in this profile',this.peek(),'E_DENOTE_BOUNDARY_UNSUPPORTED');
    }
    if(this.scalarDenotations.has(this.peek().value))
      return this.scalarDenotations.get(this.tokens[this.i++].value);
    if(this.eat('int'))return 'int';
    if(allowDenotation&&this.eat('float'))return 'float';
    if(this.eat('bool'))return 'bool';
    if(this.peek().value==='boolean') {
      this.booleanAliasToken??=this.peek();this.i++;return 'bool';
    }
    if(this.eat('string'))return 'string';
    if(this.eat('Symbol'))return 'symbol';
    if(this.eat('Error'))return 'error';
    if(this.eat('Option')){
      this.expect('<');if(this.eat('bool')){this.expect('>');return 'option<bool>';}
      this.expect('int');this.expect('>');return 'option<int>';
    }
    if(this.eat('Result')){
      this.expect('<');this.expect('int');this.expect(',');
      if(this.eat('String')){this.expect('>');return 'result<int,string>';}
      this.expect('int');this.expect('>');return 'result<int,int>';
    }
    fail('unsupported scalar type (int, bool, Symbol, Option<int>, Result<int,int>)',this.peek());
  }
  // `(mut self)(int a)`, `(self, int a)` or `(int a)`, after the first parenthesis.
  receiverParameters() {
    const mutable=this.peek().value==='mut'&&['self','this'].includes(this.tokens[this.i+1]?.value)&&this.eat('mut');
    const receiverName=this.peek().value==='this'?'this':'self';
    const written=this.eat(receiverName),params=[],paramTypes=[];
    let more=!this.eat(')');
    if(written&&more){
      this.expect(',');
      if(this.peek().value===')')fail('trailing receiver comma',this.peek());
    }else if(written&&this.eat('('))more=!this.eat(')');
    if(more){
      do {
        if(params.length>=32)fail('method arity budget',this.peek());
        const {type,name}=this.typedParameter(()=>this.classIdentifier());
        if(name==='self'||params.includes(name))fail('duplicate or reserved method parameter '+name,this.peek());
        params.push(name);paramTypes.push(type);
      } while(this.eat(','));
      this.expect(')');
    }
    return {params,paramTypes,receiverName,receiver:!written?'implicit':mutable?'write':'read'};
  }
  typedReceiverAhead() {
    if(this.peek().value!=='let')return false;
    const start=this.i+(this.tokens[this.i+1]?.value==='mut'?2:1),t=this.tokens;
    return t[start]?.kind==='id'&&/^[A-Z]/.test(t[start].value)&&t[start+1]?.kind==='id'&&
      t[start+2]?.value==='='&&t[start+3]?.value==='new';
  }
  nominalMethodSignature() {
    this.eatMethodMarker();
    const wrapped=this.eat('<');
    const bare=!wrapped&&['int','bool','void'].includes(this.peek().value)&&['<-','•'].includes(this.tokens[this.i+1]?.value);
    let prefixResult=null;
    if(wrapped||bare){
      prefixResult=this.eat('void')?'void':this.valueType();
      if(wrapped)this.expect('>');
      if(!this.eat('<-')&&!this.eat('•')&&bare)fail('missing method prefix separator',this.peek());
    }
    const methodName=this.callableName();
    this.expect('(');
    if(this.eat('self')){
      if(this.eat(',')){
        if(this.peek().value===')')fail('trailing receiver comma',this.peek());
      }else if(this.peek().value!==')')fail('unsupported self parameter spelling',this.peek());
      else if(this.tokens[this.i+1]?.value==='('){
        this.expect(')');this.expect('(');
      }
    }
    const params=[],paramTypes=[];
    if(!this.eat(')')){
      do {
        if(params.length>=32)fail('method arity budget',this.peek());
        const {type,name:param}=this.typedParameter(()=>this.classIdentifier());
        if(param==='self'||params.includes(param))fail('duplicate or reserved method parameter '+param,this.peek());
        params.push(param);paramTypes.push(type);
      } while(this.eat(','));
      this.expect(')');
    }
    const arrow=prefixResult===null&&this.eat('->');
    if(prefixResult===null&&!arrow)this.expect(':');
    const returnType=prefixResult??(this.eat('void')?'void':this.valueType());
    if(prefixResult!==null&&[':', '->'].includes(this.peek().value))
      fail('duplicate method return annotation',this.peek(),'E_RETURN_ANNOTATION');
    return {methodName,params,paramTypes,returnType,arrow};
  }
  nominalContractDeclaration(kind) {
    const name=this.classIdentifier();
    if(isProtectedPreludeIdentity(name))fail('E_PRELUDE_SPOOF: reserved nominal contract '+name,this.peek());
    this.expect('as');
    const methods=[],slots=new Set();
    while(!this.eat('end')){
      if(this.peek().kind==='eof'||methods.length>=256)fail('nominal contract method budget or terminator',this.peek());
      this.eat('pub');
      const {methodName,params,paramTypes,returnType}=this.nominalMethodSignature();
      this.expect(';'); // Abstract signatures only; defaults/effects need separate lowering.
      const key=methodName+'/'+params.length;
      if(slots.has(key))fail('duplicate method name/arity '+name+'.'+key,this.peek());
      slots.add(key);methods.push({name:methodName,params,paramTypes,returnType});
    }
    return {name,kind,methods};
  }
  // Signature and body of one method, for class bodies and out-of-line mtd.
  methodDefinition(pub) {
    const {methodName,params,paramTypes,returnType,arrow}=this.nominalMethodSignature();
    const braced=this.eat('{');
    if(!braced){
      if(!arrow)fail('colon method bodies require braces',this.peek());
      this.expect('::');
    }
    const terminator=braced?'}':'end';
    let body=null;
    if(returnType==='void'){
      if((this.eat('return')||this.eat('^'))){
        if(this.peek().value!==';')fail('RETURN_VOID_VALUE: void method cannot return a value',this.peek());
        this.expect(';');
      }
      if(this.peek().value!==terminator)
        fail('void method body unsupported in convergence slice',this.peek());
    }else{
      this.receiverParams=params;
      const statements=this.statementSequence([terminator]);
      this.receiverParams=null;
      body=this.lowerStatements(statements,null);
      if(!body)fail('RETURN_EXPLICIT_REQUIRED: method requires a return on every path',this.peek());
      this.checkExpandedBudget(body);
    }
    this.expect(terminator);
    return {name:methodName,pub,params,paramTypes,returnType,body};
  }
  outOfLineMethodStart() {
    const at=['pub','private'].includes(this.peek().value)?1:0;
    return this.tokens[this.i+at]?.value==='mtd'&&this.tokens[this.i+at+1]?.value==='(';
  }
  // `mtd (X self) name(...)`, also written `(self: X)`, `(X)` and `(X _)`. With
  // `mut` in front, as in `(mut self: X)`, the method may change the object.
  // The class may come later in the file, so the caller attaches the method.
  outOfLineMethod() {
    const pub=this.eat('pub');if(!pub)this.eat('private');
    this.expect('mtd');this.expect('(');
    const mutable=this.eat('mut'),typed=this.eat('self');if(typed)this.expect(':');
    const at=this.peek(),owner=this.classIdentifier();
    let named=typed;
    if(mutable&&!typed){this.expect('self');named=true;}
    else if(!typed){named=this.eat('self');if(!named)this.eat('_');}
    this.expect(')');
    const head=this.peek();
    if(['mtd','method','fnc'].includes(head.value)&&this.tokens[this.i+1]?.value!=='(')
      fail('DUPLICATE_METHOD_INTRODUCER: use one instance marker',head);
    let open=this.i;
    while(open<this.tokens.length&&this.tokens[open].value!=='(')open++;
    if(this.tokens[open+1]?.value==='self')
      fail('the receiver is already declared before the method name',this.tokens[open+1]);
    if(this.writtenClasses().has(owner)){
      const {methodName:name,params,paramTypes,returnType}=this.nominalMethodSignature();
      const receiver=mutable?'write':named?'read':'implicit';
      return {owner,at,method:{name,pub,params,paramTypes,returnType,receiver,...readReceiverBody(this,fail,returnType)}};
    }
    const method=this.methodDefinition(pub);
    if(mutable)method.mutableReceiver=true;
    return {owner,at,method};
  }
  writtenClasses() {
    return this.writtenClassNames??=scalarReceiverClasses(this.tokens);
  }
  attachOutOfLineMethods(classes,attached) {
    const byName=new Map(classes.map(cls=>[cls.name,cls]));
    for(const {owner,at,method} of attached){
      const cls=byName.get(owner);
      if(!cls)fail('unknown class '+owner+' for an out-of-line method',at,'E_UNBOUND');
      if(cls.scalarReceiver){attachReceiverMethod(cls,method,at,fail);continue;}
      // Only a private class can have its fields lowered, so this one is pub or has a pub field.
      if(method.mutableReceiver&&cls.finalInt)
        fail('a mut receiver on a class whose field is visible outside this file is not implemented',at,'E_UNSUPPORTED');
      if(method.name===cls.finalInt)fail('E_FINAL_FIELD: conflicting member name',at);
      if(cls.methods.length>=256)fail('method count limit',at);
      const slot=method.name+'/'+method.params.length;
      if(cls.methods.some(m=>m.name+'/'+m.params.length===slot))
        fail('duplicate method name/arity '+owner+'.'+slot,at);
      cls.methods.push(method);
    }
    for(const cls of classes){
      if(cls.scalarReceiver)checkScalarReceiver(cls,fail);
      else if(this.literalReceivers?.has(cls.name)&&!cls.methods.length)
        fail('E_CLASS_FIELD_UNSUPPORTED: no receiver methods');
    }
  }
  classDeclaration(pub, writtenPrivate=false) {
    const name=this.classIdentifier();
    if(isProtectedPreludeIdentity(name))
      fail('E_PRELUDE_SPOOF: cannot define compiler-owned core class '+name,this.peek());
    const implementsNames=[];
    if(this.eat('implements')){
      do{
        const contract=this.classIdentifier();
        if(implementsNames.length>=32||implementsNames.includes(contract))
          fail('duplicate or excessive implements entry '+contract,this.peek());
        implementsNames.push(contract);
      }while(this.eat(','));
    }
    this.expect('as');
    if(!pub&&(this.peek().value==='private'&&this.tokens[this.i+1]?.value==='let'||this.writtenClasses().has(name)))
      return {...readScalarReceiver(this,name,fail),implementsNames};
    // One private final scalar, initialized once by an identity constructor.
    // Other constructors require a general definite-initialization analysis.
    let finalInt;
    // A private, read-only literal field can use the existing single-slot
    // representation. The source constructor remains nullary.
    if(!pub&&this.peek().value==='let'&&this.tokens[this.i+1]?.value==='int'){
      this.i+=2;
      finalInt=this.classIdentifier();
      this.expect('=');
      const initial=this.integer(this.eat('-'));
      this.expect(';');
      (this.literalReceivers??=new Map()).set(name,initial);
    }
    // Closed classes only. A literal default is overwritten by the
    // mandatory identity constructor before any method can observe it.
    // The closed method grammar permits only reads of self. A mutable
    // declaration alone does not grant permission to write through self.
    const mutableField=!pub&&!implementsNames.length&&this.peek().value==='pub'&&
      this.tokens[this.i+1]?.value==='mut'&&this.tokens[this.i+2]?.value==='int';
    if(mutableField||(!finalInt&&this.peek().value==='final'&&this.tokens[this.i+1]?.value==='int'&&
       this.tokens[this.i+3]?.value===';')){
      this.i+=mutableField?3:2;
      finalInt=this.classIdentifier();
      if(mutableField){this.expect('=');this.integer(this.eat('-'));}
      this.expect(';');
      this.expect('constructor');this.expect('(');this.expect('int');
      const param=this.classIdentifier();
      (this.constructorParams??=new Map()).set(name,param);
      this.expect(')');this.expect('{');this.expect('self');this.expect('.');
      if(this.classIdentifier()!==finalInt)fail('E_FINAL_FIELD: constructor must initialize the declared field');
      this.expect('=');
      if(this.classIdentifier()!==param)fail('E_FINAL_FIELD: expected the constructor parameter');
      this.expect(';');this.expect('}');
    }
    const methods=[],slots=new Set();
    while(!this.eat('end')) {
      if(this.peek().kind==='eof')fail('unterminated class '+name,this.peek());
      if(methods.length>=256)fail('method count limit',this.peek());
      const methodPub=this.eat('pub');
      // Other field layouts still need storage and ownership lowering.
      const fieldHead=this.peek();
      if(['let','val','final','const'].includes(fieldHead.value)&&
         this.tokens[this.i+1]?.value!=='(')
        fail('E_CLASS_FIELD_UNSUPPORTED: class field storage requires typed lowering',fieldHead);
      const method=this.methodDefinition(methodPub);
      if(method.name===finalInt)fail('E_FINAL_FIELD: conflicting member name');
      const slot=method.name+'/'+method.params.length;
      if(slots.has(slot))fail('duplicate method name/arity '+slot,this.peek());
      slots.add(slot);
      methods.push(method);
    }
    return {name,pub,methods,implementsNames,...(finalInt?{finalInt}:{}),...(writtenPrivate||this.literalReceivers?.has(name)?{writtenPrivate:true}:{})};
  }
  generatorStart() {
    let j=this.i;
    if(this.tokens[j]?.value==='pub')j++;
    if(['async','suspend','suspends'].includes(this.tokens[j]?.value))j++;
    return (this.tokens[j]?.value==='gen'&&this.tokens[j+1]?.value==='*')||
      this.tokens[j]?.value==='generator';
  }
  generator(moduleName) {
    const pub=this.eat('pub'),start=this.peek();
    let mode='sync';
    if(this.eat('async'))mode='async';
    else if(this.eat('suspend')||this.eat('suspends'))mode='suspend';
    if(this.eat('gen'))this.expect('*');
    else if(this.eat('generator'))this.expect('*');
    else fail('generator marker expected',start);
    if(mode!=='sync')
      fail(mode+' gen* requires the JS async continuation/cleanup ABI and is not implemented yet',start);
    const name=this.generatorIdentifier();
    if(isProtectedPreludeIdentity(name))
      fail('E_PRELUDE_SPOOF: cannot define compiler-owned core generator '+name,start);
    this.expect('(');
    const params=[],paramTypes=[];
    if(!this.eat(')')){
      do{
        if(params.length>=128)fail('generator parameter limit',this.peek());
        const {type,name:param}=this.typedParameter(()=>this.generatorIdentifier());
        if(type!=='int')fail('sync generator v1 currently supports int parameters only',this.peek());
        if(params.includes(param))fail('duplicate generator parameter '+param);
        params.push(param);paramTypes.push(type);
      }while(this.eat(','));
      this.expect(')');
    }
    const arrow=this.eat('->');
    if(!arrow)this.expect(':');
    this.expect('Iterator');this.expect('<');
    const elementType=this.valueType();
    if(elementType!=='int')fail('sync generator v1 currently supports Iterator<int> only',this.peek());
    this.expect('>');
    const braced=this.eat('{');
    if(!braced&&!arrow)fail('expected { for colon generator body',this.peek());
    if(!braced){if(!this.eat('as'))this.eat('::');}
    const terminator=braced?'}':'end',yields=[];
    let returned=false;
    while(this.peek().kind!=='eof'&&this.peek().value!==terminator){
      if(returned)fail('unreachable statement after generator return',this.peek());
      if(this.eat('yield')){
        if(this.eat('*'))fail('yield* is not implemented in JS sync generator v1',this.peek());
        if(yields.length>=MAX_TOKENS)fail('generator yield budget exceeded',this.peek());
        yields.push(this.expression());this.expect(';');
      }else if((this.eat('return')||this.eat('^'))){
        if(this.peek().value!==';')
          fail('generator return cannot carry a value; use yield',this.peek());
        this.expect(';');returned=true;
      }else fail('sync generator v1 supports only yield expressions and bare return',this.peek());
    }
    if(this.peek().kind==='eof')fail('unterminated generator '+name,this.peek());
    this.expect(terminator);
    return {module:moduleName,name,pub,params,paramTypes,elementType,yields};
  }

  functions(moduleName, declaredPub=false, declaredPrivate=false) {
    let pub=declaredPub, writtenPrivate=declaredPrivate;
    while(['pub','private'].includes(this.peek().value)) {
      if(pub||writtenPrivate)fail('conflicting visibility modifier',this.peek());
      pub=this.eat('pub');writtenPrivate=!pub;if(writtenPrivate)this.expect('private');
    }
    const start=this.peek();
    if(start.value==='suspends')fail('E_SUSPENDS_UNSUPPORTED: JS callable continuation lowering is unavailable',start);
    const fnc=this.eat('fnc'),routine=!fnc&&this.eat('routine');
    const requestedReturnType=this.peek().value;
    const returnFirst=['int','void','infer'].includes(requestedReturnType) &&
      ['<-','•'].includes(this.tokens[this.i+1]?.value);
    if(!fnc&&!routine&&!returnFirst&&this.peek().value!=='<')fail('unsupported declaration',start,'E_TOPLEVEL');
    if(returnFirst){this.i+=2;}
    const angleReturn=!returnFirst&&this.eat('<');
    let angleType;
    if(angleReturn){
      angleType=this.eat('void')?'void':this.valueType(true);
      this.expect('>');
      if(!this.eat('<-'))this.eat('•');
    }
    const kind=routine?'routine':'fnc',name=this.name();
    // The program-v2 ESM slice has no once-only, reachability-scoped
    // startup state machine. Never emit init as a normal callable/export.
    if(name==='init')fail('init lifecycle requires once-only reachable initialization lowering',start);
    if(isProtectedPreludeIdentity(name))
      fail('E_PRELUDE_SPOOF: cannot define compiler-owned core name '+name,start);
    // This bounded profile reserves unqualified intrinsic names. Qualified
    // user And/Or declarations keep ordinary call dispatch.
    if(name==='Xor'||(moduleName===null&&['And','Or'].includes(name)))
      fail("'"+name+"' is a reserved builtin name",start);
    // Bounded source-local generic identity profile. Admit only the exact
    // parametric body, so specializing T=int cannot conceal an unproved
    // operation on T. No exported, module, method, or runtime generic ABI.
    if(this.eat('<')){
      rejectExplicitLifetimeSignature(this.tokens,this.i,fail);
      if(!fnc||returnFirst||angleReturn||pub||moduleName!==null)
        fail('generic identity profile requires a private root fnc',start,'E_GENERIC_UNSUPPORTED');
      if(this.scalarGenericNames.size>=16||this.scalarGenericNames.has(name))
        fail('generic template budget or duplicate name',start,'E_GENERIC_UNSUPPORTED');
      const genericParameter=this.name();
      if(genericParameter===name||GENERATOR_RESERVED.has(genericParameter)||CLASS_METHOD_RESERVED.has(genericParameter)||isProtectedPreludeIdentity(genericParameter))
        fail('invalid generic type binder',start,'E_GENERIC_BINDER');
      this.expect('>');
      this.expect('(');
      let param;
      if(this.peek().value===genericParameter&&this.tokens[this.i+1]?.value!==':'){
        this.expect(genericParameter);param=this.name();
      }else{
        param=this.name();this.expect(':');this.expect(genericParameter);
      }
      if(param===genericParameter||param===name||GENERATOR_RESERVED.has(param)||CLASS_METHOD_RESERVED.has(param)||isProtectedPreludeIdentity(param))
        fail('invalid generic value binder',start,'E_GENERIC_BINDER');
      this.expect(')');
      if(!this.eat('->'))this.expect(':');
      this.expect(genericParameter);
      this.expect('{');this.expect('return');this.expect(param);this.expect(';');this.expect('}');
      this.scalarGenericNames.add(name);
      return {module:null,name,kind:'fnc',pub:false,params:[param],
        body:{kind:'variable',name:param},genericParameter,...(writtenPrivate?{writtenPrivate:true}:{})};
    }
    this.expect('(');
    const params = [], paramTypes = [], defaults = new Map();
    if (!this.eat(')')) {
      do {
        if (params.length >= 128) fail('parameter limit',this.peek());
        let type,p;
        if(this.peek().kind==='id'&&this.tokens[this.i+1]?.value===':'&&
           this.unaryAliases.has(this.tokens[this.i+2]?.value)){
          p=this.name();this.expect(':');this.patternAliasUses.add(this.i++);
          type='unaryInt';
        }else ({type,name:p}=this.typedParameter(()=>this.name(),true));
        if (params.includes(p)) fail('duplicate parameter ' + p);
        params.push(p); paramTypes.push(type);
        if(this.eat('?')){
          if(kind!=='fnc'||moduleName!==null)
            fail('literal defaults require a file-level fnc',start);
          this.expect('=');
          const literal=this.peek();
          if(type==='int')defaults.set(p,{kind:'int',value:this.integer(this.eat('-'))});
          else if(type==='bool'&&['true','false'].includes(literal.value)){
            this.i++;
            defaults.set(p,{kind:'bool',value:literal.value==='true'});
          }else if(type==='string'&&literal.kind==='localString'){
            this.i++;
            defaults.set(p,{kind:'string',value:literal.literal});
          }else fail('expected matching scalar default for '+p,literal,'E_NAMED_DEFAULT');
        }
      } while(this.eat(','));
      this.expect(')');
    }
    // Bound source-level control flow to explicitly returning value functions;
    // pure void functions may fall through. No general effect lowering yet.
    const hasPrefix=returnFirst||angleReturn;
    let arrow=hasPrefix?false:this.eat('->');
    if(!hasPrefix&&!arrow)this.expect(':');
    // Snapshot only immutable, by-value scalar parameters.
    if(!hasPrefix&&this.unaryAliases.has(this.peek().value)){
      this.patternAliasUses.add(this.i++);
      if(pub||kind!=='fnc'||moduleName!==null||!params.length||params.length>4||
         !paramTypes.every(t=>t==='int'||t==='bool'))
        fail('E_OWNED_HANDLER: expected private factory with one to four int or bool parameters',start);
      this.expect('{');this.expect('return');this.expect('|');
      const input=this.name();
      this.expect('|');
      if(this.eat(':'))this.expect('int');
      else if(this.eat('=')){
        const eq=this.tokens[this.i-1],gt=this.peek();
        if(gt.line!==eq.line||gt.col!==eq.col+1)fail('E_CALLBACK_TYPE: split arrow',gt);
        this.expect('>');this.expect('int');
      }
      this.expect('->');
      const body=this.expression();
      this.expect(';');this.expect('}');
      this.checkExpandedBudget(body);
      return {module:null,name,kind,pub,params,paramTypes,body,returnType:'unaryInt',lambdaInput:input};
    }
    let returnType=angleReturn?angleType:returnFirst?requestedReturnType:this.eat('void')?'void':this.eat('infer')?'infer':this.eat('string')?'string':this.valueType(true);
    // Post-type arrow is part of the canonical name-first header.
    if(!hasPrefix&&!arrow)arrow=this.eat('->');
    if(hasPrefix && ['->',':'].includes(this.peek().value))
      fail('prefix callable has a duplicate return annotation',this.peek(),'E_RETURN_ANNOTATION');
    let throws;
    if(this.eat('throws')){
      this.expect('(');
      throws=this.eat(')')?[]:['Error'];
      if(throws.length){this.expect('Error');this.expect(')');}
    }
    const braced=this.eat('{');
    const began=!braced&&returnFirst&&this.eat('begin');
    if(!braced&&!began&&!arrow&&!returnFirst)
      fail('expected { or begin for return-first function body',this.peek());
    let explicitScalarBody=false;
    if(!braced&&!began&&!returnFirst&&!this.eat('as')){
      if(this.eat('::')&&arrow&&returnType==='int'&&this.peek().value==='('){
        // Only a complete parenthesized expression followed immediately by end.
        // Existing explicit statement bodies and visibility rules stay intact.
        let depth=0;
        for(let j=this.i;j<this.tokens.length;j++){
          const t=this.tokens[j];
          if(t.kind==='sym'&&t.value==='(')depth++;
          else if(t.kind==='sym'&&t.value===')'&&--depth===0){
            explicitScalarBody=this.tokens[j+1]?.value==='end';break;
          }
        }
      }
    }
    const terminator=braced?'}':'end';
    let body=null;
    if(returnType==='void'){
      // Program-v2 has no general statement/effect lowering yet. Match the
      // existing pure-void class-method subset without fabricating a value.
      if((this.eat('return')||this.eat('^'))){
        if(this.peek().value!==';')fail('RETURN_VOID_VALUE: void function cannot return a value',this.peek());
        this.expect(';');
      }
      if(this.peek().value!==terminator)
        fail('void function effects require checked statement lowering',this.peek());
    }else{
      if(explicitScalarBody)body=this.expression();
      else {
        const statements=this.statementSequence([terminator]);
        body=this.lowerStatements(statements,null);
      }
      if(!body)fail('RETURN_EXPLICIT_REQUIRED: int function requires a return on every path',this.peek(),'E_RETURN');
      this.checkExpandedBudget(body);
      if(returnType==='infer'){
        // Infer only from statically evidenced int scalar operations here.
        // Value-producing calls, effects and conditional alternatives are not
        // sufficiently typed in this slice; reject them instead of assuming
        // int. Checked pure-void sequencing may precede a proven int value.
        function provenInt(node){
          if(node.kind==='int')return true;
          if(node.kind==='variable')
            return params.some((name,index)=>name===node.name&&paramTypes[index]==='int');
          if(node.kind==='neg')return provenInt(node.inner);
          if(node.kind==='binary'&&['+','*','-'].includes(node.op))
            return provenInt(node.left)&&provenInt(node.right);
          // A direct pure-void call cannot determine the return type.
          // Resolve/validate must separately prove it returns void.
          if(node.kind==='seqVoidCall')
            return provenInt(node.value);
          return false;
        }
        if(!provenInt(body))
          fail('INFER_UNSUPPORTED: return-first infer requires provably int pure expression',this.peek());
        returnType='int';
      }
    }
    this.expect(terminator);
    // Match native restricted return-first `end;` and final `end.` spellings.
    // A dot is a terminal marker, not permission to concatenate declarations.
    if(returnFirst&&!braced){
      if(this.peek().value===';')this.i++;
      else if(this.peek().value==='.'&&this.tokens[this.i+1]?.kind==='eof')this.i++;
    }
    // Exporting a routine as a module object property would make a
    // direct-call-only routine first class. Leave this for runtime/ABI design.
    if (pub && kind === 'routine') fail('public routine cannot be exported');
    const fn={module:moduleName, name, kind, pub, params, body,...(writtenPrivate?{writtenPrivate:true}:{}),...(throws===undefined?{}:{throws})};
    if(defaults.size)fn.literalDefaults=defaults;
    if((returnType==='float'||paramTypes.includes('float'))&&(kind!=='fnc'||moduleName!==null||throws!==undefined))
      fail('E_FLOAT_CALLABLE_PROFILE: root fnc without explicit throws required',start);
    // Keep the historical integer-only IR exactly stable for old consumers.
    // New typed fields are an all-or-nothing additive extension for bool.
    if(returnType!=='int'||paramTypes.some(type=>type!=='int')){
      fn.paramTypes=paramTypes;fn.returnType=returnType;
    }
    return fn;
  }
  startsDoIf() {
    const marker=this.peek(), head=this.tokens[this.i+1];
    return marker.value==='do'&&head?.line===marker.line&&['if','ifnot','unless'].includes(head.value);
  }
  statementSequence(terminators,depth=0) {
    if(depth>64)fail('conditional nesting budget exceeded',this.peek());
    const statements=[];
    while(this.peek().kind!=='eof'&&!terminators.includes(this.peek().value)) {
      if(++this.statementNodes>MAX_TOKENS)fail('statement budget exceeded',this.peek());
      if(this.receiverParams&&depth>0&&this.peek().value==='let'&&this.tokens[this.i+1]?.value==='int'){
        this.i+=2;
        const name=this.name();
        if(this.receiverParams.includes(name)||statements.some(s=>s.name===name))
          fail('duplicate receiver local');
        this.expect('=');
        const init={kind:'int',value:this.integer(this.eat('-'))};
        this.expect(';');
        statements.push({kind:'receiverLiteral',name,init});
        continue;
      }
      if(this.receiverParams&&depth===0&&this.eat('for')){
        this.expect('(');this.expect('let');this.expect('int');
        const index=this.name();
        if(this.receiverParams.includes(index))fail('duplicate loop binder');
        this.expect('=');this.expect('0');this.expect(';');this.expect(index);this.expect('<');
        const count=Number(this.integer());
        if(!Number.isSafeInteger(count)||count<1||count>16)fail('receiver loop budget');
        this.expect(';');this.expect('set');this.expect(index);this.expect('<-');this.expect(index);this.expect('+');
        this.expect('1');this.expect(')');this.expect('{');
        const explicit=this.eat('self');
        if(explicit)this.expect('.');
        const name=this.callableName();
        if(!explicit&&(name===index||this.receiverParams.includes(name)))fail('shadowed method target: '+name);
        this.expect('(');this.expect(')');this.expect(';');this.expect('}');
        statements.push({kind:'receiverRepeat',count,call:{kind:'selfCall',name,args:[]}});
        continue;
      }
      // Recognize declaration heads without granting implicit initialization.
      const bindingTokens=this.tokens.slice(this.i,this.i+5);
      const qualifier=['let','val','const'].includes(bindingTokens[0]?.value);
      const localHead=qualifier?1:0;
      const builtin=['int','i64','i32','float','bool','string','Symbol'].includes(bindingTokens[localHead]?.value);
      if(builtin&&bindingTokens[localHead+1]?.kind==='id'&&bindingTokens[localHead+2]?.value===';')
        fail('E_MISSING_INITIALIZER: explicit initializer required',bindingTokens[localHead+2]);
      if(qualifier&&bindingTokens[1]?.kind==='id'&&bindingTokens[2]?.value===':'&&
          ['int','i64','i32','float','bool','string','Symbol'].includes(bindingTokens[3]?.value)&&bindingTokens[4]?.value===';')
        fail('E_MISSING_INITIALIZER: explicit initializer required',bindingTokens[4]);
      if(this.eat('while')){
        if(depth!==0)fail('E_ORDINARY_LOOP_PROFILE: root loop required',this.peek());
        const condition=this.expression();
        const braced=this.eat('{');
        if(!braced)this.expect('do');
        const steps=this.ordinaryLoopSteps([braced?'}':'done']);
        this.expect(braced?'}':'done');
        statements.push({kind:'ordinaryLoop',condition,steps});
      } else if(['^?','return?','^?=','return?='].includes(this.peek().value)){
        const marker=this.tokens[this.i++];
        let selectors=null;
        if(marker.value.endsWith('=')){
          selectors=[];
          const list=this.eat('[');
          do {
            if(selectors.length>=64)fail('conditional return selector budget exceeded',this.peek());
            const v=this.patternLiteral();
            if(selectors.includes(v))fail('duplicate conditional return selector',this.peek());
            selectors.push(v);
          }while(list&&this.eat(','));
          if(list)this.expect(']');
        }
        const subject=this.expression();
        this.expect(';');
        statements.push({kind:'conditionalReturn',subject,selectors});
      } else if((this.eat('return')||this.eat('^'))) {
        if(this.peek().value===';')
          fail('RETURN_VALUE_REQUIRED: nonvoid return requires a value',this.peek());
        const body=this.bareRootExpression();
        this.endRoot();
        statements.push({kind:'return',body});
      } else if(['throw','throw!','raise','raise!','panic','panic!'].includes(this.peek().value)){
        const effect=this.tokens[this.i++].value.replace(/!$/,'');
        if(!this.eat('new')){
          if(effect!=='throw')fail('E_EFFECT_PROFILE: only ordinary caught Error can be rethrown',this.peek());
          const name=this.name();this.expect(';');
          statements.push({kind:'effect',body:{kind:'rethrow',name}});
        }else{
          this.expect('Error');this.expect('(');
          const literal=this.peek();
          if(literal.kind!=='errorMessage')fail('E_ERROR_MESSAGE: expected core Error literal',literal);
          this.i++;this.expect(')');this.expect(';');
          statements.push({kind:'effect',body:{kind:'guestEffect',effect,message:literal.value}});
        }
      } else if(this.peek().value==='switch'||(this.peek().value==='do'&&this.tokens[this.i+1]?.value==='switch')){
        const explicit=this.eat('do');
        this.expect('switch');
        statements.push({kind:'scalarSwitch',body:this.scalarSwitch(explicit,depth+1)});
      } else if(this.eat('try')){
        this.expect('{');const body=this.statementSequence(['}'],depth+1);this.expect('}');
        this.expect('catch');this.expect('(');const name=this.name();this.expect(')');
        if(GENERATOR_RESERVED.has(name)||isProtectedPreludeIdentity(name)||name==='Error')
          fail('E_CATCH_BINDING: invalid catch binding',this.peek());
        this.expect('{');const handler=this.statementSequence(['}'],depth+1);this.expect('}');
        // One literal stdout cleanup per finally region. Reuse the already
        // capability-checked lexical cleanup node, outside both protected and
        // handler regions. General cleanup statements remain unsupported.
        let cleanup=null;
        if(this.eat('finally')){
          this.expect('{');
          if(this.peek().value!=='}'){
            if(!['stdio . out . write (','process . stdout . write (','stdio . stdout . write ('].includes(this.tokens.slice(this.i,this.i+6).map(t=>t.value).join(' ')))
              fail('E_FINALLY_PROFILE: expected one literal stdout write',this.peek());
            this.i+=6;
            const message=this.peek();
            if(message.kind!=='localString')fail('E_STDOUT_LITERAL: bounded string literal required',message);
            this.i++;this.expect(')');this.expect(';');
            cleanup=message.literal;
          }
          this.expect('}');
        }
        // The expression IR has no explicit fallthrough continuation yet. Never
        // execute a subsequent statement inside the protected catch region.
        if(!this.returnsOnAllPaths(body)||!this.returnsOnAllPaths(handler))
          fail('E_TRY_FALLTHROUGH_UNSUPPORTED: both protected and handler paths must terminate',this.peek());
        statements.push({kind:'tryCatch',name,body,handler,cleanup});
      } else if(this.eat('defer')){
        if(depth!==0||!['stdio . out . write (','process . stdout . write ('].includes(this.tokens.slice(this.i,this.i+6).map(t=>t.value).join(' ')))fail('E_STDOUT_PROFILE: only root literal stdout defer supported',this.peek());
        this.i+=6;const message=this.peek();
        if(message.kind!=='localString')fail('E_STDOUT_LITERAL: bounded string literal required',message);
        this.i++;this.expect(')');this.expect(';');
        statements.push({kind:'stdoutDefer',message:message.literal});
      } else if(this.peek().value==='stdio'&&this.tokens[this.i+1]?.value==='.'&&
                ['print','println','log'].includes(this.tokens[this.i+2]?.value)&&this.tokens[this.i+3]?.value==='(') {
        // Literal-only hosted profile: lower a complete immutable record into
        // the existing capability-checked stdout IR; never evaluate source as JS.
        const mode=this.tokens[this.i+2].value;
        this.i+=4;
        const parts=[];
        if(!this.eat(')')){
          do {
            if(parts.length>=32)fail('E_STDOUT_ARITY: at most 32 arguments',this.peek());
            const token=this.peek();
            if(token.kind==='localString'){this.i++;parts.push(token.literal);}
            else if(this.eat('true'))parts.push('true');
            else if(this.eat('false'))parts.push('false');
            else if(this.eat('-'))parts.push(this.integer(true));
            else if(token.kind==='int')parts.push(this.integer());
            else fail('E_STDOUT_LITERAL: string, bool or signed i64 literal required',token);
          }while(this.eat(','));
          this.expect(')');
        }
        this.expect(';');
        const message=parts.join(mode==='log'?' ':'')+(mode==='print'?'':'\n');
        if(!validLocalString(message))fail('E_STDOUT_RECORD_LIMIT: 256 UTF-8 bytes',this.peek());
        statements.push({kind:'stdoutWrite',message});
      } else if(['stdio . out . write (','process . stdout . write (','stdio . stdout . write ('].includes(this.tokens.slice(this.i,this.i+6).map(t=>t.value).join(' '))) {
        this.i+=6;const message=this.peek();
        if(message.kind!=='localString')fail('E_STDOUT_LITERAL: bounded string literal required',message);
        this.i++;this.expect(')');this.expect(';');
        statements.push({kind:'stdoutWrite',message:message.literal});
      } else if(this.eat('guard')) {
        // Guard's predicate must be a bool. Reuse the typed IR's conditional
        // checker and evaluate each comma-separated predicate at most once,
        // short-circuiting from left to right on the first failure.
        let condition=this.expression();
        while(this.eat(',')) {
          const next=this.expression();
          condition={kind:'if',condition,yes:next,no:{kind:'bool',value:false}};
        }
        let failure;
        if(this.eat('{')){
          failure=this.statementSequence(['}'],depth+1);
          this.expect('}');
          // A braced guard inside an outer if may be followed by the outer
          // else; do not consume it here. A duplicate standalone else will
          // remain an ordinary enclosing syntax error.
        }else if(this.eat('else')){
          failure=this.statementSequence(['end'],depth+1);
          this.expect('end');
        }else fail("E_GUARD: expected '{ ... }' or 'else ... end'",this.peek());
        if(!this.returnsOnAllPaths(failure))
          fail('E_GUARD: every failure path must explicitly return from the function',this.peek());
        statements.push({kind:'branch',condition:{kind:'not',inner:condition},
          yes:failure,no:[]});
      } else if(this.peek().value==='set'&&this.tokens[this.i+1]?.kind==='id'&&this.tokens[this.i+2]?.value==='='){
        fail('E_EXPLICIT_SET_REQUIRED: use set name <- value',this.peek(),'E_EXPLICIT_SET_REQUIRED');
      } else if(this.peek().value==='set'&&this.tokens[this.i+1]?.kind==='id'&&this.tokens[this.i+2]?.value==='<-'){
        if(depth>1)fail('E_SCALAR_SET_SCOPE: nested scalar assignment unsupported',this.peek());
        this.expect('set');const name=this.name();this.expect('<-');
        const init=this.expression();this.expect(';');
        if(init.kind==='variable'&&init.name===name)
          fail('E_SELF_MOVE: cannot assign a binding to itself',this.peek(),'E_SELF_MOVE');
        if(depth===1){
          // Resolve proves the branch target is a writable int let.
          statements.push({kind:'scalarSet',name,init,branchOnly:true});
          continue;
        }
        // The target's own declaration says what the arrow updates.
        const declared=statements.findLast(st=>st.kind==='local'&&st.name===name&&!st.rebind&&!st.transferSet);
        if(declared&&(declared.literalName||declared.localType==='string'||declared.localType==='bool')){
          const localType=declared.localType==='bool'?'bool':'string';
          statements.push({kind:'local',name,init,localType,writable:true,rebind:true});
          continue;
        }
        if(!['int','variable'].includes(init.kind)){
          statements.push({kind:'scalarSet',name,init,branchOnly:false});
          continue;
        }
        statements.push({kind:'local',name,init,localType:'int',lexicalLet:true,bindingTransfer:true,transferSet:true});
      } else if(this.peek().value==='@'||(this.peek().value==='int'&&this.tokens[this.i+1]?.value==='@')){
        // Declaration-only const sugar in the existing root scalar profile.
        // Do not rewrite tokens globally or enable directional/aggregate syntax.
        if(depth!==0)fail('LOCAL_BRANCH_SCOPE_UNSUPPORTED',this.peek());
        const typeFirst=this.eat('int');
        this.expect('@');
        const constMut=this.eat('mut');
        const prefixTyped=typeFirst||this.eat('int');
        const name=this.name();
        const suffixTyped=!prefixTyped&&(this.eat(':')||this.eat('as'));
        if(suffixTyped)this.expect('int');
        this.expect('=');
        const init=this.expression();this.expect(';');
        const typed=prefixTyped||suffixTyped;
        const localType=typed?'int':'inferredInt';
        statements.push({kind:'local',name,init,mutableReceiver:constMut&&!typed,immutablePairAlias:!typed&&!constMut,constPairAlias:!constMut,localType,writable:false,taskWritable:false,lexicalLet:false,bindingTransfer:false});
      } else if(this.typedReceiverAhead()){
        if(depth!==0)fail('LOCAL_BRANCH_SCOPE_UNSUPPORTED',this.peek());
        this.expect('let');
        const mutableReceiver=this.eat('mut');
        const type=this.classIdentifier(),name=this.name();
        this.expect('=');
        const init=this.bareRootExpression();this.endRoot();
        if(init.kind!=='newClass'||init.name!==type)fail('E_RECEIVER_TYPE: expected fresh '+type);
        statements.push({kind:'local',name,init,mutableReceiver,localType:'receiver'});
      } else if(['val','let'].includes(this.peek().value)&&this.tokens[this.i+1]?.kind==='id'&&
                this.tokens[this.i+2]?.value==='='&&(this.tokens[this.i+3]?.value==='new'||
                  (this.tokens[this.i+3]?.kind==='id'&&this.tokens[this.i+4]?.value==='::'&&
                   this.tokens[this.i+5]?.value==='new'))){
        // A fresh receiver only. The closed local plan rejects reassignment,
        // effects and escape. Do not grant it scalar or const-binding privileges.
        if(depth!==0)fail('LOCAL_BRANCH_SCOPE_UNSUPPORTED',this.peek());
        const mutableReceiver=this.tokens[this.i++].value==="val";
        const name=this.name();this.expect('=');
        const init=this.bareRootExpression();this.endRoot();
        if(init.kind!=='newClass')fail('expected a fresh receiver');
        statements.push({kind:'local',name,init,mutableReceiver,localType:'receiver'});
      } else if(this.peek().value==='val'||this.peek().value==='const'||
                 (this.peek().value==='int'&&this.tokens[this.i+1]?.kind==='id'&&this.tokens[this.i+2]?.value==='=')||
                 (this.peek().value==='let'&&((this.tokens[this.i+1]?.value==='mut'&&this.tokens[this.i+2]?.value==='int')||['int','bool','string'].includes(this.tokens[this.i+1]?.value)||this.literalDenotations.has(this.tokens[this.i+1]?.value)||this.scalarDenotations.has(this.tokens[this.i+1]?.value)||
                   (this.tokens[this.i+1]?.kind==='id'&&['=','<-'].includes(this.tokens[this.i+2]?.value))||
                   (this.tokens[this.i+1]?.kind==='id'&&[':', 'as'].includes(this.tokens[this.i+2]?.value)&&this.tokens[this.i+3]?.value==='int')))) {
        // Only the bounded root scalar profile. Never reinterpret a failed
        // declaration as an expression or widen task/actor ownership.
        const implicitConst=this.peek().value==='int';
        const explicitConst=!implicitConst&&this.eat('const');
        const constMut=explicitConst&&this.eat('mut');
        const isConst=implicitConst||(explicitConst&&!constMut);
        const readOnlyLet=!implicitConst&&!explicitConst&&this.eat('let');
        // Explicit mutable int uses the existing checked lexical int-let path.
        // No additional mutable aggregate or task capability is introduced.
        if(readOnlyLet&&this.peek().value==='mut'&&this.tokens[this.i+1]?.value==='int')this.expect('mut');
        const isVal=!implicitConst&&!explicitConst&&!readOnlyLet;
        if(isVal)this.expect('val');
        // Function-scope scalar locals; only typed string let may rebind.
        if(depth!==0)fail('LOCAL_BRANCH_SCOPE_UNSUPPORTED',this.peek());
        if(isVal&&this.peek().value==='mut'){
          const loc=this.tokens[this.i++];
          this.onWarning({severity:'warning',code:'redundant_mut',message:"'val' already implies mutable contents",line:loc.line,column:loc.col});
        }
        // A restricted immutable Pair<int> local may be scalar-replaced only
        // when its key is literal and all uses are checked payload puns/aliases.
        // Keep the nominal identity in scope; never turn a Pair into an int.
        const pairSep=(i)=>this.tokens[i]?.kind==='sym'&&this.tokens[i]?.value===':'&&
          this.tokens[i+1]?.kind==='sym'&&this.tokens[i+1]?.value==='='&&
          this.tokens[i].line===this.tokens[i+1].line&&this.tokens[i].col+1===this.tokens[i+1].col;
        const pairBinding=this.tokens[this.i]?.kind==='id'&&pairSep(this.i+1);
        const pairLiteral=this.tokens[this.i]?.kind==='id'&&this.tokens[this.i+1]?.kind==='sym'&&
          this.tokens[this.i+1]?.value==='='&&this.tokens[this.i+2]?.kind==='id'&&pairSep(this.i+3);
        const pairFactory=this.tokens[this.i]?.kind==='id'&&
          this.tokens[this.i+1]?.kind==='sym'&&this.tokens[this.i+1]?.value==='='&&
          this.tokens[this.i+2]?.kind==='id'&&this.tokens[this.i+2]?.value==='Pair'&&
          this.tokens[this.i+3]?.kind==='sym'&&this.tokens[this.i+3]?.value==='.'&&
          this.tokens[this.i+4]?.kind==='id'&&this.tokens[this.i+4]?.value==='of'&&
          this.tokens[this.i+5]?.kind==='sym'&&this.tokens[this.i+5]?.value==='(';
        if(!implicitConst&&!constMut&&!readOnlyLet&&(pairBinding||pairLiteral||pairFactory)){
          const name=this.name();
          let key=name;
          if(pairLiteral){this.expect('=');key=this.name();}
          if(pairFactory){
            this.expect('=');this.expect('Pair');this.expect('.');this.expect('of');this.expect('(');
            const token=this.peek();
            if(token.kind!=='localString')
              fail('E_PAIR_PUN_KEY: Pair.of requires a statically proved string key in this profile',token);
            key=token.literal;this.i++;this.expect(',');
          }
          if(name==='Pair'||GENERATOR_RESERVED.has(name)||CLASS_METHOD_RESERVED.has(name)||isProtectedPreludeIdentity(name)||
             GENERATOR_RESERVED.has(key)||CLASS_METHOD_RESERVED.has(key)||!isIdentifier(key))
            fail('E_PAIR_PUN_KEY: invalid or reserved Pair binding/key',this.peek());
          if(!pairFactory){this.expect(':');this.expect('=');}
          const init=this.expression();
          if(pairFactory)this.expect(')');
          this.expect(';');
          if(isConst&&init.kind!=='int')
            fail('E_PAIR_PUN_CONST: this slice requires a literal int const payload');
          statements.push({kind:'localPair',name,key,init,constPair:isConst});
          continue;
        }
        // Bounded immutable root Product: eager scalar replacement only.
        // No general materialized Product ABI is introduced.
        const head=this.tokens.slice(this.i,this.i+7);
        const typedProduct=['Tuple','Record'].includes(head[0]?.value)&&head[1]?.kind==='id';
        const offset=typedProduct?1:0;
        if(!implicitConst&&!constMut&&!readOnlyLet&&head[offset]?.kind==='id'&&
           head[offset+1]?.value==='='&&['Tuple','Record'].includes(head[offset+2]?.value)&&
           head[offset+3]?.value==='.'&&head[offset+4]?.value==='of'&&head[offset+5]?.value==='('){
          const declared=typedProduct?this.name():null;
          const name=this.name();this.expect('=');
          const product=this.storedApplyProductFactory();
          if(declared!==null&&declared!==product.factory)fail('E_STORED_APPLY_PROFILE: Product kind mismatch');
          this.expect(';');
          statements.push({kind:'localProduct',name,...product});continue;
        }
        // Keep existing Option, Result, string, bool, and directional bindings.
        const typedTrapResult=this.tokens.slice(this.i,this.i+6).map(t=>t.value).join(' ')==='Result < int , Error >';
        const typedTrapOption=this.tokens.slice(this.i,this.i+9).map(t=>t.value).join(' ')==='Result < Option < int > , Error >';
        const typedTrapBool=this.tokens.slice(this.i,this.i+6).map(t=>t.value).join(' ')==='Result < bool , Error >';
        if(typedTrapResult||typedTrapBool)this.i+=6;
        else if(typedTrapOption)this.i+=9;
        // Keep literal membership metadata until the closed scalar proof
        // checks each initializer and root-scope sequential assignment.
        const literalName=this.tokens[this.i+1]?.kind==='id'&&this.literalDenotations.has(this.peek().value)?this.peek().value:null;
        if(literalName){
          this.literalLocalSeen=true;this.i++;
          const name=this.name();
          this.expect('=');
          const init=this.expression();
          this.expect(';');
          statements.push({kind:'local',name,init,localType:'int',literalName,literalMutable:readOnlyLet,writable:false,taskWritable:false});
          continue;
        }
        let localType=typedTrapBool?'trapBoolResult':typedTrapOption?'trapOptionResult':typedTrapResult?'trapResult':(this.peek().value==='boolean'&&this.tokens[this.i+1]?.kind==='id')?this.valueType():(['Option','Result'].includes(this.peek().value)||(this.scalarDenotations.has(this.peek().value)&&this.tokens[this.i+1]?.kind==='id'))?this.valueType():this.eat('float')?'float':this.eat('int')?'int':this.eat('bool')?'bool':this.eat('string')?'string':(this.peek().value==='String'&&this.tokens[this.i+1]?.kind==='id')?(this.stringAliasToken??=this.tokens[this.i++],'string'):'inferredTrap';
        const name=this.name();
        if(localType==='inferredTrap'&&(this.eat(':')||this.eat('as'))){
          localType=this.valueType();
          if(!['int','float','bool','string'].includes(localType))fail('name-first binding requires primitive type in this profile',this.peek());
        }
        if(this.peek().value===';')fail('E_MISSING_INITIALIZER: explicit initializer required',this.peek());
        const transfer=this.eat('<-');
        if(transfer&&(!readOnlyLet||!['int','bool','string','inferredTrap'].includes(localType)))
          fail('E_OWNERSHIP: scalar arrows require a let declaration',this.peek());
        if(readOnlyLet&&localType==='inferredTrap'){
          const rhs=this.tokens[this.i+(transfer?0:1)];
          const source=rhs?.kind==='id'?statements.findLast(st=>st.kind==='local'&&st.name===rhs.value):null;
          localType=['true','false'].includes(rhs?.value)?'bool':rhs?.kind==='localString'?'string':
            ['string','bool'].includes(source?.localType)&&this.tokens[this.i+(transfer?1:2)]?.value===';'?source.localType:'int';
        }
        const directional=!transfer&&this.takeDirection('<');
        if(!directional&&!transfer)this.expect('=');
        let init;
        if(localType==='inferredTrap'&&!directional&&!isConst){
          if(['trap','trap!','trap!?'].includes(this.peek().value)){
            const spelling=this.tokens[this.i++].value;
            init={kind:'trap',...(spelling==='trap!?'?{mode:'preserve'}:this.trapOptionalV2?{mode:'normalize'}:{}),inner:this.bareRootExpression()};
          }
          else {localType='inferredInt';init=this.bareRootExpression();}
        }else init=this.bareRootExpression();
        this.endRoot();
        if(localType==='inferredInt'&&init.kind==='string')localType='string';
        if(isConst&&directional&&localType!=='int')fail('only directional const int is admitted here',this.peek());
        // Keep the historic directional constexpr profile separate. Ordinary
        // locals are fixed, eagerly initialized runtime values; the validated
        // typed IR owns checking and lowering. Use existing bounded scalar slots.
        if(isConst&&!directional){
          if(localType==='inferredTrap')localType='inferredInt';
          else if(!['int','bool','string'].includes(localType))fail('ordinary const requires bounded int, bool or string in this profile',this.peek());
        }
        // `val mut x = new X()` is `val x = new X()`, with a warning.
        if(isVal&&init.kind==='newClass'&&!directional&&localType==='inferredInt')localType='receiver';
        statements.push({kind:'local',name,init,mutableReceiver:!directional&&(constMut||isVal),immutablePairAlias:!implicitConst&&!constMut&&!readOnlyLet&&!directional&&!transfer&&localType==='inferredInt',constPairAlias:isConst,localType:isConst&&directional?'constInt':directional&&localType==='inferredTrap'?'directionalInferred':localType,writable:readOnlyLet&&['string','bool'].includes(localType),taskWritable:readOnlyLet&&localType==='int',lexicalLet:readOnlyLet&&!directional&&localType==='int',bindingTransfer:transfer});
      } else if(this.peek().kind==='id'&&this.tokens[this.i+1]?.value==='='){
        fail('E_EXPLICIT_SET_REQUIRED: use set name <- value',this.peek(),'E_EXPLICIT_SET_REQUIRED');
      } else if(this.startsDoIf()||['if','ifnot','unless'].includes(this.peek().value)) {
        const prefixed=this.eat('do');
        const head=this.tokens[this.i++].value;
        const predicate=this.expression();
        // Negate the predicate once using the existing typed Boolean IR.
        const condition=head==='if'?predicate:{kind:'not',inner:predicate};
        if(!prefixed&&this.eat('{')){
          const yes=this.statementSequence(['}'],depth+1);this.expect('}');
          let no=[];
          if(this.eat('else')){this.expect('{');no=this.statementSequence(['}'],depth+1);this.expect('}');}
          statements.push({kind:'branch',condition,yes,no});
        }else{
          // Keyword-delimited conditionals alone own their fi.
          const delimiter=prefixed||(head==='if'&&this.peek().value==='then')?'then':'do';
          if(!prefixed&&head==='if'&&delimiter==='do')this.eat(';');
          this.expect(delimiter);
          const arms=[];
          let guard=condition;
          for(;;){
            const yes=this.statementSequence(['elif','else','fi'],depth+1);
            arms.push({condition:guard,yes});
            if(!this.eat('elif'))break;
            if(arms.length>=127)fail('conditional arm limit',this.peek(),'E_VALUE_ARM');
            guard=this.expression();
            this.expect(delimiter);
          }
          let tail=[];
          if(this.eat('else')){
            // A same-line do if starts the nested statement, even after else.
            if(delimiter==='do'&&this.tokens[this.i-1].line===this.peek().line&&!this.startsDoIf())
              this.eat('do');
            tail=this.statementSequence(['fi'],depth+1);
          }
          this.expect('fi');
          for(let i=arms.length-1;i>=0;i--)tail=[{kind:'branch',...arms[i],no:tail}];
          statements.push(tail[0]);
        }
       } else if(this.peek().kind==='id'||this.peek().kind==='int'||this.peek().value==='('){
        const expr=this.bareRootExpression();
        if(this.takeDirection('>')){
          if(depth!==0)fail('LOCAL_BRANCH_SCOPE_UNSUPPORTED',this.peek());
          const isConst=this.eat('const');
          if(!isConst)this.expect('val');
          const localType=this.eat('int')?'int':this.eat('float')?'float':'directionalInferred';
          const name=this.name();
          this.expect(';');
          if(isConst&&localType!=='int')fail('directional const requires int',this.peek());
          statements.push({kind:'local',name,init:expr,localType:isConst?'constInt':localType});
          continue;
        }
        // Only statically resolved pure-void calls are allowed: a direct call,
        // or a method of a class value made earlier in this function.
        const onReceiver=expr.kind==='call'&&!expr.virtualPath&&statements.some(s=>
          s.kind==='local'&&s.localType==='receiver'&&s.name===expr.qualifier);
        if(expr.kind!=='call'||(expr.qualifier!==null&&!onReceiver))
          fail('VOID_STATEMENT_DIRECT_CALL_REQUIRED',this.peek());
        this.endRoot();
        statements.push({kind:'voidCall',expr});
      } else fail('unsupported statement in int function',this.peek());
    }
    if(this.peek().kind==='eof')fail('unterminated function or conditional',this.peek(),'E_EOF');
    return statements;
  }
  // Restricted return-terminating scalar switch. Existing expression IR
  // preserves subject once and priority. No general fallthrough/writeback.
  scalarSwitch(explicit,depth){
    if(depth>64)fail('switch nesting budget exceeded',this.peek());
    const slot='@switch:'+this.i;
    const subject=this.expression();
    this.expect('over');
    const braced=this.eat('{'),end=braced?'}':'end';
    if(!braced&&!explicit)fail('imperative switch requires do or braces',this.peek());
    const arms=[],seen=new Set();
    let fallback=null;
    while(this.peek().value!==end){
      if(this.peek().kind==='eof'||fallback||arms.length>=256)fail('switch delimiter/default/arm limit',this.peek());
      let condition=null;
      if(!this.eat('default')){
        this.expect('case');
        const start=this.i+(this.peek().value==='-'?1:0);
        if(this.tokens[start]?.kind==='int'&&[':',','].includes(this.tokens[start+1]?.value)){
          const labels=[];
          do{
            const value=this.patternLiteral();
            if(typeof value!=='string'||seen.has(value)||labels.length>=64||seen.size>=256)fail('invalid or duplicate integer switch label',this.peek());
            seen.add(value);
            labels.push(value);
          }while(this.eat(','));
          // Match the checked Rust scalar candidate: absolute low-seven-bit
          // residues are injective inside a signed interval of width <=128.
          // Keep the existing typed IR, local subject and ordered arm chain.
          const values=labels.map(BigInt);
          const lo=values.reduce((a,b)=>a<b?a:b),hi=values.reduce((a,b)=>a>b?a:b);
          const subject=()=>({kind:'variable',name:slot});
          const lit=v=>({kind:'int',value:v.toString()});
          const cmp=(op,left,right)=>({kind:'compare',op,left,right,scalarSwitch:true});
          const bin=(op,left,right)=>({kind:'binary',op,left,right});
          const choose=(condition,yes,no)=>({kind:'if',condition,yes,no});
          const miss=()=>({kind:'bool',value:false});
          if(labels.length>=8&&hi-lo<128n){
            const words=[0n,0n];
            for(const v of values){
              const residue=v&127n;
              words[Number(residue>>6n)]|=1n<<(residue&63n);
            }
            const word=choose(cmp('==',bin('&',subject(),lit(64n)),lit(0n)),
              lit(BigInt.asIntN(64,words[0])),lit(BigInt.asIntN(64,words[1])));
            const shifted=bin('>>>',word,bin('&',subject(),lit(63n)));
            const hit=cmp('==',bin('&',shifted,lit(1n)),lit(1n));
            condition=choose(cmp('>=',subject(),lit(lo)),
              choose(cmp('<=',subject(),lit(hi)),hit,miss()),miss());
          }else for(const value of labels){
            const test={kind:'compare',op:'==',left:subject(),right:{kind:'int',value}};
            condition=condition?choose(condition,{kind:'bool',value:true},test):test;
          }
        }else{
          condition=this.expression();
          const scalar=e=>e.kind==='int'||e.kind==='variable'||(e.kind==='neg'&&e.inner.kind==='int');
          if(condition.kind!=='compare'||!scalar(condition.left)||!scalar(condition.right))fail('switch predicate requires scalar comparison',this.peek());
          condition={...condition,scalarSwitch:true};
        }
      }
      this.expect(':');
      const body=this.statementSequence(['case','default',end],depth+1);
      if(!this.returnsOnAllPaths(body))fail('switch arm requires terminating return in this profile',this.peek());
      const value=this.lowerStatements(body,null);
      if(condition===null)fallback=value;
      else arms.push({condition,value});
    }
    this.expect(end);this.eat(';');
    if(!fallback||!seen.size)fail('switch requires integer case and final default',this.peek());
    for(let i=arms.length-1;i>=0;i--)fallback={kind:'if',condition:arms[i].condition,yes:arms[i].value,no:fallback};
    return {kind:'local',name:slot,localType:'int',init:subject,body:fallback};
  }
  // Separate checked scalar statement profile; no task, borrow, cleanup or
  // arbitrary effect statements are admitted inside a loop.
  ordinaryLoopSteps(ends,depth=0){
    if(depth>16)fail('E_ORDINARY_LOOP_PROFILE: branch depth',this.peek());
    const steps=[];let defers=0;
    while(!ends.includes(this.peek().value)){
      if(this.peek().kind==='eof'||steps.length>=128||++this.statementNodes>MAX_TOKENS)
        fail('E_ORDINARY_LOOP_PROFILE: loop statement budget or delimiter',this.peek());
      if(this.eat('while')){
        const condition=this.expression(),braced=this.eat('{');
        if(!braced)this.expect('do');
        const body=this.ordinaryLoopSteps([braced?'}':'done'],depth+1);
        this.expect(braced?'}':'done');
        steps.push({kind:'loop',condition,steps:body});
      }else if(['break','continue'].includes(this.peek().value)){
        const kind=this.tokens[this.i++].value;this.expect(';');
        steps.push({kind});
        if(!ends.includes(this.peek().value))fail('unreachable statement after loop exit',this.peek());
      }else if(this.eat('defer')){
        if(++defers>8||!['stdio . out . write (','process . stdout . write ('].includes(this.tokens.slice(this.i,this.i+6).map(t=>t.value).join(' ')))
          fail('E_STDOUT_PROFILE: loop requires bounded literal stdout defer',this.peek());
        this.i+=6;const message=this.peek();
        if(message.kind!=='localString')fail('E_STDOUT_LITERAL: bounded string literal required',message);
        this.i++;this.expect(')');this.expect(';');
        steps.push({kind:'loopStdoutDefer',message:message.literal});
      }else if(this.eat('set')){
        const name=this.name();this.expect('<-');const value=this.expression();this.expect(';');
        if(value.kind==='variable'&&value.name===name)
          fail('E_SELF_MOVE: cannot assign a binding to itself',this.peek(),'E_SELF_MOVE');
        steps.push({kind:'set',name,value});
      }else if(this.eat('let')){
        this.eat('mut');this.expect('int');const name=this.name();this.expect('=');const init=this.expression();this.expect(';');
        steps.push({kind:'mutableBind',name,init});
      }else if(this.eat('const')||this.eat('val')){
        this.eat('int');const name=this.name();this.expect('=');const init=this.expression();this.expect(';');
        steps.push({kind:'bind',name,init});
      }else if(this.eat('return')||this.eat('^')){
        const value=this.expression();this.expect(';');steps.push({kind:'return',value});
        if(!ends.includes(this.peek().value))fail('unreachable statement after loop return',this.peek());
      }else if(this.eat('if')){
        const condition=this.expression(),braced=this.eat('{');let yes,no=[];
        if(braced){
          yes=this.ordinaryLoopSteps(['}'],depth+1);this.expect('}');
          if(this.eat('else')){this.expect('{');no=this.ordinaryLoopSteps(['}'],depth+1);this.expect('}');}
        }else{
          if(!this.eat('then'))this.expect('do');
          yes=this.ordinaryLoopSteps(['else','fi'],depth+1);
          if(this.eat('else'))no=this.ordinaryLoopSteps(['fi'],depth+1);
          this.expect('fi');
        }
        steps.push({kind:'branch',condition,yes,no});
        const exits=items=>{const last=items.at(-1);return !!last&&(['return','break','continue'].includes(last.kind)||(last.kind==='branch'&&exits(last.yes)&&exits(last.no)));};
        if(exits(yes)&&exits(no)&&!ends.includes(this.peek().value))
          fail('unreachable statement after terminating loop branch',this.peek());
      }else fail('E_ORDINARY_LOOP_PROFILE: unsupported loop statement',this.peek());
    }
    return steps;
  }
  returnsOnAllPaths(stmts) {
    if(!stmts.length)return false;
    const last=stmts[stmts.length-1];
    return last.kind==='scalarSwitch'||last.kind==='return'||last.kind==='effect'||last.kind==='tryCatch'||
      (last.kind==='branch'&&this.returnsOnAllPaths(last.yes)&&this.returnsOnAllPaths(last.no));
  }
  lowerStatements(stmts,fallback) {
    let result=fallback;
    for(let i=stmts.length-1;i>=0;i--) {
      const stmt=stmts[i];
      if(i<stmts.length-1 &&
         (stmt.kind==='scalarSwitch'||stmt.kind==='return'||stmt.kind==='effect'||stmt.kind==='tryCatch' ||
          (this.returnsOnAllPaths(stmt.yes||[])&&this.returnsOnAllPaths(stmt.no||[]))))
        fail('unreachable statement after terminating return/if');
      if(stmt.kind==='scalarSwitch'||stmt.kind==='return'||stmt.kind==='effect')result=stmt.body;
      else if(stmt.kind==='conditionalReturn'){
        if(result===null)fail('RETURN_EXPLICIT_REQUIRED: conditional return needs a fallback');
        result={kind:'conditionalReturn',subject:stmt.subject,selectors:stmt.selectors,fallback:result};
      }
      else if(stmt.kind==='tryCatch'){
        result={kind:'tryCatch',name:stmt.name,body:this.lowerStatements(stmt.body,null),handler:this.lowerStatements(stmt.handler,null)};
        if(stmt.cleanup!==null)result={kind:'rootStdoutDefer',message:stmt.cleanup,body:result};
      }
      else if(stmt.kind==='receiverLiteral'){
        // A final, inert literal declaration must not extend into the join.
        if(i===stmts.length-1)continue;
        if(!this.returnsOnAllPaths(stmts))fail('receiver local requires a closed branch');
        result={kind:'local',name:stmt.name,init:stmt.init,localType:'receiverLiteral',body:result};
      }
      else if(stmt.kind==='receiverRepeat'){
        if(result===null)fail('receiver loop requires a continuation');
        result={...stmt,body:result};
      }
      else if(stmt.kind==='ordinaryLoop'){
        if(result===null)fail('RETURN_EXPLICIT_REQUIRED: loop requires continuation');
        result={kind:'ordinaryLoop',condition:stmt.condition,steps:stmt.steps,body:result};
      }
      else if(stmt.kind==='scalarSet'){
        if(stmt.branchOnly||result===null)
          fail('E_SCALAR_SET_SCOPE: branch assignment requires a single-target scalar join');
        result={kind:'local',name:stmt.name,init:stmt.init,localType:'int',lexicalLet:true,scalarSet:true,body:result};
      }
      else if(stmt.kind==='localPair'){
        if(result===null)fail('RETURN_EXPLICIT_REQUIRED: Pair local must precede a value return');
        result={...stmt,body:result};
      }
      else if(stmt.kind==='localProduct'){
        if(result===null)fail('RETURN_EXPLICIT_REQUIRED: Product local must precede a value return');
        result={kind:'localProduct',name:stmt.name,factory:stmt.factory,fields:stmt.fields,body:result};
      }
      else if(stmt.kind==='local'){
        if(result===null)fail('RETURN_EXPLICIT_REQUIRED: local must precede a value return');
        result={kind:'local',name:stmt.name,init:stmt.init,localType:stmt.localType,...(stmt.mutableReceiver?{mutableReceiver:true}:{}),immutablePairAlias:stmt.immutablePairAlias===true,constPairAlias:stmt.constPairAlias===true,writable:stmt.writable===true,taskWritable:stmt.taskWritable===true,lexicalLet:stmt.lexicalLet===true,rebind:stmt.rebind===true,bindingTransfer:stmt.bindingTransfer===true,transferSet:stmt.transferSet===true,...(stmt.literalName?{literalName:stmt.literalName,literalMutable:stmt.literalMutable===true}:{}),body:result};
      }
      else if(stmt.kind==='stdoutWrite'||stmt.kind==='stdoutDefer'){
        if(result===null)fail('RETURN_EXPLICIT_REQUIRED: stdout must precede a value return');
        result={kind:stmt.kind==='stdoutDefer'?'rootStdoutDefer':'stdoutSeq',message:stmt.message,body:result};
      }
      else if(stmt.kind==='voidCall'){
        if(result===null)fail('RETURN_EXPLICIT_REQUIRED: void call must precede a value return');
        result={kind:'seqVoidCall',call:stmt.expr,value:result};
      }else {
        // Single-target conditional assignment is a value join, not a
        // duplicated continuation. The predicate and selected RHS execute
        // once; the untouched arm reads the prior immutable scalar slot.
        if(stmt.kind==='branch'&&stmt.yes.length===1&&stmt.yes[0].kind==='scalarSet'&&
           (stmt.no.length===0||(stmt.no.length===1&&stmt.no[0].kind==='scalarSet'&&stmt.no[0].name===stmt.yes[0].name))){
          if(result===null)fail('E_SCALAR_SET_SCOPE: scalar join requires a continuation');
          const {name,init}=stmt.yes[0];
          result={kind:'local',name,localType:'int',lexicalLet:true,scalarSet:true,
            init:{kind:'if',condition:stmt.condition,yes:init,no:stmt.no.length?stmt.no[0].init:{kind:'variable',name}},
            body:result};
          continue;
        }
        const yes=this.lowerStatements(stmt.yes,result);
        const no=this.lowerStatements(stmt.no,result);
        if(!yes||!no)fail('RETURN_EXPLICIT_REQUIRED: int function requires return on every if branch');
        result={kind:'if',condition:stmt.condition,yes,no};
      }
    }
    return result;
  }
  // Fall-through after sequential if statements can share a continuation
  // between both branches. The AST is a DAG in memory, but resolving or
  // serializing it expands every occurrence into an IR tree. Detect exponential
  // amplification *before* resolution, JSON, or codegen work begins.
  checkExpandedBudget(root) {
    const memo=new WeakMap();
    function size(expr,depth=0) {
      if(depth>MAX_DEPTH)fail('expanded expression depth exceeded');
      if(memo.has(expr))return memo.get(expr);
      let total=1;
      function add(next) {
        if(next===null||typeof next!=='object')fail('invalid expression during lowering');
        total+=size(next,depth+1);
        if(total>MAX_TOKENS)fail('expanded conditional IR node budget exceeded');
      }
      switch(expr.kind){
        case 'planArity':case 'functionRef':add(expr.target);break;
        case 'methodRef':add(expr.receiver);break;
        case 'invokePlan':case 'transform':add(expr.target);for(const arg of expr.args)add(arg.expr);break;
        case 'receiverRepeat':add(expr.call);add(expr.body);break;
        case 'selfField':case 'partialHole':case 'int':case 'float':case 'bool':case 'string':case 'symbol':case 'variable':case 'guestEffect':case 'rethrow':case 'caughtTypeTest':case 'stageArg':break;
        case 'pipeString':for(const hole of expr.holes)add(hole);break;
        case 'stageSelf':add(expr.inner);break;
        case 'closedNamedStage':add(expr.input);add(expr.body);break;
        case 'tryCatch':add(expr.body);add(expr.handler);break;
        case 'neg':case 'not':case 'trap':case 'scalarCopy':case 'scalarTake':case 'immediateAwait':case 'intTypeTest':case 'inlineScalarTask':add(expr.inner);break;
        case 'binary':case 'compare':add(expr.left);add(expr.right);break;
        case 'closedRecur':
          for(const state of expr.states)add(state.init);
          if(expr.guards){for(const g of expr.guards){add(g.condition);add(g.result);}}
          else{add(expr.condition);add(expr.result);}
          for(const update of expr.updates)add(update);break;
        case 'if':add(expr.condition);add(expr.yes);add(expr.no);break;
        case 'ordinaryLoop': {
          const visit=(steps,d)=>{if(d>16)fail('loop branch depth');for(const st of steps){
            if(++total>MAX_TOKENS)fail('expanded loop budget');
            if(st.kind==='branch'){add(st.condition);visit(st.yes,d+1);visit(st.no,d+1);}
            else if(st.kind==='loop'){add(st.condition);visit(st.steps,d+1);}
            else if(!['break','continue','loopStdoutDefer'].includes(st.kind))add(st.init??st.value);
          }};
          add(expr.condition);visit(expr.steps,0);add(expr.body);break;
        }
        case 'conditionalReturn':add(expr.subject);add(expr.fallback);break;
        case 'seqVoidCall':add(expr.call);add(expr.value);break;
        case 'rootStdoutDefer':case 'stdoutSeq':case 'taskScope':case 'taskDefer':add(expr.body);break;
        case 'taskSet':case 'taskDeferInt':add(expr.value);add(expr.body);break;
        case 'localPair':add(expr.init);add(expr.body);break;
        case 'localProduct':for(const field of expr.fields)add(field.expr);add(expr.body);break;
        case 'local':add(expr.init);add(expr.body);break;
        case 'selfCall':for(const arg of expr.args)add(arg.expr??arg);break;
        case 'newClass':for(const arg of expr.args)add(arg.expr??arg);break;
        case 'methodCall':
          add(expr.receiver);for(const arg of expr.args)add(arg.expr??arg);break;
        case 'libraryProduct':case 'call':case 'intrinsic':for(const arg of expr.args)add(arg.expr??arg);break;
        case 'match':case 'adtMatch':
          add(expr.subject);
          for(const arm of expr.arms)add(arm.body);
          break;
        default:fail('unrecognized lowered expression');
      }
      memo.set(expr,total);
      return total;
    }
    size(root);
  }
  exportDeclaration() {
    this.expect('export');this.expect('pub');
    let visibility='public';
    if(this.eat('[')) {
      this.expect('pkg');this.expect(']');visibility='package';
    }
    let kind=null;
    if(this.eat('class'))kind='class';
    else if(this.eat('fnc'))kind='fnc';
    const name=this.name();this.expect(';');
    return {name,kind,visibility};
  }
  parse() {
    // Oreslang's flat source namespace is compile-time package metadata,
    // not a runtime module/object. It must occur only once at file start.
    let namespace = null;
    // Source-file namespace metadata is NOT a runtime module nor an import.
    // The canonical spelling `use namespace types;` is accepted only at
    // position zero, before any function or import. Preserve the older
    // `namespace types;` spelling for existing program-v2 consumers.
    if (this.eat('use')) {
      this.expect('namespace');
      namespace = this.name();
      let segments=1;
      while(this.eat('.')) {
        if(++segments>8)fail('namespace component budget exceeded',this.peek());
        namespace+='.'+this.name();
      }
      this.expect(';');
    } else if (this.eat('namespace')) {
      namespace = this.name();
      this.expect(';');
    }
    const modules=[],functions=[],generators=[],classes=[],attached=[],contracts=new Map(),usedModules=new Set(),usedClasses=new Set();
    const exportDeclarations=[];
    while(this.peek().value==='denote'){
      if(namespace!==null)fail('namespace denotations require verified type linking',this.peek(),'E_UNSUPPORTED');
      this.scalarDenotation();
    }
    this.resolveDenotations();
    while(this.peek().kind!=='eof'){
      if(this.peek().value==='type'&&this.tokens[this.i+2]?.value==='='){
        if(functions.length||modules.length||classes.length||generators.length||exportDeclarations.length)
          fail('scalar pattern type aliases must precede runtime declarations in this profile',this.peek());
        this.readPatternTypeAlias();
        continue;
      }
      if(this.peek().value==='define'&&this.tokens[this.i+1]?.value==='enum'){
        if(functions.length||modules.length||classes.length||generators.length||exportDeclarations.length||namespace!==null)
          fail('named pattern enums require a closed flat declaration prefix',this.peek());
        this.readPatternEnum();
        continue;
      }
      if(this.peek().value==='define'&&this.tokens[this.i+1]?.value==='fnc'&&
          this.tokens[this.i+3]?.value==='('&&this.tokens[this.i+4]?.value==='Pattern'){
        if(functions.length||modules.length||classes.length||generators.length||exportDeclarations.length||namespace!==null)
          fail('E_PATTERN_DECLARATION_PREFIX',this.peek());
        this.readPatternProjection();
        continue;
      }
      if(this.peek().value==='const'&&this.tokens[this.i+1]?.value==='Regex'){
        if(functions.length||modules.length||classes.length||generators.length||exportDeclarations.length||namespace!==null)
          fail('E_REGEX_DECLARATION_PREFIX',this.peek());
        this.readRegexConstant();
        continue;
      }
      if((this.peek().value==='const'&&this.tokens[this.i+1]?.value==='Pattern')||(this.peek().value==='Pattern'&&this.tokens[this.i+1]?.value==='@')){
        if(functions.length||modules.length||classes.length||generators.length||exportDeclarations.length)
          fail('compile-time Pattern declarations must precede runtime declarations in this profile',this.peek());
        this.readPatternConstant();
        continue;
      }
      if(this.peek().value==='export') {
        if(exportDeclarations.length>=1024)fail('file export budget exceeded',this.peek());
        exportDeclarations.push(this.exportDeclaration());
        continue;
      }
      if(this.peek().value==='import'){
        const next=this.tokens[this.i+1]?.value;
        fail(next==='namespace'
          ? 'import namespace requires verified manifest package index and per-provider linker'
          : 'cross-file import requires verified source graph lowering',this.peek());
      }
      if(this.outOfLineMethodStart()){
        if(attached.length>=4096)fail('out-of-line method budget exceeded',this.peek());
        attached.push(this.outOfLineMethod());
        continue;
      }
      let prefixVisibility=null;
      if(['pub','private'].includes(this.peek().value)&&this.tokens[this.i+1]?.value==='define'){
        prefixVisibility=this.peek().value;this.i++;
      }
      if(this.eat('define')){
        const afterVisibility=['pub','private'].includes(this.peek().value)?this.tokens[this.i++].value:null;
        if(prefixVisibility&&afterVisibility)fail(prefixVisibility==='pub'&&afterVisibility==='pub'?'duplicate pub modifier':'duplicate/conflicting visibility modifier',this.peek());
        const declarationPub=(prefixVisibility||afterVisibility)==='pub';
        const declarationPrivate=(prefixVisibility||afterVisibility)==='private';
        if(this.peek().value==='symbol')
          fail('Symbol declaration/export manifest not implemented',this.peek());
        if(['interface','trait'].includes(this.peek().value)){
          if(declarationPub||declarationPrivate)fail('explicit contract visibility unsupported in local abstract profile',this.peek());
          if(contracts.size>=512)fail('contract declaration budget exceeded',this.peek());
          const contract=this.nominalContractDeclaration(this.tokens[this.i++].value);
          if(usedClasses.has(contract.name)||usedModules.has(contract.name))
            fail('duplicate nominal declaration '+contract.name,this.peek());
          usedClasses.add(contract.name);contracts.set(contract.name,contract);
          continue;
        }
        if(this.eat('class')){
          if(classes.length>=512)fail('class declaration budget exceeded',this.peek());
          const cls=this.classDeclaration(declarationPub,declarationPrivate);
          if(usedClasses.has(cls.name)||usedModules.has(cls.name))
            fail('duplicate class/module name '+cls.name,this.peek());
          usedClasses.add(cls.name);classes.push(cls);
          continue;
        }
        if(this.peek().value==='fnc'||this.peek().value==='routine'||this.peek().value==='<'||
           (['int','void','infer'].includes(this.peek().value)&&['<-','•'].includes(this.tokens[this.i+1]?.value))){
          if(functions.length+generators.length>=512)fail('declaration budget exceeded',this.peek());
          functions.push(this.functions(null,declarationPub,declarationPrivate));
          continue;
        }
        if(declarationPub||declarationPrivate)fail('explicit visibility define is only supported for classes/functions in program-v2',this.peek());
        this.expect('module');const name=this.name();
        if(isProtectedPreludeIdentity(name)||name==='Symbol'||name==='Integer')
          fail('E_PRELUDE_SPOOF: reserved portable intrinsic module name '+name);
        if(usedModules.has(name)||usedClasses.has(name))fail('duplicate module/class name '+name);
        usedModules.add(name);modules.push(name);
        // The closing word matches the opening one.
        let close='}';if(!this.eat('{')){this.eat('as');close='end';}
        let count=0;
        while(!this.eat(close)){
          if(this.peek().kind==='eof')fail('unterminated module '+name,this.peek());
          if(++count>512||functions.length+generators.length>=512)
            fail('declaration budget exceeded',this.peek());
          if(this.generatorStart())generators.push(this.generator(name));
          else functions.push(this.functions(name));
        }
      }else{
        if(functions.length+generators.length>=512)fail('declaration budget exceeded',this.peek());
        if(this.generatorStart())generators.push(this.generator(null));
        else if(this.eat('pure')){
          if(this.peek().value!=='fnc')fail('pure requires fnc',this.peek(),'E_IF_EFFECT');
          const fn=this.functions(null);
          if(fn.genericParameter||fn.throws||!fn.body)fail('unsupported pure declaration',this.peek(),'E_IF_EFFECT');
          functions.push({...fn,pureDeclaration:true});
        }else functions.push(this.functions(null));
      }
    }
    this.attachOutOfLineMethods(classes,attached);
    if((this.scalarDenotations.size||this.literalDenotations.size)&&(classes.length||modules.length||generators.length||exportDeclarations.length))
      fail('denotations with nominal, module, generator or explicit export declarations require linked type identities',this.peek(),'E_UNSUPPORTED');
    if((this.scalarDenotations.size||this.literalDenotations.size)&&(this.patternTypeAliases.size||this.patternConstants.size||this.patternEnums.size))
      fail('denotations combined with compile-time Pattern declarations require linked type identities',this.peek(),'E_UNSUPPORTED');
    // Initial file-scope profile: reject any other occurrence of a pattern
    // constant identifier, including runtime use or shadowing. This is
    // intentionally conservative until the full lexical resolver supports it.
    for(let i=0;i<this.tokens.length;i++){
      const t=this.tokens[i];
      if(t.kind==='id'&&(this.patternProjections.has(t.value)||this.regexConstants.has(t.value)||this.patternConstants.has(t.value)||this.patternEnums.has(t.value))&&!this.patternUses.has(i))
        fail('compile-time Pattern name cannot escape or be shadowed',t);
      if(t.kind==='id'&&(this.patternTypeAliases.has(t.value)||this.unaryAliases.has(t.value))&&!this.patternAliasUses.has(i))
        fail('scalar pattern alias requires a resolved type position; general alias use unsupported',t);
    }
    for(const name of this.patternTypeNames){
      if(usedClasses.has(name)||usedModules.has(name))fail('scalar pattern type name shadowed by declaration '+name,this.peek());
    }
    if(this.stringAliasToken&&(usedClasses.has('String')||usedModules.has('String')))
      fail('E_TYPE_ALIAS_SHADOWED: String requires nominal type resolution',this.stringAliasToken);
    // Local nominal contracts are compile-time obligations only. Check every
    // implementation before erasing the declaration metadata; no runtime cast,
    // interface value, structural projection or dynamic dispatch is admitted.
    for(const f of [...functions,...generators])
      if(f.module===null&&contracts.has(f.name))fail('nominal contract/callable name collision '+f.name);
    const usedContracts=new Set();
    for(const cls of classes){
      const slots=new Map(cls.methods.map(method=>[method.name+'/'+method.params.length,method]));
      // Mutable scalar methods are erased before IR construction. Validate
      // their public signatures while the original parameter names exist.
      if(cls.scalarReceiver)for(const [name,m] of cls.scalarReceiver.methods)
        slots.set(name+'/'+m.params.length,m);
      for(const name of cls.implementsNames){
        const contract=contracts.get(name);
        if(!contract)fail('E_IMPL_UNRESOLVED: unknown local interface or trait '+name);
        usedContracts.add(name);
        for(const required of contract.methods){
          const key=required.name+'/'+required.params.length,actual=slots.get(key);
          if(!actual)fail('MISSING_INSTANCE_OBLIGATION: '+cls.name+'.'+key);
          if(!actual.pub)fail('E_IMPL_VISIBILITY: required method must be public '+cls.name+'.'+key);
          if(actual.returnType!==required.returnType||
             actual.paramTypes.some((type,i)=>type!==required.paramTypes[i])||
             actual.params.some((param,i)=>param!==required.params[i]))
            fail('E_IMPL_SIGNATURE: required method signature mismatch '+cls.name+'.'+key);
        }
      }
      delete cls.implementsNames;
    }
    // This bounded slice cannot export or represent an unused contract type.
    // Do not let a contract-only program masquerade as scalar-only input.
    for(const name of contracts.keys())if(!usedContracts.has(name))
      fail('E_CONTRACT_PROFILE: unused local contract unsupported '+name);
    if(this.booleanAliasToken&&(usedClasses.has('boolean')||usedModules.has('boolean')))
      fail('E_TYPE_ALIAS_SHADOWED: boolean requires nominal type resolution',this.booleanAliasToken);
    if(!functions.length&&!generators.length&&!modules.length&&!classes.length)fail('empty program');
    this.checkLiteralCallableBoundaries(functions);
    // Resolve after declarations so a forward reference cannot inject a field value.
    for(const receiver of this.freshConstructions??[]){
      const param=this.constructorParams?.get(receiver.name);
      if(param&&receiver.args.length===1&&receiver.args[0].name!==null){
        const actual=receiver.args[0];
        if(actual.name!==param)fail('unknown constructor argument '+actual.name);
        receiver.args[0]={name:null,expr:actual.expr};
      }
      if(!this.literalReceivers?.has(receiver.name))continue;
      if(receiver.args.length)fail('E_RECEIVER_ARITY: expected nullary construction');
      receiver.args.push({name:null,expr:{kind:'int',value:this.literalReceivers.get(receiver.name)}});
    }
    return {namespace,modules,functions,generators,classes,exportDeclarations};
  }
  // Literal-set proofs precede scalar erasure. The initial callable slice
  // deliberately admits only closed, pure scalar ASTs, never unchecked
  // public parameters, indirect calls, mutation, effects or task boundaries.
  checkLiteralCallableBoundaries(functions) {
    const members=type=>typeof type==='string'&&type.startsWith('denote:')?this.literalDenotations.get(type.slice(7)):undefined;
    if(!this.literalLocalSeen&&!this.literalExhaustiveMatchSeen&&!functions.some(f=>members(f.returnType)||f.paramTypes?.some(members)))return;
    const slots=new Map();
    const signatures=new Map();
    for(const f of functions){
      const key=f.name+'/'+f.params.length;
      if(slots.has(key))fail('duplicate callable slot '+key);
      slots.set(key,f);
      const inputs=f.params.map((_,i)=>members(f.paramTypes?.[i]));
      if(f.pub&&inputs.some(Boolean))
        fail('E_DENOTE_PUBLIC_PARAMETER: external literal union admission requires a checked host ABI');
      signatures.set(f,{inputs,output:members(f.returnType)});
    }
    let visits=0;
    const provenExhaustive=new Set();
    // Branch-local snapshots. Only compare an already-proven integer
    // binding against a literal; never infer facts from an arbitrary call.
    const narrowed=(condition,scope,truth)=>{
      if(condition.kind==='not')return narrowed(condition.inner,scope,!truth);
      if(condition.kind!=='compare')return scope;
      const {left,right,op}=condition;
      const reversed=left.kind==='int'&&right.kind==='variable';
      const variable=reversed?right:left,literal=reversed?left:right;
      if(variable.kind!=='variable'||literal.kind!=='int')return scope;
      const prior=scope.get(variable.name);
      if(!prior)return scope;
      const test=(a,b)=>{
        if(reversed)[a,b]=[b,a];
        switch(op){
          case '==':return a===b;case '!=':return a!==b;
          case '<':return a<b;case '<=':return a<=b;
          case '>':return a>b;case '>=':return a>=b;
          default:return undefined;
        }
      };
      if(!['==','!=','<','<=','>','>='].includes(op))return scope;
      const subset=new Set([...prior].filter(v=>test(BigInt(v),BigInt(literal.value))===truth));
      // Still validate unreachable arms conservatively; do not use empty
      // proof sets to waive arbitrary type errors.
      if(!subset.size)return scope;
      const next=new Map(scope);next.set(variable.name,subset);return next;
    };
    const requireSubset=(actual,want,label)=>{
      if(want&&(!actual||[...actual].some(v=>!want.has(v))))
        fail('E_DENOTE_MEMBERSHIP: '+label+' is not a proven subset');
    };
    const proof=(e,scope,depth=0,mutable=new Map())=>{
      if(depth>MAX_DEPTH||++visits>MAX_TOKENS)fail('E_DENOTE_LIMIT: proof budget exceeded');
      if(!e)fail('E_DENOTE_BOUNDARY_UNSUPPORTED: missing scalar expression');
      const child=x=>proof(x,scope,depth+1,mutable);
      // Finite abstract interpretation; do not enumerate unbounded products.
      const arithmetic=(left,right,op)=>{
        if(!left||!right||left.size*right.size>128)return undefined;
        const out=new Set();
        for(const a of left)for(const b of right){
          const x=BigInt(a),y=BigInt(b);
          const n=op==='+'?x+y:op==='-'?x-y:op==='*'?x*y:undefined;
          if(n===undefined||n<MIN||n>MAX)return undefined;
          out.add(n.toString());
        }
        return out;
      };
      switch(e.kind){
        case 'int':return new Set([e.value]);
        case 'bool':case 'string':return undefined;
        case 'variable':return scope.get(e.name);
        case 'neg':return arithmetic(new Set(['0']),child(e.inner),'-');
        case 'not':child(e.inner);return undefined;
        case 'binary':return arithmetic(child(e.left),child(e.right),e.op);
        case 'compare':child(e.left);child(e.right);return undefined;
        case 'if':{
          child(e.condition);
          const yes=proof(e.yes,narrowed(e.condition,scope,true),depth+1,mutable);
          const no=proof(e.no,narrowed(e.condition,scope,false),depth+1,mutable);
          return yes&&no&&yes.size+no.size<=128?new Set([...yes,...no]):undefined;
        }
        case 'match':{
          if(e.arms.some(a=>a.guardFalse))fail('E_DENOTE_BOUNDARY_UNSUPPORTED: guarded match in literal callable profile');
          if(e.subjectType==='bool'||e.arms.some(a=>Array.isArray(a.value)))fail('E_DENOTE_BOUNDARY_UNSUPPORTED: grouped or bool match in literal callable profile');
          const subject=child(e.subject);
          const remaining=subject?new Set(subject):undefined;
          let result=new Set(),allKnown=true,hasDefault=false;
          for(const arm of e.arms){
            const armValues=arm.value===null?remaining:remaining?.has(arm.value)?new Set([arm.value]):undefined;
            if(arm.value===null)hasDefault=true;
            const next=new Map(scope);
            if(e.subject.kind==='variable'&&armValues?.size)
              next.set(e.subject.name,new Set(armValues));
            const actual=proof(arm.body,next,depth+1,mutable);
            if(!actual)allKnown=false;
            else for(const v of actual)result.add(v);
            if(arm.value!==null)remaining?.delete(arm.value);
          }
          if(!hasDefault){
            if(!subject?.size||remaining?.size||!e.arms.length)
              fail('E_DENOTE_NONEXHAUSTIVE: literal match requires all possible members or default');
            provenExhaustive.add(e);
          }
          return allKnown&&result.size<=128?result:undefined;
        }
        case 'local':{
          const actual=child(e.init),next=new Map(scope),nextMutable=new Map(mutable);
          if(e.rebind){
            const want=mutable.get(e.name);
            if(!want)fail('E_STRING_REBIND: requires writable typed string local or literal union');
            requireSubset(actual,want,'assignment to '+e.name);
            e.literalRebind=true;e.localType='int';e.writable=false;
            next.set(e.name,want);
          }else{
            if(e.writable||e.taskWritable||e.taskRebind||e.lexicalLet)
              fail('E_DENOTE_BOUNDARY_UNSUPPORTED: mutable binding in literal callable profile');
            if(e.literalName){
              const want=this.literalDenotations.get(e.literalName);
              requireSubset(actual,want,'literal denotation initializer of '+e.name);
              if(e.literalMutable)nextMutable.set(e.name,want);
              next.set(e.name,want);
            }else next.set(e.name,['int','constInt'].includes(e.localType)?actual:undefined);
          }
          return proof(e.body,next,depth+1,nextMutable);
        }
        case 'call':{
          if(e.qualifier!==null)
            fail('E_DENOTE_BOUNDARY_UNSUPPORTED: qualified call in literal callable profile');
          const target=slots.get(e.name+'/'+e.args.length);
          if(!target)fail('E_DENOTE_BOUNDARY_UNSUPPORTED: unresolved direct call '+e.name);
          const sig=signatures.get(target);
          let positional=0;const seen=new Set();
          for(const arg of e.args){
            const index=arg.name===null?positional++:target.params.indexOf(arg.name);
            if(index<0||index>=target.params.length||seen.has(index))
              fail('E_DENOTE_BOUNDARY_UNSUPPORTED: invalid call binding');
            seen.add(index);
            requireSubset(child(arg.expr),sig.inputs[index],'argument '+target.params[index]);
          }
          if(seen.size!==target.params.length)fail('E_DENOTE_BOUNDARY_UNSUPPORTED: incomplete call binding');
          return sig.output;
        }
        default:fail('E_DENOTE_BOUNDARY_UNSUPPORTED: unsupported expression '+e.kind+' in literal callable profile');
      }
    };
    for(const f of functions){
      const sig=signatures.get(f);
      if(f.body!==null){
        const scope=new Map(f.params.map((p,i)=>[p,sig.inputs[i]]));
        requireSubset(proof(f.body,scope),sig.output,'return of '+f.name);
      }
    }
    // A lowered statement DAG can share a match between scopes. Delay
    // conversion of its final arm to a wildcard until every visit passes.
    for(const e of provenExhaustive)e.arms.at(-1).value=null;
    // Only after every body and call site is checked may the existing
    // validated integer ABI be used. No source-level proof metadata leaks.
    for(const f of functions){
      if(f.paramTypes)f.paramTypes=f.paramTypes.map(t=>members(t)?'int':t);
      if(members(f.returnType))f.returnType='int';
      if(f.returnType==='int'&&f.paramTypes?.every(t=>t==='int')){
        delete f.returnType;delete f.paramTypes;
      }
    }
  }
  integer(negative = false) {
    const token=this.peek();
    if (token.kind !== 'int') fail('integer literal expected',token);
    this.i++;
    const n=BigInt(token.value.replaceAll('_','')) * (negative ? -1n : 1n);
    if (n < MIN || n > MAX) fail('int literal outside provisional signed i64',token);
    return n.toString();
  }
  atDirection(op){
    const a=this.peek(),b=this.tokens[this.i+1],c=this.tokens[this.i+2];
    const adjacent=(x,y)=>x?.line===y?.line&&x?.col+1===y?.col;
    return a.value===op&&b?.value===op&&adjacent(a,b)&&!(c?.value===op&&adjacent(b,c));
  }
  takeDirection(op){
    if(!this.atDirection(op))return false;
    this.i+=2;return true;
  }
  scopedCallAhead(){
    return this.peek().value==='::'&&this.tokens[this.i+1]?.value==='call';
  }
  transformationAhead(){
    return ['::','.'].includes(this.peek().value)&&
      ['compose','and_then','partial','curry'].includes(this.tokens[this.i+1]?.value);
  }
  expression(min=0,seed=null,root=false) {
    if (++this.depth > MAX_DEPTH || ++this.expressions > MAX_TOKENS) fail('expression budget exceeded',this.peek());
    try {
      let left = seed??this.primary();
      let stages=0;
      while (true) {
        const token=this.peek();
        let op=token.value, width=1;
        if(['transform','call','invokePlan','functionRef','methodRef'].includes(left.kind)&&
           (op==='('||this.scopedCallAhead()||(min===0&&this.invocationAt(this.i)))){
          if(++stages>64)fail('E_STATIC_CALLABLE: chain limit',token);
          let args;
          if(this.scopedCallAhead()){
            this.i+=2;
            args=this.virtualArgs(false,root);
          }else args=this.eat('(')?this.argumentsAfterOpen():this.explicitArgs();
          left={kind:'invokePlan',target:left,args};
          continue;
        }
        if(this.transformationAhead()){
          if(++stages>64)fail('E_STATIC_CALLABLE: chain limit',token);
          this.i++;
          const name=this.name(),slots=['partial','curry'].includes(name)&&name;
          if(this.scopedCallAhead())this.i+=2;
          const args=this.virtualArgs(slots,root&&op==='::');
          left={kind:'transform',target:left,name,args};
          continue;
        }
        if(op==='.' && ['unwrap','is_none','is_some'].includes(this.tokens[this.i+1]?.value)){
          if(++stages>128)fail('postfix chain exceeds 128 stages',token);
          this.i++;const name=this.name();this.expect('(');
          left={kind:'methodCall',receiver:left,name,args:this.argumentsAfterOpen()};continue;
        }
        if(op==='|>' && min===0){
          this.i++;
          if(++stages>128)fail('pipeline exceeds 128 stages',token);
          if(this.eat('fnc')){
            left=this.namedStage(left,token);
          }else if(this.eat('match')){
            // Subject injection uses the normal checked match IR, not a lambda.
            if(++this.depth>MAX_DEPTH)fail('expression budget exceeded',token);
            try{left=this.matchExpression(left);}finally{this.depth--;}
          }else if(this.eat('trap!')){
            // A synthetic immutable local establishes the upstream value
            // outside the trap. The internal name cannot be source-spelled.
            const name='@receiver:'+this.expressions+':'+this.i;
            const target=this.name();
            this.expect('(');
            const args=this.argumentsAfterOpen();
            left={kind:'local',name,init:left,localType:'int',body:{
              kind:'trap',...(this.trapOptionalV2?{mode:'normalize'}:{}),inner:{kind:'call',qualifier:null,name:target,args:[
                {name:null,expr:{kind:'variable',name}},...args
              ]}
            }};
          }else if(this.peek().value==='await'){
            // No marked callable continuation lowering is admitted yet.
            // Never erase an explicit await in an unmarked callable.
            fail('E_SUSPEND: pipeline await requires a susp/suspends callable',this.peek());
          }else if(['if','ifnot','unless'].includes(this.peek().value)){
            const invert=this.tokens[this.i++].value!=='if';
            let condition=this.receiverPredicate(left);
            if(invert)condition={kind:'not',inner:condition};
            left=this.valueChain(condition);
          }else if(this.peek().value==='?'||this.receiverPredicateStarts()){
            left=this.receiverPredicate(left);
            if(this.eat('?')){
              const yes=this.ternaryArm(0);
              this.expect(':');
              const no=this.ternaryArm(1);
              left={kind:'if',valueRegion:true,condition:left,yes,no};
            }
          }else{
            // Program-v2 admits named root/module calls; no computed callees.
            const at=this.peek();
            if(at.kind!=='id'||GENERATOR_RESERVED.has(at.value))fail('pipeline requires a named function or match',at);
            let name=this.name(),qualifier=null;
            if(this.eat('.')){qualifier=name;name=this.name();}
            const args=this.eat('(')?this.argumentsAfterOpen():[];
            left={kind:'call',qualifier,name,args:[{name:null,expr:left},...args]};
          }
          continue;
        }
        // Recognize contiguous triple shifts only at expression boundaries.
        // Keep individual > tokens for nested nominal generic closers.
        if(op==='<'||op==='>'){
          const adjacent=n=>{const t=this.tokens[this.i+n];return t?.kind==='sym'&&t.value===op&&t.line===token.line&&t.col===token.col+n;};
          if(adjacent(1)&&adjacent(2)){op=op.repeat(3);width=3;}
          else if(adjacent(1)){
            if(op==='>'&&['val','const','let'].includes(this.tokens[this.i+2]?.value))break;
            fail('typed I/O requires capability and suspension lowering; not a numeric shift',token);
          }
        }
        if(op==='is' && min<=8 && this.tokens[this.i+1]?.value==='type' &&
           ['ArithmeticOverflowError','DivisionByZeroError'].includes(this.tokens[this.i+2]?.value)){
          if(left.kind!=='variable')fail('E_CAUGHT_TYPE: expected caught Error binding',token);
          const errorType=this.tokens[this.i+2].value;
          if(this.denotationTargets.has(errorType)||this.literalDenotations.has(errorType)||
             this.patternTypeNames.has(errorType)||this.patternTypeAliases.has(errorType)||
             this.patternEnums.has(errorType)||this.patternConstants.has(errorType))
            fail('E_CAUGHT_TYPE: shadowed core arithmetic error',token);
          this.i+=3;
          left={kind:'caughtTypeTest',name:left.name,errorType};
          continue;
        }
        if (op==='?' && min<=1) {
          this.i++;
          const yes=this.ternaryArm(0);
          this.expect(':');
          const no=this.ternaryArm(1); // right associative, branches remain lazy
          left={kind:'if',valueRegion:true,condition:left,yes,no};
          continue;
        }
        // Word operators lower to already-validated typed comparisons and
        // lazy conditionals, never JS truthiness or eager bitwise operators.
        const compare=['<','>','<=','>=','==','!=','eq','neq'].includes(op);
        const logical=op==='and'||op==='or';
        if(op==='^')fail("E_OPERATOR_CARET: single infix '^' is invalid; use '^^' for integer XOR",token);
        const prec=op==='*'||op==='/'?20:op==='+'||op==='-'?15:
          op==='<<<'||op==='>>>'||op==='ashr'?12:
          ['<','>','<=','>='].includes(op)?9:compare?8:
          op==='&'?7:op==='^^'?6:op==='|'?5:op==='and'?4:op==='or'?3:-1;
        if (prec < min) break;
        this.i+=width;
        const right=this.expression(prec+1);
        if(logical){
          left=op==='and'
            ? {kind:'if',condition:left,yes:right,no:{kind:'bool',value:false}}
            : {kind:'if',condition:left,yes:{kind:'bool',value:true},no:right};
        }else{
          left={kind:compare?'compare':'binary',
            op:op==='eq'?'==':op==='neq'?'!=':op==='^^'?'^':op,left,right};
        }
      }
      return left;
    } finally {this.depth--;}
  }
  receiverPredicateStarts(){
    return ['is','<','>','<=','>=','eq','neq','==','!='].includes(this.peek().value);
  }
  receiverPredicate(left){
    if(this.eat('is')){
      this.eat('type');
      // The portable program-v2 profile has no general nominal type-test ABI.
      this.expect('int');
      return {kind:'intTypeTest',inner:left};
    }
    if(!this.receiverPredicateStarts())return left;
    const op=this.tokens[this.i++].value;
    const right=this.expression(['<','>','<=','>='].includes(op)?10:9);
    return {kind:'compare',op:op==='eq'?'==':op==='neq'?'!=':op,left,right};
  }
  valueChain(condition) {
    const arms=[];
    for(;;){
      this.expect('then');
      arms.push({condition,yes:this.valueArm()});
      if(!this.eat('elif'))break;
      if(arms.length>=127)fail('conditional arm limit',this.peek(),'E_VALUE_ARM');
      condition=this.expression();
    }
    this.expect('else');
    let no=this.valueArm();
    this.expect('fi');
    for(let i=arms.length-1;i>=0;i--)no={kind:'if',valueRegion:true,...arms[i],no};
    return no;
  }
  valueArm() {
    const prefix=[];
    const atEnd=()=>['elif','else','fi'].includes(this.peek().value);
    for(;;){
      if(prefix.length>32)fail('conditional arm prefix limit',this.peek(),'E_VALUE_ARM');
      if(atEnd()||['do','return','^'].includes(this.peek().value))
        fail('conditional arm requires a final expression',this.peek(),'E_VALUE_ARM');
      if(this.eat('const')){
        const localType=this.peek().value;
        if(!['int','bool'].includes(localType))fail('immutable int or bool required',this.peek(),'E_VALUE_ARM');
        this.i++;
        const name=this.name();
        if(GENERATOR_RESERVED.has(name)||isProtectedPreludeIdentity(name))
          fail('reserved arm local',this.peek(),'E_VALUE_ARM');
        this.expect('=');
        const init=this.expression();
        this.expect(';');
        prefix.push({kind:'local',name,localType,init});
        continue;
      }
      if(['let','val','set','await','task','defer'].includes(this.peek().value)||
         (this.peek().kind==='id'&&this.tokens[this.i+1]?.value==='='))
        fail('effect in value conditional',this.peek(),'E_IF_EFFECT');
      let body=this.expression();
      const comma=this.eat(','), semi=!comma&&this.eat(';');
      if(atEnd()){
        if(comma)fail('missing value after comma',this.peek(),'E_VALUE_ARM');
        for(let i=prefix.length-1;i>=0;i--)body={...prefix[i],body};
        return body;
      }
      if(!comma&&!semi)fail('expected arm separator or else',this.peek(),'E_VALUE_ARM');
      // A non-source name prevents a discarded value from capturing a user
      // binding. An ordinary IR local preserves checked faults and ordering.
      prefix.push({kind:'local',name:'#discard/'+this.i,localType:'discardScalar',init:body});
    }
  }
  ternaryArm(min) {
    if(!this.eat('{'))return this.expression(min);
    if(!this.eat('return')&&!this.eat('^'))
      fail('ternary block requires an explicit result; lexical prefixes are unsupported',this.peek(),'E_VALUE_ARM');
    const value=this.expression();
    this.eat(';');
    if(!this.eat('}'))fail("single-result ternary block requires closing '}'",this.peek(),'E_VALUE_ARM');
    return value;
  }
  inlineTask() {
    this.expect('task');
    const explicit=this.eat('<');if(explicit){this.expect('int');this.expect('>');}
    this.expect('{');
    const steps=[], declarations=new Map();let tail=null,scalarOnly=false;
    while(!this.eat('}')){
      if(steps.length>=64)fail('E_SYNC_TASK_PROFILE: task statement budget',this.peek());
      if(tail!==null)fail('E_SYNC_TASK_PROFILE: unreachable task statement',this.peek());
      if(this.peek().value==='if'||(this.peek().value==='do'&&this.tokens[this.i+1]?.value==='if')){
        // Terminal read-only branch sequence. Use the established function
        // statement parser but reject any effect/mutation before lowering.
        if(!explicit||scalarOnly||steps.some(x=>x.kind!=='bind'||x.taskRebind))
          fail('E_INLINE_TASK: branching requires explicit read-only task',this.peek());
        const stmts=this.statementSequence(['}'],1);
        const admit=ss=>{for(const st of ss){
          if(st.kind==='return')continue;
          if(st.kind==='branch'){admit(st.yes);admit(st.no);continue;}
          fail('E_INLINE_TASK: branch admits only returns and read-only conditionals',this.peek());
        }};
        admit(stmts);
        if(!this.returnsOnAllPaths(stmts))fail('E_INLINE_TASK: branch requires explicit return on every path',this.peek());
        tail=this.lowerStatements(stmts,null);continue;
      }
      if(this.eat('return')||this.eat('^')){tail=this.expression();this.expect(';');continue;}
      if(this.peek().value==='val'||this.peek().value==='let'){
        const mutable=this.eat('let');if(!mutable)this.expect('val');this.expect('int');
        const name=this.name();
        if(GENERATOR_RESERVED.has(name)||name==='task'||name==='sync'||declarations.has(name))
          fail('E_TASK_LOCAL: reserved or duplicate task-local name',this.peek());
        this.expect('=');const init=this.expression();this.expect(';');
        declarations.set(name,mutable);scalarOnly||=mutable;steps.push({kind:'bind',name,init});continue;
      }
      if(this.eat('defer')){
        if(this.updateAhead()){
          const name=this.updateName();
          if(declarations.has(name))fail('E_SYNC_TASK_PROFILE: cleanup requires outer mutable int',this.peek());
          const value=this.expression();this.expect(';');
          if(value.kind==='variable'&&value.name===name)
            fail('E_SELF_MOVE: cannot assign a binding to itself',this.peek(),'E_SELF_MOVE');
          if(!['int','variable'].includes(value.kind))fail('E_SYNC_TASK_PROFILE: cleanup requires pure int read',this.peek());
          steps.push({kind:'deferInt',name,value});continue;
        }
        if(!['stdio . out . write (','process . stdout . write (','stdio . stdout . write ('].includes(this.tokens.slice(this.i,this.i+6).map(t=>t.value).join(' ')))fail('E_SYNC_TASK_PROFILE: stdout defer required',this.peek());
        this.i+=6;const t=this.peek();if(t.kind!=='localString')fail('E_SYNC_TASK_PROFILE: literal defer required',t);this.i++;this.expect(')');this.expect(';');steps.push({kind:'defer',message:t.literal});continue;
      }
      if(this.updateAhead()){
        const name=this.updateName();const value=this.expression();this.expect(';');
        if(value.kind==='variable'&&value.name===name)
          fail('E_SELF_MOVE: cannot assign a binding to itself',this.peek(),'E_SELF_MOVE');
        if(declarations.has(name)){
          if(!declarations.get(name))fail('E_TASK_LOCAL_WRITE: only a mutable task local may be assigned',this.peek());
          scalarOnly=true;steps.push({kind:'bind',name,init:value,taskRebind:true});
        }else steps.push({kind:'set',name,value});
        continue;
      }
      fail('E_SYNC_TASK_PROFILE: unsupported task statement',this.peek());
    }
    if(tail===null)fail('E_SYNC_TASK_PROFILE: explicit task return required',this.peek());
    for(let i=steps.length-1;i>=0;i--){const step=steps[i];tail=step.kind==='bind'?{kind:'local',name:step.name,init:step.init,localType:'int',taskRebind:step.taskRebind===true,body:tail}:step.kind==='defer'?{kind:'taskDefer',message:step.message,body:tail}:{kind:step.kind==='deferInt'?'taskDeferInt':'taskSet',name:step.name,value:step.value,body:tail};}
    // Classify the parsed AST, never retry a failed compiler as another profile.
    const pure=(e,d=0)=>{
      if(d>MAX_DEPTH)fail('E_TASK_UNSUPPORTED: task expression depth');
      switch(e.kind){
        case 'int':case 'bool':case 'variable':return true;
        case 'inlineScalarTask':case 'neg':case 'not':return pure(e.inner,d+1);
        case 'binary':case 'compare':return pure(e.left,d+1)&&pure(e.right,d+1);
        case 'if':return pure(e.condition,d+1)&&pure(e.yes,d+1)&&pure(e.no,d+1);
        case 'local':return pure(e.init,d+1)&&pure(e.body,d+1);
        default:return false;
      }
    };
    if(pure(tail))return {kind:'inlineScalarTask',inner:tail};
    // Preserve the existing scalar-only admission boundary: a non-scalar AST
    // is not by itself proof of the checked-effect profile.
    let checkedEffect=false;
    const standaloneUnwraps=[];
    const inspect=(e,d=0)=>{
      if(!e||typeof e!=='object')return;
      if(d>MAX_DEPTH)fail('E_TASK_UNSUPPORTED: task expression depth');
      if(e.kind==='immediateAwait')fail('E_TASK_UNSUPPORTED: await in synchronous inline task',this.peek());
      if(e.kind==='taskSet'||e.kind==='taskDeferInt'||e.kind==='taskDefer'||(e.kind==='methodCall'&&['unwrap','expect'].includes(e.name)))checkedEffect=true;
      if(e.kind==='call'&&e.qualifier!==null&&e.name==='unwrap'&&e.args.length===0)standaloneUnwraps.push(e);
      for(const value of Object.values(e))inspect(value,d+1);
    };
    inspect(tail);
    if(!checkedEffect&&standaloneUnwraps.length){
      // Only the newly admitted standalone path needs this narrower receiver proof.
      for(const expr of standaloneUnwraps)expr.standaloneTaskUnwrap=true;
      checkedEffect=true;
    }
    if(!checkedEffect)fail('E_TASK_UNSUPPORTED: task expression requires a checked-effect operation',this.peek());
    if(!explicit||scalarOnly)fail('E_SYNC_TASK_PROFILE: inferred or mutable task-local profile requires scalar expressions',this.peek());
    // The checked-effect profile remains explicit and does not admit nested tasks.
    const nested=e=>!!e&&typeof e==='object'&&(['inlineScalarTask','taskScope'].includes(e.kind)||Object.values(e).some(nested));
    if(nested(tail))fail('E_SYNC_TASK_PROFILE: nested effectful task unsupported',this.peek());
    return {kind:'taskScope',body:tail};
  }
  namedStage(input,at){
    if(this.namedStageActive)fail('nested named stage unsupported',at,'E_NAMED_STAGE_PROFILE');
    const name=this.generatorIdentifier();
    if(coreBooleanIntrinsic(name)||isCoreConstructor(name))fail('reserved named stage self-name',at);
    this.expect('(');
    const parameter=this.typedParameter(()=>this.generatorIdentifier());
    if(parameter.type!=='int'||parameter.name===name)fail('named stage requires distinct immutable int parameter',at);
    this.expect(')');
    if(!this.eat(':')&&!this.eat('->'))fail('named stage requires explicit result annotation',at,'E_RETURN_ANNOTATION');
    this.expect('int');this.expect('{');
    if(!this.eat('return')&&!this.eat('^'))fail('named stage requires return or caret',at);
    let body;
    this.namedStageActive=true;
    try{body=this.expression();}finally{this.namedStageActive=false;}
    this.eat(';');this.expect('}');
    const close=(e,depth=0)=>{
      if(depth>64)fail('named stage body nesting',at);
      const child=v=>close(v,depth+1);
      switch(e.kind){
        case 'int':return e;
        case 'variable':if(e.name===parameter.name)return {kind:'stageArg'};break;
        case 'call':
          if(e.qualifier===null&&e.name===name&&e.args.length===1&&e.args[0].name===null)
            return {kind:'stageSelf',inner:child(e.args[0].expr)};
          break;
        case 'neg':return {kind:'neg',inner:child(e.inner)};
        case 'binary':
          if(['+','-','*','/'].includes(e.op))return {kind:'binary',op:e.op,left:child(e.left),right:child(e.right)};
          break;
        case 'match':
          if(e.arms.some(a=>a.guardFalse))fail('guarded match in closed named stage unsupported',at,'E_NAMED_STAGE_PROFILE');
          return {kind:'match',subject:child(e.subject),arms:e.arms.map(a=>({value:a.value,body:child(a.body)}))};
      }
      fail('unsupported capture, call or expression in named stage',at,'E_NAMED_STAGE_PROFILE');
    };
    return {kind:'closedNamedStage',input,body:validateNamedStageBody(close(body))};
  }
  primary() {
    // Canonical prefix conditional expression; statement conditionals still
    // belong to statementSequence. Reuse the checked lazy typed if IR and
    // expression recursion budget. No new lowering or unchecked select.
    if(['if','unless','ifnot'].includes(this.peek().value)){
      const invert=this.tokens[this.i++].value!=='if';
      const condition=this.expression();
      return this.valueChain(invert?{kind:'not',inner:condition}:condition);
    }
    if(this.peek().kind==='captureTake'){
      const token=this.tokens[this.i++];
      return {kind:'scalarTake',token,inner:this.expression(30)};
    }
    if(this.eat('copy!')||this.eat('copy!!'))return {kind:'scalarCopy',inner:this.expression(30)};
    if(this.peek().kind==='id' && this.peek().value==='spawn' && this.tokens[this.i+1]?.kind==='id')
      fail('actor spawn requires typed initialization, resource admission and runtime lowering',this.peek(),'E_SPAWN_OPTIONS_UNSUPPORTED');
    if(this.peek().value==='loop'&&this.tokens[this.i+1]?.value==='('){
      const at=this.peek();this.i+=2;
      const states=[],names=new Set();
      do{
        if(states.length>=32)fail('state loop arity limit',at);
        this.expect('val');
        const name=this.generatorIdentifier();
        if(name==='recur'||names.has(name))fail('duplicate or reserved loop state',at);
        // Omitted annotation is checked as int by the existing closedRecur IR.
        // Explicit non-int state types remain outside this scalar profile.
        if(this.eat(':'))this.expect('int');this.expect('=');
        const init=this.expression();
        states.push({name,init});names.add(name);
      }while(this.eat(','));
      this.expect(')');this.expect('{');
      const guards=[];
      let terminalElse=false;
      while(this.eat('if')){
        if(guards.length>=32)fail('state loop guard limit',at);
        const condition=this.expression();this.expect('{');this.expect('break');
        const result=this.expression();this.expect(';');this.expect('}');
        guards.push({condition,result});
        // A final else containing only recur is equivalent to the
        // existing fallthrough backedge. No new IR or recursive call.
        if(this.eat('else')){this.expect('{');terminalElse=true;break;}
      }
      if(!guards.length)fail('state loop requires valued break',at);
      this.expect('recur');this.expect('(');
      const updates=[];
      do{if(updates.length>=32)fail('recur arity limit',at);updates.push(this.expression());}while(this.eat(','));
      this.expect(')');this.expect(';');
      if(terminalElse){this.expect('}');this.eat('fi');}
      this.expect('}');
      if(updates.length!==states.length)fail('recur state arity mismatch',at);
      if(this.peek().value==='(')fail('calling a computed value loop',at);
      return guards.length===1?{kind:'closedRecur',states,...guards[0],updates}:
        {kind:'closedRecur',states,guards,updates};
    }
    // Identical narrow single-break scalar profile to Rust #727.
    // Keep the computed expression boundary; do not admit bare named
    // callable references or a general state-loop result join.
    if(this.peek().value==='loop'&&this.tokens[this.i+1]?.value==='{'){
      const at=this.peek();this.i+=2;this.expect('break');
      const value=this.expression();
      if(!['int','float','bool','string','neg','not','binary','compare','if'].includes(value.kind))
        fail('value-loop operand requires typed CFG lowering',at);
      this.expect(';');this.expect('}');
      if(this.peek().value==='(')fail('calling a computed value loop',this.peek());
      return value;
    }
    if(this.peek().value==='sync'&&this.tokens[this.i+1]?.value==='task'){this.i++;return this.inlineTask();}
    if(['trap','trap!','trap!?'].includes(this.peek().value)){
      const spelling=this.tokens[this.i++].value;
      return {kind:'trap',...(spelling==='trap!?'?{mode:'preserve'}:this.trapOptionalV2?{mode:'normalize'}:{}),inner:this.expression(30)};
    }
    if(this.peek().value==='await')
      fail('E_SUSPEND: await requires a susp/suspends callable',this.peek());
    if(this.eat('!')||this.eat('¬')||this.eat('not'))return {kind:'not',inner:this.expression(30)};
    if(this.peek().value===(this.fieldReceiver??'self')&&this.tokens[this.i+1]?.value==='.'){
      this.i+=2;
      if(this.tokens[this.i+1]?.value==='('){
        const name=this.callableName();this.expect('(');
        return {kind:'selfCall',name,args:this.argumentsAfterOpen()};
      }
      return {kind:'selfField',name:this.classIdentifier()};
    }
    // Both construction spellings enter the checked newClass path.
    const qualified=this.peek().kind==='id'&&this.tokens[this.i+1]?.value==='::';
    if(qualified&&this.tokens[this.i+2]?.value==='make')
      fail('::make requires a value struct',this.peek());
    const virtualNew=qualified&&this.tokens[this.i+2]?.value==='new';
    if(virtualNew||this.eat('new')){
      const explicitRoot=this.invocationRoot===(virtualNew?this.i:this.i-1);
      const className=this.name();
      if(virtualNew){this.expect('::');this.expect('new');}
      this.expect('(');
      let receiver={kind:'newClass',name:className,args:this.argumentsAfterOpen()};
      (this.freshConstructions??=[]).push(receiver);
      while(this.eat('.')){
        const name=this.callableName();
        if(this.scopedCallAhead()){
          this.i+=2;
          return {kind:'methodCall',receiver,name,args:this.virtualArgs(false,explicitRoot)};
        }
        if(explicitRoot&&this.invocationAt(this.i))
          return {kind:'methodCall',receiver,name,args:this.explicitArgs()};
        if(this.transformationAhead()||[')',',',';'].includes(this.peek().value))
          return {kind:'methodRef',receiver,name};
        this.expect('(');
        receiver={kind:'methodCall',receiver,name,args:this.argumentsAfterOpen()};
      }
      return receiver;
    }
    if(this.peek().kind==='pipeString'){
      const tok=this.tokens[this.i++];
      return {kind:'pipeString',segments:tok.segments,holes:tok.holes};
    }
    if(this.peek().kind==='localString')return {kind:'string',value:this.tokens[this.i++].literal};
    if(this.eat('true'))return {kind:'bool',value:true};
    if(this.eat('false'))return {kind:'bool',value:false};
    if (this.eat('-')) {
      if(this.peek().kind === 'int') return {kind:'int',value:this.integer(true)};
      return {kind:'neg',inner:this.expression(30)};
    }
    if(this.eat('+')) return this.expression(30);
    if(this.eat('(')) {
      const e=this.bareRootExpression(true);this.expect(')');
      // Grouping finishes the transformation before the next selection.
      const suffix=this.tokens[this.i+1];
      if(this.peek().value==='::'&&['ref','arity'].includes(suffix?.value)&&
         (e.kind==='transform'||(e.kind==='call'&&e.virtualPath&&
            ['partial','curry','compose','and_then'].includes(e.name)))){
        const close=this.tokens[this.i-1],sep=this.peek();
        if(close.line!==sep.line||sep.line!==suffix.line||close.col+1!==sep.col||sep.col+2!==suffix.col)
          fail('E_VIRTUAL_PATH: expected contiguous selection',sep);
        this.i+=2;
        if(suffix.value==='ref')return {kind:'functionRef',target:e};
        const args=this.virtualArgs(false,false);
        if(args.length)fail('E_VIRTUAL_ARITY: expected zero operands',suffix);
        return {kind:'planArity',target:e};
      }
      return e;
    }
    if(this.eat('switch')) return this.typedSwitchExpression();
    if(this.eat('match')) return this.matchExpression();
    if(this.peek().kind==='int') return {kind:'int',value:this.integer()};
    if(this.peek().kind==='float')return {kind:'float',value:this.tokens[this.i++].value};
    if(this.peek().kind==='symbol'){
      const literal=this.tokens[this.i++];
      return {kind:'symbol',value:literal.value};
    }
    const token=this.peek();
    if (token.kind !== 'id') fail('expression expected',token);
    const callRoot=this.invocationRoot===this.i;
    const first=this.name();
    let qualifier=null, symbol=first;
    if(this.eat('.')) {qualifier=first; symbol=this.name();}
    if(this.peek().value==='::'&&this.tokens[this.i+1]?.value==='ref'&&
       [',',')'].includes(this.tokens[this.i+2]?.value)&&!['pkg','imports'].includes(first)){
      for(let j=this.i-(qualifier?3:1);j<=this.i;j++){
        const a=this.tokens[j],b=this.tokens[j+1];
        if(a.line!==b.line||a.col+a.value.length!==b.col)fail('E_CALLABLE_REF: expected contiguous reference',a);
      }
      this.i+=2;
      return qualifier?{kind:'methodRef',receiver:{kind:'variable',name:first},name:symbol}:
        {kind:'functionRef',target:{kind:'variable',name:first}};
    }
    if(qualifier==='Fnc'&&this.peek().value==='::'&&this.tokens[this.i+1]?.value==='arity'){
      this.i+=2;
      const args=this.virtualArgs(false,false);
      if(args.length)fail('E_VIRTUAL_ARITY: expected zero operands',token);
      return {kind:'planArity',target:{kind:'methodRef',receiver:{kind:'variable',name:qualifier},name:symbol}};
    }
    if(qualifier!==null&&this.scopedCallAhead()){
      this.i+=2;
      return {kind:'call',qualifier,name:symbol,args:this.virtualArgs(false,callRoot)};
    }
    // Restrict generic-call lookahead to earlier, admitted root declarations.
    // Do not globally reinterpret a < b > (c) as a generic invocation.
    let genericLabel=null,explicitGeneric=false;
    if(qualifier===null&&this.scalarGenericNames.has(symbol)&&this.eat('<')){
      explicitGeneric=true;
      if(this.peek().kind==='id'&&this.tokens[this.i+1]?.value==='='){
        genericLabel=this.name();this.expect('=');
      }
      this.expect('int');this.expect('>');this.expect('(');
    }
    if (!explicitGeneric&&!this.eat('(')) {
      if(qualifier){
        if(this.transformationAhead()||[')',',',';'].includes(this.peek().value))
          return {kind:'methodRef',receiver:{kind:'variable',name:qualifier},name:symbol};
        fail('bare module properties not yet supported',token);
      }
      // Existing Oreslang Option constructor spelling: bare None.
      if(first==='None')return {kind:'call',qualifier:'Option',name:'none',args:[]};
      return {kind:'variable', name:first};
    }
    if(qualifier===null&&coreBooleanIntrinsic(symbol))
      return this.namedBooleanReduction(symbol,token);
    if(this.coreBooleanModules.has(qualifier)){
      if(!coreBooleanIntrinsic(symbol))fail('E_CORE_BOOL_IMPORT: unknown core Boolean export '+symbol,token);
      return this.namedBooleanReduction(symbol,token);
    }
    if(qualifier!==null&&symbol==='apply'&&['Tuple','Record'].includes(this.peek().value)&&
       this.tokens[this.i+1]?.value==='.'&&this.tokens[this.i+2]?.value==='of'&&this.tokens[this.i+3]?.value==='('){
      const product=this.storedApplyProductFactory();
      this.expect(')');
      return {kind:'call',qualifier,name:symbol,args:product.fields,
        applyProduct:product.factory==='Record'?'record':'tuple',applyFactory:product.factory};
    }
    if(qualifier!==null&&symbol==='apply'&&(this.peek().value==='{'||this.immediateApplyTupleAhead())){
      const product=this.immediateApplyProduct();
      // This syntax is not general Tuple/Record materialization. Preserve
      // receiver resolution until the ordinary semantic checker has scope.
      return {kind:'call',qualifier,name:symbol,...product};
    }
    // Local aliases can denote Fnc.partial or Fnc.curry. Record a candidate
    // dollar slot here. The checked plan must consume every candidate.
    const args=this.argumentsAfterOpen(null,qualifier===null||(qualifier==='Fnc'&&symbol==='apply')?'candidate':
      ['partial','curry'].includes(symbol)&&symbol);
    if(qualifier!==null&&!args.length&&['curry','partial','call'].includes(symbol))
      return {kind:'call',qualifier,name:symbol,args,emptyParens:true};
    if(explicitGeneric)return {kind:'call',qualifier,name:symbol,args,explicitGeneric,genericLabel};
    // Named integer operations retain their semantics; raw % remains reserved.
    // The binary ops below are internal IR names, never source syntax.
    if(qualifier==='Integer'){
      const ops={rem:'%',mod:'mod',bit_xor:'^'};
      if(!Object.hasOwn(ops,symbol))fail('Integer.'+symbol+' is unsupported; use Integer.rem, Integer.mod or Integer.bit_xor',token);
      if(args.length!==2)fail('Integer.'+symbol+' requires two arguments',token);
      if(args.some(a=>a.name!==null))fail('Integer.'+symbol+' takes positional arguments',token);
      return {kind:'binary',op:ops[symbol],left:args[0].expr,right:args[1].expr};
    }
    // Canonical Oreslang constructors also work as pure aliases for the
    // same statically checked intrinsics; don't introduce any new host API.
    if(qualifier===null){
      const constructors={Some:['Option','some'],Ok:['Result','ok'],Err:['Result','err']};
      if(Object.hasOwn(constructors,symbol) && isCoreConstructor(symbol)){
        const [scope,name]=constructors[symbol];
        return {kind:'call',qualifier:scope,name,args};
      }
    }
    return {kind:'call',qualifier,name:symbol,args};
  }
  namedBooleanReduction(name, token) {
    // Literal packs are private scalar temporaries, never first-class arrays.
    const pack=this.eat('['), identity=name==='And';
    let values=[];
    if(pack){
      if(!this.eat(']')){
        do {
          if(values.length>=32)fail('Boolean reduction operand limit',token);
          values.push(this.expression());
        } while(this.eat(','));
        this.expect(']');
      }
      this.expect(')');
    }else{
      const args=this.argumentsAfterOpen();
      if(args.length<2||args.length>32)fail(name+' requires 2..32 scalar operands',token);
      if(args.some(arg=>arg.name!==null))fail(name+' takes positional arguments',token);
      values=args.map(arg=>arg.expr);
    }
    const bool=value=>({kind:'bool',value});
    const strict=inner=>({kind:'not',inner:{kind:'not',inner}});
    // The existing typed conditional and comparison IR checks both operands,
    // including unreachable runtime branches. XOR uses strict bool operands,
    // not the integer comparison overload.
    const fold=items=>{
      if(!items.length)return bool(identity);
      return items.slice(1).reduce((left,right)=>{
        if(name==='And')return {kind:'if',condition:left,yes:right,no:bool(false)};
        if(name==='Or')return {kind:'if',condition:left,yes:bool(true),no:right};
        return {kind:'compare',op:'!=',left,right:strict(right)};
      },strict(items[0]));
    };
    if(!pack)return fold(values);
    const prefix='@bool-pack:'+this.i+':';
    const names=values.map((_,i)=>prefix+i);
    // Evaluate each input exactly once, in order, even when the reduction
    // result is already determined. Internal names cannot be source-spelled.
    let body=fold(names.map(name=>({kind:'variable',name})));
    for(let i=values.length-1;i>=0;i--)
      body={kind:'local',name:names[i],localType:'bool',init:values[i],body};
    return body;
  }
  // Pattern descriptors exist only inside the parser. The existing checked
  // scalar match IR receives bounded canonical literals or an int-domain proof.
  regexConstants = new Map();
  patternProjections = new Map();
  readPatternProjection() {
    if(this.patternProjections.size>=32)fail('E_PATTERN_FUNCTION_LIMIT',this.peek());
    this.expect('define');this.expect('fnc');
    const checkedName=()=>{
      const t=this.peek(),name=this.name();
      if(name==='_'||['Pattern','Regex','regex','is','on','first'].includes(name)||
         GENERATOR_RESERVED.has(name)||isProtectedPreludeIdentity(name)||this.hasPatternName(name)||
         this.regexConstants.has(name)||this.patternEnums.has(name)||this.patternProjections.has(name)||
         this.patternTypeAliases.has(name)||this.unaryAliases.has(name))fail('E_PATTERN_FUNCTION_NAME',t);
      return name;
    };
    const index=this.i,name=checkedName(),params=[];
    this.patternUses.add(index);
    this.expect('(');
    do {
      if(params.length>=16)fail('E_PATTERN_PARAMETER_LIMIT',this.peek());
      this.expect('Pattern');
      const parameter=checkedName();
      if(parameter===name||params.includes(parameter))fail('E_PATTERN_PARAMETER_NAME',this.peek());
      params.push(parameter);
    } while(this.eat(','));
    this.expect(')');this.expect(':');this.expect('Pattern');
    this.expect('{');this.expect('return');
    const slot=params.indexOf(this.name());
    if(slot<0)fail('E_PATTERN_RETURN',this.peek());
    this.expect(';');this.expect('}');
    this.patternProjections.set(name,{arity:params.length,slot});
  }
  readRegexConstant() {
    this.expect('const');this.expect('Regex');
    const index=this.i,name=this.name();
    if(this.patternProjections.has(name)||this.regexConstants.size>=32||this.unaryAliases.has(name)||this.regexConstants.has(name)||this.patternConstants.has(name)||
       this.patternTypeAliases.has(name)||this.patternEnums.has(name)||GENERATOR_RESERVED.has(name)||
       isProtectedPreludeIdentity(name)||['Regex','Pattern','_'].includes(name))
      fail('E_REGEX_NAME',this.tokens[index]);
    this.expect('=');this.expect('Regex');this.expect('(');
    const token=this.peek();
    if(token.kind!=='localString')fail('E_REGEX_CONSTANT',token);
    if(token.unknownEscape)fail('E_REGEX_ESCAPE: double the backslash inside a quoted string',token);
    this.i++;this.expect(')');this.expect(';');
    try { booleanInstructions(token.literal); }
    catch(e) { fail('E_REGEX_COMPILE: '+e.message,token); }
    this.patternUses.add(index);
    this.regexConstants.set(name,token.literal);
  }
  hasPatternName(name) {
    return this.patternConstants.has(name)||coreVariantPattern(name)!==null;
  }
  resolvePatternName(name) {
    if(this.patternConstants.has(name))return this.patternConstants.get(name);
    const core=coreVariantPattern(name);
    if(!core)return undefined;
    // The flat declaration profile resolves explicit Pattern declarations
    // first. Once used, an auto-import participates in the existing
    // conservative no-escape/no-shadow checks. Do not insert unused names.
    if(this.patternTypeAliases.has(name)||this.patternEnums.has(name))
      fail('ambiguous core Pattern name '+name,this.peek());
    const entry={array:false,pattern:{values:[],types:[],variants:[{tag:core.tag,kind:core.kind}]},elements:null};
    this.patternConstants.set(name,entry);
    return entry;
  }
  patternRef(array) {
    const at=this.peek(),entry=this.resolvePatternName(at.value);
    if(at.kind!=='id'||!entry||entry.array!==array)
      fail('expected previously declared compile-time '+(array?'Pattern[]':'Pattern'),at);
    this.patternUses.add(this.i++);
    return entry.pattern;
  }
  combinePatterns(parts) {
    const values=[],types=[],variants=[],regexes=[];
    for(const part of parts){
      regexes.push(...(part.regexes??[]));
      for(const v of part.variants??[]){
        if(variants.some(x=>x.tag===v.tag))fail('duplicate variant domain in pattern set',this.peek());
        variants.push(v);
      }
      for(const v of part.values){
        if(values.includes(v))fail('duplicate pattern literal alternative',this.peek());
        values.push(v);
      }
      for(const t of part.types){
        if(types.includes(t))fail('duplicate canonical type in pattern set',this.peek());
        types.push(t);
      }
      if(values.length+types.length+variants.length+regexes.length>64)fail('compile-time pattern expansion limit',this.peek());
    }
    if(!values.length&&!types.length&&!variants.length&&!regexes.length)fail('empty pattern set',this.peek());
    if(variants.length&&(values.length||types.length||regexes.length))fail('mixed scalar and variant Pattern set unsupported in this profile',this.peek());
    return {values,types,...(variants.length?{variants}:{}),...(regexes.length?{regexes}:{})};
  }
  scalarPatternTypeAtom() {
    const builtin=new Map([['int','int'],['Int','int'],['bool','bool'],['boolean','bool'],
      ['string','string'],['String','string'],['float','float'],['f64','float']]);
    const at=this.peek(),type=builtin.get(at.value),resolved=this.patternTypeAliases.get(at.value);
    if(at.kind!=='id'||(type===undefined&&resolved===undefined))
      fail('unknown or forward/cyclic scalar pattern type',at);
    if(resolved!==undefined)this.patternAliasUses.add(this.i);
    else this.patternTypeNames.add(at.value);
    this.i++;
    return {values:[],types:resolved===undefined?[type]:resolved};
  }
  readPatternTypeAlias() {
    this.expect('type');const index=this.i,name=this.name();
    if(this.patternProjections.has(name)||this.regexConstants.has(name)||this.unaryAliases.has(name)||this.patternConstants.has(name)||this.patternTypeAliases.has(name)||this.patternEnums.has(name)||
       GENERATOR_RESERVED.has(name)||['Pattern','Int','String','string','float','f64','boolean','bool','int'].includes(name))
      fail('duplicate or reserved scalar pattern alias',this.tokens[index]);
    if(this.patternTypeAliases.size+this.unaryAliases.size>=128)fail('scalar pattern alias declaration limit',this.peek());
    this.expect('=');const parts=[];
    if(this.peek().value==='('&&this.tokens[this.i+1]?.value==='int'&&this.tokens[this.i+2]?.value===')'){
      for(const token of ['(','int',')','.','='])this.expect(token);
      const eq=this.tokens[this.i-1],gt=this.peek();
      if(gt.line!==eq.line||gt.col!==eq.col+1)fail('E_CALLBACK_TYPE: split arrow',gt);
      this.expect('>');this.expect('int');this.expect(';');
      this.unaryAliases.add(name);
      this.patternAliasUses.add(index);
      return;
    }
    do {
      if(parts.length>=64)fail('scalar type alias alternative limit',this.peek());
      parts.push(this.scalarPatternTypeAtom());
    } while(this.eat('|'));
    this.expect(';');
    this.patternAliasUses.add(index);
    this.patternTypeAliases.set(name,this.combinePatterns(parts).types);
  }
  patternTypeList() {
    const list=this.eat('in'),parts=[];
    if(list&&this.peek().value!=='['){
      const entry=this.patternRef(true);
      if(entry.regexes||entry.values.length||(entry.variants??[]).some(v=>v.kind!=='type'))fail('is in requires type-test-only Pattern[]',this.peek());
      return entry;
    }
    if(list)this.expect('[');
    do {
      if(list&&this.hasPatternName(this.peek().value)){
        const p=this.patternRef(false);
        if(p.regexes||p.values.length||(p.variants??[]).some(v=>v.kind!=='type'))fail('is in requires type-test-only patterns',this.peek());
        parts.push(p);
      }else if(['Some','None','Ok','Err'].includes(this.peek().value)){
        parts.push({values:[],types:[],variants:[{tag:this.name(),kind:'type'}]});
      }else parts.push(this.scalarPatternTypeAtom());
    } while(list&&this.eat(','));
    if(list)this.expect(']');
    return this.combinePatterns(parts);
  }
  patternArray(depth) {
    return this.combinePatterns(this.patternArrayElements(depth));
  }
  patternArrayElements(depth) {
    if(depth>32)fail('compile-time pattern nesting limit',this.peek());
    this.expect('[');
    const parts=[];
    if(this.peek().value===']')fail('empty Pattern[] is unsupported in this profile',this.peek());
    do {
      if(parts.length===64)fail('compile-time pattern collection limit',this.peek());
      parts.push(this.patternDescriptor(depth+1));
    } while(this.eat(',')&&this.peek().value!==']');
    this.expect(']');
    return parts;
  }
  patternMembership(depth) {
    if(depth>32)fail('compile-time pattern nesting limit',this.peek());
    if(this.peek().value!=='[')return this.patternRef(true);
    const next=this.tokens[this.i+1];
    if(['on','is','in'].includes(next?.value)||this.hasPatternName(next?.value))
      return this.patternArray(depth+1);
    this.expect('[');
    const parts=[];
    if(this.peek().value===']')fail('empty membership list',this.peek());
    do {
      if(parts.length===64)fail('membership limit: 64 integer alternatives',this.peek());
      parts.push({values:[this.patternLiteral()],types:[]});
    } while(this.eat(',')&&this.peek().value!==']');
    this.expect(']');
    return this.combinePatterns(parts);
  }
  // Closed comparison operand: a signed int literal or existing lexical
  // name. Never parse arbitrary expressions, calls, or implicit binders.
  scalarPayloadConstraint(at) {
    if(this.peek().kind==='id'&&!['true','false'].includes(this.peek().value)){
      const name=this.name();
      if(name==='_'||GENERATOR_RESERVED.has(name)||isProtectedPreludeIdentity(name))
        fail('invalid existing payload comparison name',at);
      return {name};
    }
    const value=this.patternLiteral();
    if(typeof value!=='string')fail('only int payload comparisons admitted',at);
    return value;
  }
  patternLiteral() {
    if(this.eat('true'))return true;
    if(this.eat('false'))return false;
    return this.integer(this.eat('-'));
  }
  // Closed matcher profile: one lexical int subject, finite equality union.
  // No function lookup, captures, effects, runtime allocation or hidden calls.
  closedMatcherPattern() {
    this.expect('|');
    const at=this.peek(),name=this.name();
    if(GENERATOR_RESERVED.has(name)||this.patternConstants.has(name)||this.patternTypeAliases.has(name)||name==='_')
      fail('reserved or shadowed matcher parameter',at);
    this.expect('|');this.expect('->');
    const parts=[];
    do {
      if(parts.length>=64)fail('matcher alternatives exceed 64',this.peek());
      const subject=this.peek();
      if(subject.kind!=='id'||subject.value!==name)fail('matcher must compare its own subject',subject);
      this.i++;
      if(!this.eat('eq')&&!this.eat('=='))fail('matcher requires exact integer equality',this.peek());
      parts.push({values:[this.integer(this.eat('-'))],types:[]});
    } while(this.eat('or'));
    return this.combinePatterns(parts);
  }
  patternDescriptor(depth=0) {
    if(depth>32)fail('compile-time pattern nesting limit',this.peek());
    const projection=this.patternProjections.get(this.peek().value);
    if(projection){
      this.patternUses.add(this.i++);
      this.expect('(');
      let result;
      for(let i=0;i<projection.arity;i++){
        if(i)this.expect(',');
        // Full validation is required even when the body returns another argument.
        const arg=this.hasPatternName(this.peek().value)?this.directPatternRef():this.patternDescriptor(depth+1);
        if(i===projection.slot)result=arg;
      }
      this.expect(')');
      return result;
    }
    if(this.eat('on')){
      if(this.hasPatternName(this.peek().value))return this.patternRef(false);
      if(['Some','None','Ok','Err'].includes(this.peek().value))return {values:[],types:[],variants:[{tag:this.name(),kind:'variant'}]};
      return {values:[this.patternLiteral()],types:[]};
    }
    if(this.eat('regex!')){
      const operand=this.peek();
      if(operand.kind!=='id'||!this.regexConstants.has(operand.value))fail('E_REGEX_OPERAND: expected Regex',operand);
      this.patternUses.add(this.i++);
      return {values:[],types:[],regexes:[this.regexConstants.get(operand.value)]};
    }
    if(this.eat('match'))return this.closedMatcherPattern();
    if(this.eat('is'))return this.patternTypeList();
    if(this.eat('in'))return this.patternMembership(depth+1);
    return this.patternRef(false);
  }
  readPatternConstant() {
    const sigil=this.peek().value==='Pattern';
    if(!sigil)this.expect('const');
    this.expect('Pattern');
    if(sigil)this.expect('@');
    const array=!sigil&&this.eat('[');
    if(array)this.expect(']');
    const index=this.i,name=this.name();
    if(this.patternProjections.has(name)||this.regexConstants.has(name)||this.unaryAliases.has(name)||this.patternConstants.has(name)||this.patternTypeAliases.has(name)||this.patternEnums.has(name)||GENERATOR_RESERVED.has(name)||name==='Pattern')
      fail('duplicate or reserved compile-time Pattern name',this.tokens[index]);
    if(this.patternConstants.size>=128)fail('compile-time Pattern declaration limit',this.peek());
    this.expect('=');
    const elements=array?this.patternArrayElements(0):null;
    const pattern=array?this.combinePatterns(elements):this.patternDescriptor();
    this.expect(';');
    this.patternUses.add(index);
    this.patternConstants.set(name,{array,pattern,elements});
  }
  // Closed finite scalar pattern enum namespace. A member is a predicate,
  // never a nominal runtime tag. No user code or arbitrary expression is
  // evaluated during expansion. Backward-only aliases resolve to values.
  readPatternEnum() {
    this.expect('define');this.expect('enum');
    const index=this.i,name=this.name();
    if(this.patternEnums.has(name)||this.patternConstants.has(name)||this.patternTypeAliases.has(name)||
       GENERATOR_RESERVED.has(name)||CLASS_METHOD_RESERVED.has(name)||isProtectedPreludeIdentity(name)||
       ['Pattern','Int','String','Option','Result','Some','None','Ok','Err','Integer','Symbol'].includes(name))
      fail('duplicate or reserved named pattern enum',this.tokens[index]);
    if(this.patternEnums.size>=64)fail('named pattern enum namespace limit',this.peek());
    this.patternUses.add(index);
    const members=new Map();
    this.patternEnums.set(name,members);
    this.expect('as');
    while(!this.eat('end')){
      if(this.peek().kind==='eof'||members.size>=64)fail('unterminated or oversized named pattern enum',this.peek());
      const at=this.peek(),member=this.name();
      if(members.has(member)||GENERATOR_RESERVED.has(member)||member===name)fail('duplicate or reserved named pattern member',at);
      const parameters=[];
      if(this.eat('(')){
        do {
          this.expect('int');const p=this.name();
          if(parameters.length>=2||parameters.includes(p)||GENERATOR_RESERVED.has(p)||p===name||p===member)
            fail('invalid or excessive pattern input parameter',at);
          parameters.push(p);
        } while(this.eat(','));
        this.expect(')');
      }
      this.expect('->');
      let value=null,interval=null,template=null;
      if(parameters.length){
        this.expect('on');
        if(parameters.length===2){
          this.expect(parameters[0]);this.expect('.');this.expect('.');this.expect(parameters[1]);
          template='between';
        }else{
          const op=this.peek().value;
          if(['<','<=','>','>='].includes(op)){this.i++;template=op;}
          else template='eq';
          this.expect(parameters[0]);
        }
      }else if(this.eat('on')){
        const op=this.peek().value;
        if(['<','<=','>','>='].includes(op)){
          this.i++;
          const n=BigInt(this.integer(this.eat('-')));
          interval=op==='<'?[MIN,n-1n]:op==='<='?[MIN,n]:op==='>'?[n+1n,MAX]:[n,MAX];
        }else{
          value=this.integer(this.eat('-'));
          if(this.eat('.')){this.expect('.');interval=[BigInt(value),BigInt(this.integer(this.eat('-')))];value=null;}
        }
      }else{
        // Only a previously admitted closed member can be an alias;
        // cycles, forward edges and parameterized aliases fail closed.
        const alias=this.namedPatternEnumRef(false);value=alias.values[0]??null;interval=alias.interval??null;
      }
      members.set(member,{parameters:parameters.length,template,value,interval});
      this.eat(';');
    }
    if(!members.size)fail('empty named pattern enum',this.peek());
  }
  namedPatternEnumRef(allowParameter=true) {
    const at=this.peek(),members=this.patternEnums.get(at.value);
    if(at.kind!=='id'||!members)fail('unknown named pattern enum',at);
    this.patternUses.add(this.i++);
    this.expect('.');
    const member=this.name(),entry=members.get(member);
    if(!entry)fail('unknown or forward/cyclic named pattern member',at);
    let value=entry.value;
    if(entry.parameters){
      if(!allowParameter)fail('parameterized named pattern aliases unsupported',at);
      this.expect('(');
      value=this.integer(this.eat('-'));
      let second=null;
      if(entry.parameters===2){this.expect(',');second=this.integer(this.eat('-'));}
      this.expect(')');
      const n=BigInt(value),op=entry.template;
      if(op!=='eq'){
        const interval=op==='between'?[n,BigInt(second)]:op==='<'?[MIN,n-1n]:op==='<='?[MIN,n]:op==='>'?[n+1n,MAX]:[n,MAX];
        return {values:[],types:[],interval};
      }
    }else if(this.peek().value==='(')fail('closed named pattern member takes no arguments',at);
    return entry.interval?{values:[],types:[],interval:entry.interval}:{values:[value],types:[]};
  }
  directPatternRef() {
    const at=this.peek(),entry=this.resolvePatternName(at.value);
    if(at.kind!=='id'||!entry)fail('unknown compile-time Pattern',at);
    if(this.tokens[this.i+1]?.value!=='[')return this.patternRef(false);
    if(!entry.array||!Array.isArray(entry.elements))fail('index requires Pattern[]',at);
    this.patternUses.add(this.i++);
    this.expect('[');
    const indexToken=this.peek();
    // Parse bounded literal with exact integer semantics before host conversion.
    const index=BigInt(this.integer());
    this.expect(']');
    if(index<0n||index>=BigInt(entry.elements.length))fail('Pattern index out of bounds',indexToken);
    return entry.elements[Number(index)];
  }
  scalarPatternArm(pattern) {
    if(pattern.variants?.length)fail('variant Pattern requires an ADT subject',this.peek());
    if(pattern.values.some(v=>typeof v==='boolean')) {
      if(pattern.types.length||pattern.values.some(v=>typeof v!=='boolean'))
        fail('mixed boolean pattern sets unsupported in this profile',this.peek());
      return {tag:pattern.values.length===1?'integer':'membership',value:pattern.values.length===1?pattern.values[0]:pattern.values};
    }
    if(pattern.types.includes('int'))return {tag:'wildcard',value:null};
    if(pattern.values.length===1)return {tag:'integer',value:pattern.values[0]};
    if(pattern.values.length)return {tag:'membership',value:pattern.values};
    fail('pattern set does not cover admitted int subject',this.peek());
  }
  // Restricted typed range slice: exact signed i64, disjoint ordinary arms,
  // no guards or mixed membership/type descriptors. Sort a detached list;
  // never change the source order of emitted comparisons or arm bodies.
  lowerNamedRangeMatch(subject,arms,slot,typed) {
    if(!typed||arms.length>64)fail('named range match requires match<int> and at most 64 arms');
    const ranges=[];let fallback=false;
    for(const [i,arm] of arms.entries()){
      if(arm.guardFalse||arm.resolvedTypeWildcard)fail('guarded/type pattern mixed with named ranges unsupported');
      if(arm.tag==='wildcard'){if(i!==arms.length-1)fail('named range fallback must be final');fallback=true;continue;}
      if(arm.tag!=='range'&&(arm.tag!=='integer'||typeof arm.value!=='string'))fail('named range match requires exact integer arms');
      const [lo,hi]=arm.interval??[BigInt(arm.value),BigInt(arm.value)];
      if(lo<MIN||hi>MAX||lo>hi)fail('unreachable empty named range arm');
      ranges.push([lo,hi]);
    }
    const sorted=[...ranges].sort((a,b)=>a[0]<b[0]?-1:a[0]>b[0]?1:0);
    let next=MIN,gap=null,previous=null;
    for(const [lo,hi] of sorted){
      if(previous!==null&&lo<=previous)fail('overlapping named range match at '+lo);
      if(gap===null&&lo>next)gap=next;
      next=hi+1n;previous=hi;
    }
    if(gap===null&&next<=MAX)gap=next;
    if(!fallback&&gap!==null)fail('non-exhaustive named range match; uncovered value '+gap);
    if(fallback&&gap===null)fail('unreachable wildcard after complete named range coverage');
    const subjectRef=()=>({kind:'variable',name:slot});
    const lit=n=>({kind:'int',value:n.toString()});
    const cmp=(op,n)=>({kind:'compare',op,left:subjectRef(),right:lit(n)});
    // All branch results are independently int-checked via typed locals.
    const typedBody=(body,i)=>({kind:'local',name:slot+':result:'+i,localType:'int',init:body,body:{kind:'variable',name:slot+':result:'+i}});
    let body=typedBody(arms.at(-1).body,arms.length-1);
    for(let i=arms.length-2;i>=0;i--){
      const a=arms[i],[lo,hi]=a.interval??[BigInt(a.value),BigInt(a.value)];
      const condition=lo===hi?cmp('==',lo):{kind:'if',condition:cmp('>=',lo),yes:cmp('<=',hi),no:{kind:'bool',value:false}};
      body={kind:'if',condition,yes:typedBody(a.body,i),no:body};
    }
    return {kind:'local',name:slot,localType:'int',init:subject,body};
  }
  // Restricted explicit int-result switch: reuse checked local/if IR.
  // Only literal scalar labels and literal Boolean guards are admitted.
  // Guarded labels do not contribute to definite coverage, including true.
  typedSwitchExpression() {
    const slot='@typed-switch:'+this.i;
    this.expect('<');this.expect('int');this.expect('>');
    const subject=this.expression();this.expect('over');
    const arms=[],seen=new Set();
    let domain=null,complete=false;
    const validBody=stmts=>{
      const tail=stmts.at(-1);
      if(!tail||!stmts.slice(0,-1).every(s=>s.kind==='local'&&s.localType==='int'&&
        !s.writable&&!s.taskWritable&&!s.lexicalLet&&!s.rebind&&!s.bindingTransfer&&
        !s.transferSet&&!s.literalName))return false;
      return tail.kind==='return'||(tail.kind==='branch'&&validBody(tail.yes)&&validBody(tail.no));
    };
    while(this.peek().value!=='end'){
      if(this.peek().kind==='eof'||arms.length>=64||complete)
        fail('E_SWITCH_COVERAGE: switch delimiter, coverage or arm limit',this.peek());
      let label=null,guard=null;
      if(this.eat('default')) {
        if(domain===null)fail('E_SWITCH_COVERAGE: at least one scalar case required',this.peek());
        complete=true;
      } else {
        this.expect('case');
        const at=this.peek();
        if(at.kind!=='int'&&!['-','true','false'].includes(at.value))
          fail('E_SWITCH_LABEL: scalar literal case required',at);
        label=this.patternLiteral();
        const kind=typeof label==='boolean'?'bool':'int';
        if(domain!==null&&kind!==domain)fail('E_SWITCH_LABEL: mixed scalar case domains',at);
        domain=kind;
        if(seen.has(label))fail('E_SWITCH_COVERAGE: duplicate or unreachable label',at);
        if(this.eat('when')){
          if(this.eat('true'))guard=true;
          else if(this.eat('false'))guard=false;
          else fail('E_SWITCH_GUARD: literal Boolean guard required',this.peek());
        }
        if(guard===null){
          seen.add(label);
          if(domain==='bool'&&seen.size===2)complete=true;
        }
      }
      this.expect('->');
      const block=this.eat('{');
      let body;
      if(block){
        const stmts=this.statementSequence(['}'],0);this.expect('}');
        if(!validBody(stmts))fail('E_SWITCH_RESULT: every admitted arm path must return a value',this.peek());
        body=this.lowerStatements(stmts,null);
      }else body=this.expression();
      const name=slot+':result:'+arms.length;
      body={kind:'local',name,localType:'int',init:body,body:{kind:'variable',name}};
      arms.push({label,guard,body});
      if(!this.eat(',')&&!block&&this.peek().value!=='end')
        fail('expected comma between switch value arms',this.peek());
    }
    this.expect('end');
    if(!complete||domain===null)fail('E_SWITCH_COVERAGE: non-exhaustive typed switch',this.peek());
    // A final unconditional default or the last missing Boolean literal
    // is the only admitted terminal. The local evaluates the subject once.
    let body=arms.at(-1).body;
    for(let i=arms.length-2;i>=0;i--){
      const a=arms[i],literal=domain==='bool'?{kind:'bool',value:a.label}:{kind:'int',value:a.label};
      const condition=a.guard===false?{kind:'bool',value:false}:
        {kind:'compare',op:'==',left:{kind:'variable',name:slot},right:literal};
      body={kind:'if',condition,yes:a.body,no:body};
    }
    return {kind:'local',name:slot,localType:domain,init:subject,body};
  }
  matchExpression(injectedSubject=null) {
    // A typed scalar match is a canonical source form, not a new
    // dynamically-dispatched container or unchecked JS pattern primitive.
    const typed=this.eat('<');
    if(typed){this.expect('int');this.expect('>');}
    const next=this.tokens[this.i+1];
    const first=typed&&injectedSubject===null&&this.peek().value==='first'&&
      (next?.kind==='localString'||(next?.kind==='id'&&next.value!=='over'))&&this.eat('first');
    const subject=injectedSubject??this.expression();
    const hasOver=this.eat('over');
    if(injectedSubject!==null&&!hasOver)fail('pipeline match requires over and takes its subject from the left-hand value',this.peek());
    if(typed&&!hasOver)fail('typed scalar match requires over',this.peek());
    const braced=this.eat('{');
    const arms=[],seen=new Set();
    const intervalSlot='@pattern-range:'+this.i;
    let family=null,wildcard=false,namedPatternSeen=false,namedProfileOverlap=false;
    const ended=()=>braced?this.peek().value==='}':this.peek().value==='end';
    while(!ended()&&this.peek().kind!=='eof') {
      let tag=null, bind=null, value=null, interval=null, resolvedTypeWildcard=false, guardFalse=false, payloadConstraint=null, constCapture=false, variantTags=null;
      const admitDescriptor=p=>{
        if(p.regexes){
          if(!hasOver||p.regexes.length!==1||p.values.length||p.types.length||p.variants)
            fail('E_REGEX_DESCRIPTOR: use a single or indexed Pattern',this.peek());
          family='int';tag='regex';value=p.regexes[0];return;
        }
        if(p.variants?.length){
          if(family==='int'||p.values.length||p.types.length)fail('cannot mix scalar and ADT patterns',this.peek());
          family='adt';variantTags=p.variants.map(v=>v.tag);tag=variantTags[0];
          return;
        }
        if(family==='adt')fail('cannot mix scalar and ADT patterns',this.peek());
        family='int';const r=this.scalarPatternArm(p);tag=r.tag;value=r.value;resolvedTypeWildcard=tag==='wildcard';
      };
      const canonicalDefault=this.eat('default');
      const legacyElse=!canonicalDefault&&this.eat('else');
      if(canonicalDefault||legacyElse) {
        if(family==='adt')fail('ADT match requires exhaustive named variants, not default',this.peek());
        family='int';tag='wildcard';
      } else if(hasOver&&(this.patternProjections.has(this.peek().value)||['in','is','regex!'].includes(this.peek().value))){
        admitDescriptor(this.patternDescriptor());
      } else {
        const prefixed=this.eat('on');
        const at=this.peek();
        const bare=hasOver&&(this.hasPatternName(at.value)||this.patternEnums.has(at.value)||['_','Some','None','Ok','Err'].includes(at.value));
        if(!prefixed&&!bare)fail("expected 'on' or a closed direct Pattern arm",at);
        if(!prefixed&&this.patternConstants.has(at.value)&&['Some','None','Ok','Err'].includes(at.value))
          fail('ambiguous stored Pattern and ADT constructor name',at);
        if(this.eat('default'))
          fail("match fallback must use 'default ->' without 'on'",at);
        if(this.patternEnums.has(at.value)){
          if(prefixed||!hasOver||family==='adt')fail('named scalar pattern requires a bare qualified arm',at);
          family='int';
          namedPatternSeen=true;
          const descriptor=this.namedPatternEnumRef();
          if(descriptor.interval){tag='range';interval=descriptor.interval;}
          else{const resolved=this.scalarPatternArm(descriptor);tag=resolved.tag;value=resolved.value;}
        } else if(this.hasPatternName(at.value)){
          admitDescriptor(prefixed?this.patternRef(false):this.directPatternRef());
        } else if(this.eat('_')){
          if(family==='adt')fail('ADT match forbids wildcard');
          family='int';tag='wildcard';
        } else if(['Some','None','Ok','Err'].includes(at.value)){
          if(family==='int')fail('cannot mix integer and ADT patterns',at);
          family='adt';tag=this.name();
          if(tag==='None') {
            if(this.peek().value==='('||this.peek().value==='.'||this.peek().value==='as')fail('None has no payload',this.peek());
          } else {
            // New syntax is explicit; unsupported dotted value comparisons
            // and constrained or mutable captures cannot become binders.
            const capture=()=>{
              constCapture=this.eat('@')||this.eat('const');
              bind=this.name();
              if(bind==='_'||GENERATOR_RESERVED.has(bind)||isProtectedPreludeIdentity(bind))
                fail('invalid explicit payload binding name',at);
            };
            if(this.eat('.')){
              this.expect('(');
              if(this.eat('_')){
                if(this.eat('->'))capture();
              }else if(this.eat('->')){
                capture();
              }else{
                payloadConstraint=this.scalarPayloadConstraint(at);
                if(this.eat('->'))capture();
              }
              this.expect(')');
            }else if(this.eat('as')){
              capture();
            }else if(this.eat('of')){
              if(this.eat('_'))payloadConstraint=null;
              else{
                payloadConstraint=this.scalarPayloadConstraint(at);
              }
              if(this.eat('as'))capture();
            }else if(['->',':','{'].includes(this.peek().value)){
              // Bare variant identity tests do not extract a payload.
              bind=null;
            }else{
              // Legacy profile retained during migration.
              this.expect('(');
              if(this.eat(')'))bind=null;
              else if(this.eat('_')){this.expect(')');bind=null;}
              else {bind=this.name();this.expect(')');}
            }
            if(['None','Some','Ok','Err','mut','const','let','val'].includes(bind))
              fail('unsupported ADT payload binding name',at);
          }
        } else {
          if(family==='adt')fail('cannot mix ADT and integer patterns',at);
          family='int';tag='integer';
          value=this.patternLiteral();
        }
      }
      // A type-test covering the scalar domain is not an unconditional
      // fallback when it carries a guard. Admit only literal boolean guards
      // on such type patterns in this profile; preserve the disabled body
      // in checked IR so type errors cannot be erased by constant folding.
      if(resolvedTypeWildcard&&this.eat('when')){
        if(this.eat('false'))guardFalse=true;
        else if(!this.eat('true'))fail('scalar type-pattern guard requires a literal bool in this profile',this.peek());
      }
      if(tag==='wildcard'&&(this.peek().value==='when'||this.peek().value==='as'))
        fail('match default/wildcard arm cannot have a guard or binding',this.peek());
      if(wildcard)fail('unreachable arm after wildcard',this.peek());
      // The new enum profile follows ordinary disjointness, even when a
      // legacy membership arm would otherwise discard overlapping values.
      if(!guardFalse&&((resolvedTypeWildcard&&seen.size>0)||
         (tag==='membership'&&value.some(item=>seen.has('int:'+item)))))
        namedProfileOverlap=true;
      if(tag==='wildcard'&&!guardFalse)wildcard=true;
      if(guardFalse) {
        // No coverage contribution from the disabled type-test arm.
      } else if(tag==='membership') {
        // Preserve ordered semantics with one shared body. Prior literal
        // coverage may eliminate alternatives, never the whole arm.
        value=value.filter(item=>!seen.has('int:'+item));
        if(!value.length)fail('unreachable membership arm');
        for(const item of value)seen.add('int:'+item);
      } else if(family==='adt'){
        // ADT coverage belongs to the resolved subject family. A foreign
        // alternative in a mixed collection must not shadow another arm.
        // Keep all original groups until checked specialization.
      } else if(tag!=='range'&&tag!=='regex') {
        const key=tag==='integer'?'int:'+value:payloadConstraint!==null?
          'payload:'+tag+':'+(typeof payloadConstraint==='string'?'literal:'+payloadConstraint:'name:'+payloadConstraint.name):tag;
        if(seen.has(key))fail('duplicate match pattern '+key);
        seen.add(key);
      }
      if(typed&&this.eat(':'))this.expect('int');
      const arrow=this.eat('->');
      if(!arrow&&(canonicalDefault||this.peek().value!=='{'))
        fail("match expression arms require '->'",this.peek());
      const block=this.eat('{');
      // Closed scalar arm region: explicitly typed fixed int prefixes, then a
      // single final return. Lower to existing checked local expression
      // nodes; a return here never targets the enclosing callable.
      // Preserve legacy single-expression and ADT arm forms.
      const prefix=[];
      if(block&&family==='int'){
        let localCount=0,deferCount=0,writeCount=0;
        for(;;){
          if(this.eat('val')||this.eat('const')||
             (this.peek().value==='int'&&this.tokens[this.i+1]?.kind==='id'&&this.tokens[this.i+2]?.value==='=')){
            let name;
            if(this.eat('int'))name=this.name();
            else {name=this.name();this.expect(':');this.expect('int');}
            if(GENERATOR_RESERVED.has(name)||isProtectedPreludeIdentity(name))
              fail('E_MATCH_LOCAL: reserved arm-local name',this.peek());
            this.expect('=');
            const init=this.expression();
            this.expect(';');
            prefix.push({kind:'local',name,init,localType:'int'});
            if(++localCount>32)fail('E_MATCH_LOCAL: arm-local binding limit',this.peek());
            continue;
          }
          const deferred=this.eat('defer');
          const stdout=['stdio . out . write (','process . stdout . write (','stdio . stdout . write ('].includes(this.tokens.slice(this.i,this.i+6).map(t=>t.value).join(' '));
          if(!deferred&&!stdout)break;
          if(!stdout)fail('E_STDOUT_PROFILE: match defer requires literal stdout write',this.peek());
          this.i+=6;
          const message=this.peek();
          if(message.kind!=='localString')fail('E_STDOUT_LITERAL: bounded string literal required',message);
          this.i++;this.expect(')');this.expect(';');
          if(deferred&&++deferCount>8)fail('E_MATCH_DEFER_LIMIT: at most eight match defers',this.peek());
          if(!deferred&&++writeCount>32)fail('E_MATCH_STDOUT_LIMIT: at most 32 match writes',this.peek());
          // The existing checked stdout IR is expression-scoped. Nesting a
          // registration around only the remaining tail preserves dynamic
          // registration and LIFO order without a new effect authority.
          prefix.push({kind:deferred?'rootStdoutDefer':'stdoutSeq',message:message.literal});
        }
        if(prefix.length)this.expect('return');
        else this.eat('return');
      }else if(block&&this.peek().value==='return'){
        this.i++;
      }
      let body=this.expression();
      if(block){this.expect(';');this.expect('}');}
      for(let i=prefix.length-1;i>=0;i--){
        body={...prefix[i],body};
      }
      const separated=this.eat(',')||(hasOver&&this.eat(';'));
      if(!block&&!separated&&!ended()&&!['on','in','is','default','else'].includes(this.peek().value))
        fail('expected match arm boundary',this.peek());
      const variantGroup=arms.length;
      for(const selectedTag of variantTags??[tag])arms.push({tag:selectedTag,bind,value,body,interval,resolvedTypeWildcard,...(variantTags?{variantGroup}:{}),...(payloadConstraint!==null?{payloadConstraint}:{}),...(constCapture?{constCapture:true}:{}),...(guardFalse?{guardFalse:true}:{})});
      if(arms.length>256)fail('match arm limit');
    }
    this.expect(braced?'}':'end');
    if(arms.some(a=>a.tag==='regex')){
      if(!typed||arms.some((a,i)=>a.tag!=='regex'&&
         !(i===arms.length-1&&a.tag==='wildcard'&&!a.resolvedTypeWildcard)))
        fail('E_REGEX_MATCH: require match<int> with regex arms and optional final fallback');
      return {kind:'match',subjectType:'string',first:!!first,subject,arms:arms.map(({value,body})=>({value,body}))};
    }
    if(first)fail('ordered mode requires regex arms in this profile');
    if(family==='adt') {
      const tags=new Set(arms.map(arm=>arm.tag));
      const option=tags.has('Some')||tags.has('None');
      const result=tags.has('Ok')||tags.has('Err');
      // A mixed-family collection is a compile-time disjunction, not a
      // runtime union of unrelated tag layouts. Defer subject specialization
      // until the resolver knows the canonical checked scalar ADT type.
      const mixed=option&&result;
      const required=option?['Some','None']:['Ok','Err'];
      // Preserve diagnostic precedence for single-family matches before coverage.
      if(!mixed){
        const complete=new Set();
        for(const arm of arms){
          if(complete.has(arm.tag))fail('duplicate match pattern '+arm.tag+' (duplicate or unreachable ADT variant '+arm.tag+')');
          if(arm.payloadConstraint===undefined)complete.add(arm.tag);
        }
      }
      if(!mixed&&required.some(tag=>!arms.some(a=>a.tag===tag&&a.payloadConstraint===undefined)))
        fail('non-exhaustive ADT match; expected unconditional '+required.join('/'));
      return {kind:'adtMatch',adt:mixed?'mixedVariantPatterns':option?'option<int>':'result<int,int>',
        typed,subject,arms:arms.map(arm=>({tag:arm.tag,bind:arm.bind,body:arm.body,
          ...(arm.variantGroup!==undefined?{variantGroup:arm.variantGroup}:{}),
          ...(arm.payloadConstraint!==undefined?{payloadConstraint:arm.payloadConstraint}:{}),
          ...(arm.constCapture?{constCapture:true}:{})}))};
    }
    if(namedPatternSeen&&namedProfileOverlap)fail('overlapping ordinary named pattern enum match');
    if(arms.some(a=>a.tag==='range'))return this.lowerNamedRangeMatch(subject,arms,intervalSlot,typed);
    const literals=arms.flatMap(arm=>arm.value===null?[]:Array.isArray(arm.value)?arm.value:[arm.value]);
    const boolDomain=literals.some(v=>typeof v==='boolean');
    if(boolDomain&&literals.some(v=>typeof v!=='boolean'))fail('mixed scalar match domains');
    if(boolDomain&&new Set(literals).size===2&&wildcard)fail('unreachable wildcard after complete bool coverage');
    if(!wildcard&&!(boolDomain&&new Set(literals).size===2)){
      if(boolDomain||!this.literalDenotations.size)fail('scalar match requires exhaustive coverage');
      this.literalExhaustiveMatchSeen=true;
    }
    return {kind:'match',...(boolDomain?{subjectType:'bool'}:{}),subject,arms:arms.map(arm=>({value:arm.value,body:arm.body,...(arm.guardFalse?{guardFalse:true}:{})}))};
  }
}
function resolveProgram(parsed, indexLocals) {
  const {modules,functions,generators=[],classes=[],exportDeclarations=[]}=parsed;
  const resolvedExports=new Map();
  for(const entry of exportDeclarations) {

    const targetClasses=classes.filter(c=>c.name===entry.name);
    const targetFns=functions.filter(f=>f.module===null&&f.name===entry.name);
    if(!targetClasses.length&&!targetFns.length)fail('unknown export '+entry.name);
    if(targetClasses.length&&targetFns.length)fail('ambiguous export '+entry.name);
    const kind=targetClasses.length?'class':'fnc';
    if(entry.kind!==null&&entry.kind!==kind)fail('export kind mismatch '+entry.name);
    const targets=targetClasses.length?targetClasses:targetFns;
    if(targets.some(t=>t.genericParameter!==undefined))
      fail('generic identity template cannot be exported',null,'E_GENERIC_UNSUPPORTED');
    if(targets.some(t=>t.writtenPrivate))fail('explicit private declaration cannot be exported: '+entry.name);
    if(entry.visibility==='package'&&targets.some(t=>t.pub))
      fail('package export conflicts with public declaration '+entry.name);
    if(kind==='fnc'&&targets.some(t=>t.kind==='routine')&&entry.visibility==='public')
      fail('routine is not a public exported fnc '+entry.name);
    const prior=resolvedExports.get(entry.name);
    if(prior&&prior.visibility!==entry.visibility)fail('conflicting export visibility '+entry.name);
    if(!prior)resolvedExports.set(entry.name,{name:entry.name,kind,visibility:entry.visibility,targets});
  }
  for(const entry of resolvedExports.values())if(entry.visibility==='public')entry.targets.forEach(t=>{t.pub=true;});
  // Written visibility is compiler-only provenance; the checked IR schema
  // must not acquire a new field or a serialized authority marker.
  for(const target of [...functions,...classes])delete target.writtenPrivate;
  const slots=new Map(),exports=new Set(),symbolKinds=new Map(),classByName=new Map();
  const classTables=classes.map((cls,classIndex)=>{
    if(classByName.has(cls.name))fail('duplicate class '+cls.name);
    classByName.set(cls.name,classIndex);
    const methodSlots=new Map(),methodFamilies=new Set();
    cls.methods.forEach((method,methodIndex)=>{
      const key=method.name+'/'+method.params.length;
      if(methodSlots.has(key))fail('duplicate method name/arity '+cls.name+'.'+key);
      methodSlots.set(key,methodIndex);methodFamilies.add(method.name);
    });
    return {methodSlots,methodFamilies};
  });
  for(const fn of functions.filter(f=>f.genericParameter!==undefined)){
    if(functions.filter(f=>f.module===null&&f.name===fn.name).length!==1||
       generators.some(g=>g.module===null&&g.name===fn.name)||
       modules.includes(fn.name)||classes.some(c=>c.name===fn.name))
      fail('generic template name conflicts with a declaration',null,'E_GENERIC_BINDER');
  }
  functions.forEach((fn,i)=>{
    const qualified=(fn.module===null?'@file/':'@module/'+fn.module+'/')+fn.name;
    const slot=qualified+'/'+fn.params.length;
    if(slots.has(slot)) fail('duplicate caller-visible arity '+slot,null,'E_DUPLICATE');
    if(symbolKinds.has(qualified) && symbolKinds.get(qualified)!==fn.kind)
      fail('fnc and direct-call-only routine cannot share an exported name '+qualified);
    symbolKinds.set(qualified,fn.kind);
    slots.set(slot,i);
    if(fn.pub && fn.module===null) exports.add(fn.name);
  });
  generators.forEach((gen,i)=>{
    const qualified=(gen.module===null?'@file/':'@module/'+gen.module+'/')+gen.name;
    const slot=qualified+'/'+gen.params.length;
    if(slots.has(slot))fail('duplicate caller-visible arity '+slot);
    // Callable identity is name + value arity. A generator and ordinary
    // function may therefore share a family when their arities differ.
    // Preserve an existing function-family marker so wrong-arity diagnostics
    // remain available to ordinary source calls.
    if(!symbolKinds.has(qualified))symbolKinds.set(qualified,'generator');
    // Generator targets are not source-callable in this bounded slice, so use
    // a distinct non-function slot marker rather than a function target index.
    slots.set(slot,'generator:'+i);
    if(gen.pub&&gen.module===null)exports.add(gen.name);
  });
  modules.forEach(m=>{
    if(exports.has(m)) fail('module/function export conflict '+m);
    exports.add(m);
  });
  classes.forEach(cls=>{
    if(exports.has(cls.name))fail('class export conflicts with module/function '+cls.name);
    if(cls.pub)exports.add(cls.name);
  });
  let nodeCount=0,nextCaptureSlot=0;
  function resolvedType(expr,owner) {
    switch(expr.kind){
      case 'ordinaryLoop':case 'closedNamedStage':case 'closedRecur':case 'int':case 'neg':case 'binary':case 'capture':case 'match':return 'int';
      case 'float':case 'floatNeg':case 'floatBin':case 'floatCapture':return 'float';
      case 'trap':return expr.operandType==='bool'||expr.operandType==='trapBoolResult'?'trapBoolResult':(expr.operandType==='trapOptionResult'||expr.operandType==='option<int>'&&expr.mode!=='normalize')?'trapOptionResult':'trapResult';
      case 'errorCapture':return 'error';
      case 'optionCapture':return 'option<int>';
      case 'optionBoolCapture':return 'option<bool>';
      case 'trapBoolCapture':return 'trapBoolResult';
      case 'trapBoolMethod':return 'bool';
      case 'resultCapture':return 'result<int,int>';
      case 'trapCapture':return 'trapResult';
      case 'trapOptionCapture':return 'trapOptionResult';
      case 'trapMethod':return expr.name==='unwrap'?'int':'bool';
      case 'trapOptionMethod':return expr.name==='unwrap'?'option<int>':'bool';
      case 'caughtTypeTest':case 'bool':case 'not':case 'compare':case 'boolCompare':case 'stringCompare':case 'numericCompare':case 'symbolCompare':return 'bool';
      case 'symbol':return 'symbol';
      case 'string':case 'stringCapture':case 'pipeString':return 'string';
      case 'boolCapture':return 'bool';
      case 'receiverRepeat':return resolvedType(expr.body,owner);
      case 'selfField':return 'int';
      case 'param':return owner.paramTypes?.[expr.index]??'int';
      case 'newClass':return 'class:'+expr.classIndex;
      case 'methodCall':case 'namedMethodCall':
        return classes[expr.classIndex].methods[expr.methodIndex].returnType;
      case 'selfCall':case 'namedSelfCall':
        return classes[owner.classIndex].methods[expr.methodIndex].returnType;
      case 'call':case 'namedCall':return functions[expr.target].returnType??'int';
      case 'intrinsic': {
        const results={
          'Option.some':'option<int>','Option.none':'option<int>',
          'Option.boolSome':'option<bool>','Option.boolNone':'option<bool>','Option.boolUnwrap':'bool',
          'Option.is_some':'bool','Option.unwrap_or':'int','Option.unwrap':'int','Result.unwrap':'int','Option.expect':'int','Result.expect':'int',
          'Result.ok':'result<int,int>','Result.err':'result<int,int>',
          'Result.stringOk':'result<int,string>','Result.stringErr':'result<int,string>','Result.stringUnwrap':'int',
          'Result.is_ok':'bool','Result.unwrap_or':'int','Result.unwrap_err_or':'int'
        };
        return results[expr.name];
      }
      case 'if':return resolvedType(expr.yes,owner);
      case 'seqVoidCall':return resolvedType(expr.value,owner);
      case 'rootStdoutDefer':case 'stdoutSeq':case 'taskDefer':case 'taskSet':case 'taskDeferInt':return resolvedType(expr.body,owner);
      case 'taskScope':return 'int';
      case 'ownedBoolLocal':case 'ownedIntLocal':case 'taskMutableLocal':case 'local':case 'floatLocal':case 'boolLocal':case 'stringLocal':case 'trapLocal':case 'trapOptionLocal':case 'trapBoolLocal':case 'optionBoolLocal':case 'optionLocal':case 'resultLocal':return resolvedType(expr.body,owner);
      case 'adtMatch':return resolvedType(expr.arms[0].body,owner);
      default:fail('cannot infer resolved expression type '+expr.kind);
    }
  }
  function bindArguments(formals,sourceArgs,label,owner,depth,bindings,defaults){
    const byName=new Map(formals.map((name,index)=>[name,index]));
    const paramOrder=[],seen=new Set(),actuals=[];let nextPositional=0,hasNamed=false;
    // Preserve the pun until typed lexical resolution. Scalar-replaced Pair
    // values have a checked key and an immutable payload slot, not a Pair ABI.
    for(const arg of sourceArgs){
      let labelName=arg.name,payload=null;
      if(arg.pun){
        const name=arg.expr.name;
        const local=bindings.findLast(b=>b.name===name);
        const index=owner.params.indexOf(name);
        // The historical all-int signature omits paramTypes. Use the same
        // parameter interpretation as resolvedType, after proving the slot exists.
        const type=local?local.type:index>=0?(owner.paramTypes?.[index]??'int'):undefined;
        const nonPair=['int','bool','float','string','symbol','error','option<int>',
          'option<bool>','result<int,int>','result<int,string>',
          'trapResult','trapOptionResult','trapBoolResult'];
        if(local===undefined&&index<0)fail('unresolved identifier '+name);
        if(type==='pairScalar'){
          if(!local||local.payloadType!=='int'||typeof local.key!=='string'||!isIdentifier(local.key))
            fail('E_PAIR_PUN_KEY: unproved Pair key or payload type');
          labelName=local.key;
          payload={kind:'capture',slot:local.slot};
        }else if(!nonPair.includes(type))
          fail('E_NAMED_PUN_TYPE_UNSUPPORTED: lexical type is not proved non-Pair');
      }
      let formal;
      if(labelName===null)formal=nextPositional++;
      else{
        hasNamed=true;formal=byName.get(labelName);
        if(formal===undefined)fail('unknown named argument '+labelName+' for '+label,arg.loc,'E_NAMED_UNKNOWN');
      }
      if(formal>=formals.length)fail('call arity mismatch for '+label);
      if(seen.has(formal))fail('duplicate argument binding for '+formals[formal],arg.loc,'E_NAMED_DUPLICATE');
      seen.add(formal);paramOrder.push(formal);actuals.push({arg,payload});
    }
    // Pair keys and positional slots have now been resolved. Only append
    // missing literals, preserving the evaluation order of all supplied values.
    if(defaults)for(const [name,expr] of defaults){
      const formal=byName.get(name);
      if(seen.has(formal))continue;
      seen.add(formal);paramOrder.push(formal);hasNamed=true;
      actuals.push({arg:{expr},payload:null});
    }
    if(seen.size!==formals.length)fail('missing argument for '+label,sourceArgs.at(-1)?.loc,'E_NAMED_MISSING');
    return {
      args:actuals.map(({arg,payload})=>payload??resolve(arg.expr,owner,depth+1,bindings)),
      paramOrder,hasNamed
    };
  }
  const taskWriteCache=new WeakMap();
  function taskWrites(n,name){
    if(!n||typeof n!=='object')return false;
    let byName=taskWriteCache.get(n);if(!byName){byName=new Map();taskWriteCache.set(n,byName);}
    if(byName.has(name))return byName.get(name);
    const result=(['taskSet','taskDeferInt'].includes(n.kind)&&n.name===name)||Object.values(n).some(v=>taskWrites(v,name));
    byName.set(name,result);return result;
  }
  // Source-only obligations, deliberately absent from portable IR.
  const valueRoots=[],writes=new WeakSet();
  function resolve(expr,owner,depth=0,bindings=[]) {
    const node=resolveNode(expr,owner,depth,bindings);
    if(expr.valueRegion)valueRoots.push(node);
    if(expr.scalarSet||expr.transferSet||expr.rebind||expr.taskRebind||expr.literalRebind||
       expr.kind==='inlineScalarTask')
      writes.add(node);
    return node;
  }
  function resolveNode(expr,owner,depth,bindings) {
    if(++nodeCount>MAX_TOKENS || depth>MAX_DEPTH) fail('IR node/depth budget exceeded');
    if(['planArity','functionRef','methodRef','transform','invokePlan'].includes(expr.kind))
      fail('E_STATIC_CALLABLE: callable must be consumed in a supported local chain');
    if(owner.ownerKind==='method'&&expr.virtualPath){
      const target=expr.qualifier===null?expr.name:expr.name==='call'?expr.qualifier:null;
      if(target&&classTables[owner.classIndex].methodFamilies.has(target)){
        if(owner.params.includes(target)||bindings.some(b=>b.name===target))
          fail('shadowed method target');
        expr={kind:'selfCall',name:target,args:expr.args};
      }
    }
    if(expr.virtualPath&&expr.name==='arity'&&expr.qualifier!==null){
      const name=expr.qualifier;
      const family=functions.filter(f=>f.module===owner.module&&f.name===name);
      if(expr.args.length||family.length!==1||family[0].kind!=='fnc'||family[0].genericParameter!==undefined||
         owner.params.includes(name)||bindings.some(b=>b.name===name)||modules.includes(name))
        fail('E_VIRTUAL_ARITY: requires a unique unshadowed function and no operands');
      return {kind:'int',value:String(family[0].params.length)};
    }
    if(expr.virtualPath){
      if(expr.qualifier!==null&&expr.name!=='call')
        fail('E_VIRTUAL_PATH: unsupported or unresolved callable transformation');
      // Use the checked static fnc dispatch gate, including shadow checks.
      expr={kind:'call',qualifier:expr.qualifier??expr.name,name:'call',args:expr.args,bareIntrinsic:true};
    }
    switch(expr.kind) {
      case 'conditionalReturn':{
        // Restrict to regular checked root callables. Do not infer ownership,
        // effects, or early return across a task/method boundary.
        if(owner.kind!=='fnc'||owner.ownerKind==='method'||owner.inlineTask||
            owner.module!==null||owner.returnType==='infer')
          fail('conditional return requires ordinary root callable');
        const subject=resolve(expr.subject,owner,depth+1,bindings);
        const type=resolvedType(subject,owner);
        const fallback=resolve(expr.fallback,owner,depth+1,bindings);
        const resultType=owner.returnType??'int';
        const slot=()=>{
          if(nextCaptureSlot>=MAX_TOKENS)fail('conditional return slot budget');
          return nextCaptureSlot++;
        };
        if(expr.selectors===null&&['option<int>','option<bool>','result<int,int>','result<int,string>'].includes(type)){
          const payloadType=type==='option<bool>'?'bool':'int';
          if(resultType!==payloadType)fail('conditional return payload type mismatch');
          const approved=slot();
          const option=type.startsWith('option<');
          // Exhaustive typed ADT match: evaluate the tag before reading
          // its payload. Err's scalar slot is mandatory in the existing IR.
          return {kind:'adtMatch',adt:type,subject,arms:[
            {tag:option?'Some':'Ok',slot:approved,body:{kind:payloadType==='bool'?'boolCapture':'capture',slot:approved}},
            {tag:option?'None':'Err',slot:option?null:slot(),body:fallback}
          ]};
        }
        if(!['int','bool'].includes(type)||resultType!==type)
          fail('conditional return requires matching scalar or admitted ADT payload type');
        const id=slot(), capture=()=>({kind:type==='bool'?'boolCapture':'capture',slot:id});
        const compare=(op,v)=>({kind:type==='bool'?'boolCompare':'compare',op,left:capture(),
          right:type==='bool'?{kind:'bool',value:v}:{kind:'int',value:v}});
        let condition;
        if(expr.selectors===null)condition=type==='bool'?capture():compare('!=','0');
        else{
          if(!expr.selectors.length||expr.selectors.some(v=>typeof v!==(type==='bool'?'boolean':'string')))
            fail('conditional return selector type mismatch');
          // Balanced lazy OR using checked if IR, not JavaScript truthiness.
          // Account for generated condition nodes against the same budget.
          if((nodeCount+=expr.selectors.length*6)>MAX_TOKENS)fail('conditional return node budget');
          const combine=(lo,hi)=>{
            if(hi-lo===1)return compare('==',expr.selectors[lo]);
            const mid=lo+Math.floor((hi-lo)/2);
            return {kind:'if',condition:combine(lo,mid),yes:{kind:'bool',value:true},no:combine(mid,hi)};
          };
          condition=combine(0,expr.selectors.length);
        }
        return {kind:type==='bool'?'boolLocal':'local',slot:id,init:subject,
          body:{kind:'if',condition,yes:capture(),no:fallback}};
      }
      case 'closedNamedStage':{
        if(owner.kind!=='fnc'||owner.module!==null||owner.ownerKind==='method'||owner.inlineTask||
           modules.length||classes.length||generators.length||functions.some(f=>f.kind==='routine'))
          fail('named stage requires flat ordinary functions',null,'E_NAMED_STAGE_PROFILE');
        const input=resolve(expr.input,owner,depth+1,bindings);
        if(resolvedType(input,owner)!=='int')fail('named stage input must be int');
        const body=validateNamedStageBody(expr.body,()=>{if(++nodeCount>MAX_TOKENS)fail('IR node budget exceeded');});
        return {kind:'closedNamedStage',input,body};
      }
      case 'ordinaryLoop':{
        if(owner.kind!=='fnc'||owner.module!==null||owner.ownerKind==='method'||owner.inlineTask||(owner.returnType??'int')!=='int')
          fail('E_ORDINARY_LOOP_PROFILE: root int fnc required');
        const written=new Set();
        const find=(steps,outer=new Set())=>{const local=new Set(outer);for(const st of steps){if(st.kind==='set'&&!local.has(st.name))written.add(st.name);else if(st.kind==='bind'||st.kind==='mutableBind')local.add(st.name);else if(st.kind==='branch'){find(st.yes,local);find(st.no,local);}else if(st.kind==='loop')find(st.steps,local);}};
        find(expr.steps);
        if(written.size>64)fail('loop state budget');
        const scope=[...bindings],states=[],writable=new Set();
        const slot=()=>{if(nextCaptureSlot>=MAX_TOKENS)fail('loop slot budget');return nextCaptureSlot++;};
        for(const name of written){
          const old=bindings.findLast(b=>b.name===name);
          if(!old||old.type!=='int'||!old.lexicalLet||old.taskMutable)fail('E_ORDINARY_LOOP_PROFILE: mutable int let required');
          const id=slot();states.push({slot:id,init:{kind:'capture',slot:old.slot}});
          scope.push({name,type:'int',slot:id,lexicalLet:true});writable.add(id);
        }
        const operand=(e,sc,d)=>resolve(e,owner,depth+d+1,sc);
        const steps=(items,outer,d)=>{
          if(d>16)fail('loop branch depth');
          const sc=[...outer];
          return items.map(st=>{
            if(++nodeCount>MAX_TOKENS)fail('loop node budget');
            if(st.kind==='branch')return {kind:'branch',condition:operand(st.condition,sc,d),yes:steps(st.yes,sc,d+1),no:steps(st.no,sc,d+1)};
            if(st.kind==='loop')return {kind:'loop',condition:operand(st.condition,sc,d),steps:steps(st.steps,sc,d+1)};
            if(st.kind==='loopStdoutDefer'){
              if(owner.params.some(n=>n==='stdio'||n==='process')||sc.some(b=>b.name==='stdio'||b.name==='process')||
                 functions.some(f=>f.name==='stdio'||f.name==='process')||modules.length||classes.length||generators.length)
                fail('E_STDOUT_PROFILE: unshadowed literal loop cleanup required');
              return {kind:st.kind,message:st.message};
            }
            if(st.kind==='break'||st.kind==='continue')return {kind:st.kind};
            if(st.kind==='return')return {kind:'return',value:operand(st.value,sc,d)};
            if(st.kind==='set'){
              const target=sc.findLast(b=>b.name===st.name);
              if(!target||!(writable.has(target.slot)||target.loopMutable===true))fail('E_ORDINARY_LOOP_PROFILE: assignment outside loop state');
              return {kind:'set',slot:target.slot,value:operand(st.value,sc,d)};
            }
            if(!['bind','mutableBind'].includes(st.kind)||owner.params.includes(st.name)||sc.some(b=>b.name===st.name))fail('E_ORDINARY_LOOP_PROFILE: duplicate local');
            const init=operand(st.init,sc,d),id=slot();sc.push({name:st.name,type:'int',slot:id,loopMutable:st.kind==='mutableBind'});
            return {kind:st.kind,slot:id,init};
          });
        };
        return {kind:'ordinaryLoop',states,condition:operand(expr.condition,scope,0),steps:steps(expr.steps,scope,0),body:operand(expr.body,scope,0)};
      }
      case 'closedRecur':{
        if(owner.ownerKind==='method')fail('state loop in method requires ownership lowering');
        // Resolve closed operands only. No external binding, callable or
        // effect can be erased into this bounded scalar profile.
        const scope=[];
        const closed=(e,d=0)=>{
          if(d>MAX_DEPTH)fail('state loop expression depth');
          switch(e.kind){
            case 'int':case 'bool':return;
            case 'variable':if(scope.some(s=>s.name===e.name))return;break;
            case 'neg':case 'not':closed(e.inner,d+1);return;
            case 'binary':case 'compare':closed(e.left,d+1);closed(e.right,d+1);return;
            case 'if':closed(e.condition,d+1);closed(e.yes,d+1);closed(e.no,d+1);return;
          }
          fail('state loop operand outside closed scalar profile');
        };
        const operand=e=>{closed(e);return resolve(e,owner,depth+1,scope);};
        const states=expr.states.map(s=>{
          const init=operand(s.init);
          const slot=nextCaptureSlot++;
          if(slot>=MAX_TOKENS)fail('state loop slot budget');
          scope.push({name:s.name,slot,type:'int'});
          return {slot,init};
        });
        const exits=expr.guards?{guards:expr.guards.map(g=>({condition:operand(g.condition),result:operand(g.result)}))}:
          {condition:operand(expr.condition),result:operand(expr.result)};
        return {kind:'closedRecur',states,...exits,updates:expr.updates.map(operand)};
      }
      case 'tryCatch':{
        if(owner.ownerKind==='method'||owner.returnType==='void'||owner.returnType==='infer'||owner.params.includes(expr.name)||bindings.some(b=>b.name===expr.name))fail('E_CATCH_BINDING: explicit return type and nonshadowing binding required');
        if(nextCaptureSlot>=MAX_TOKENS)fail('catch slot budget exceeded');
        const slot=nextCaptureSlot++;
        return {kind:'tryCatch',slot,body:resolve(expr.body,owner,depth+1,bindings),handler:resolve(expr.handler,owner,depth+1,[...bindings,{name:expr.name,slot,type:'caughtError'}])};
      }
      case 'rethrow':{
        const binding=bindings.findLast(b=>b.name===expr.name);
        if(binding?.type==='caughtError')return {kind:'rethrow',slot:binding.slot};
        if(binding?.type==='error')return {kind:'throwError',value:{kind:'errorCapture',slot:binding.slot}};
        const index=owner.params.indexOf(expr.name);
        if(!binding&&index>=0&&owner.paramTypes?.[index]==='error'&&owner.ownerKind!=='method')
          return {kind:'throwError',value:{kind:'param',index}};
        fail('E_EFFECT_PROFILE: rethrow requires a scoped caught or typed Error');
      }
      case 'guestEffect':
        if(owner.ownerKind==='method'||owner.returnType==='void'||owner.returnType==='infer'||owner.params.includes('Error')||bindings.some(b=>b.name==='Error')||classByName.has('Error')||modules.includes('Error')||[...functions,...generators].some(f=>f.name==='Error'))
          fail('E_EFFECT_PROFILE: explicit result type and unshadowed core Error required');
        return expr;
      case 'pipeString':{
        const holes=expr.holes.map(h=>{
          const value=resolve(h,owner,depth+1,bindings),type=resolvedType(value,owner);
          const checkedArithmetic=value.kind==='binary'&&['+','-'].includes(value.op)&&
            ['param','capture'].includes(value.left.kind)&&resolvedType(value.left,owner)==='int'&&
            value.right.kind==='int';
          if(!['int','bool'].includes(type)||(!['param','capture','boolCapture'].includes(value.kind)&&!checkedArithmetic))
            fail('E_PIPE_TEMPLATE_PROFILE: bound int/bool scalar or checked i64 arithmetic required');
          return {type,value};
        });
        const size=expr.segments.reduce((n,v)=>n+new TextEncoder().encode(v).length,0)+holes.reduce((n,h)=>n+(h.type==='int'?20:5),0);
        if(size>256)fail('E_PIPE_TEMPLATE_PROFILE: worst-case UTF-8 budget');
        return {kind:'pipeString',segments:expr.segments,holes};
      }
      case 'int':case 'float':case 'bool':case 'string':case 'symbol':return expr;
      case 'caughtTypeTest':{
        const binding=bindings.findLast(b=>b.name===expr.name);
        const type=expr.errorType;
        if(binding?.type!=='caughtError'||owner.params.includes(type)||bindings.some(b=>b.name===type)||
           classByName.has(type)||modules.includes(type)||[...functions,...generators].some(f=>f.name===type))
          fail('E_CAUGHT_TYPE: scoped catch and unshadowed core arithmetic error required');
        return {kind:'caughtTypeTest',slot:binding.slot,errorType:type};
      }
      case 'intTypeTest': {
        const inner=resolve(expr.inner,owner,depth+1,bindings);
        if(resolvedType(inner,owner)!=='int')fail('int type test requires statically proven int in program-v2');
        // All admitted integers are signed i64. Comparison with MIN retains
        // receiver evaluation (including errors) exactly once, no fake constant.
        return {kind:'compare',op:'>=',left:inner,right:{kind:'int',value:MIN.toString()}};
      }
      case 'immediateAwait': {
        const inner=resolve(expr.inner,owner,depth+1,bindings);
        // No Future/actor readiness lowering exists in this frontend. Admit
        // only statically typed i64 values, and erase the identity operator.
        if(resolvedType(inner,owner)!=='int')fail('await requires immediate int in program-v2; asynchronous await unsupported');
        return inner;
      }
      case 'inlineScalarTask': {
        // No arbitrary calls, suspension, ownership or external effects in
        // this scalar profile. Check the source AST before erasing the wrapper.
        const admit=(e,d=0)=>{
          if(d>MAX_DEPTH)fail('E_TASK_UNSUPPORTED: task expression depth');
          switch(e.kind){
            case 'int':case 'bool':case 'variable':return;
            case 'inlineScalarTask':case 'neg':case 'not':admit(e.inner,d+1);return;
            case 'binary':case 'compare':admit(e.left,d+1);admit(e.right,d+1);return;
            case 'if':admit(e.condition,d+1);admit(e.yes,d+1);admit(e.no,d+1);return;
            case 'local':admit(e.init,d+1);admit(e.body,d+1);return;
            default:fail('E_TASK_UNSUPPORTED: inline scalar task cannot admit '+e.kind);
          }
        };
        admit(expr.inner);
        const inner=resolve(expr.inner,owner,depth+1,bindings);
        if(resolvedType(inner,owner)!=='int')fail('E_TASK_RETURN_TYPE: expected int');
        return inner;
      }
      case 'immediateAwait': {
        const inner=resolve(expr.inner,owner,depth+1,bindings);
        // No Future/actor readiness lowering exists in this frontend. Admit
        // only statically typed i64 values, and erase the identity operator.
        if(resolvedType(inner,owner)!=='int')fail('await requires immediate int in program-v2; asynchronous await unsupported');
        return inner;
      }
      case 'localPair': {
        if(owner.ownerKind==='method'||owner.inlineTask||owner.kind!=='fnc'||
           owner.params.includes(expr.name)||bindings.some(b=>b.name===expr.name)||
           owner.params.includes('Pair')||bindings.some(b=>b.name==='Pair')||
           modules.includes('Pair')||classes.some(c=>c.name==='Pair')||
           functions.some(f=>f.name==='Pair')||generators.some(g=>g.name==='Pair'))
          fail('E_PAIR_PUN_PROFILE: immutable unshadowed root Pair binding required');
        const init=resolve(expr.init,owner,depth+1,bindings);
        if(resolvedType(init,owner)!=='int'||(expr.constPair&&init.kind!=='int'))
          fail('E_PAIR_PUN_PROFILE: only checked int payloads are admitted');
        if(nextCaptureSlot>=MAX_TOKENS)fail('Pair scalar slot budget exceeded');
        const slot=nextCaptureSlot++;
        return {kind:'local',slot,init,body:resolve(expr.body,owner,depth+1,
          [...bindings,{name:expr.name,type:'pairScalar',payloadType:'int',key:expr.key,slot,constPair:expr.constPair}])};
      }
      case 'localProduct': {
        if(owner.ownerKind==='method'||owner.inlineTask||owner.kind!=='fnc'||owner.params.includes(expr.name)||
           bindings.some(b=>b.name===expr.name)||['Tuple','Record'].includes(expr.name))
          fail('E_STORED_APPLY_PROFILE: Product requires unique immutable root binding');
        if(owner.params.includes(expr.factory)||bindings.some(b=>b.name===expr.factory)||
           modules.includes(expr.factory)||classes.some(c=>c.name===expr.factory)||
           functions.some(f=>f.name===expr.factory)||generators.some(g=>g.name===expr.factory))
          fail('E_STORED_APPLY_PROFILE: Product factory is shadowed');
        if(depth+expr.fields.length+1>MAX_DEPTH)fail('Product scalar replacement depth limit');
        const fields=[],inits=[],scope=[...bindings];
        for(const field of expr.fields){
          const init=resolve(field.expr,owner,depth+1,bindings);
          const type=resolvedType(init,owner);
          if(!['int','bool'].includes(type))fail('E_STORED_APPLY_PROFILE: only int/bool Product fields admitted');
          if(nextCaptureSlot>=MAX_TOKENS||++nodeCount>MAX_TOKENS)fail('Product scalar slot budget exceeded');
          const slot=nextCaptureSlot++,internal='@apply-product:'+slot;
          inits.push({kind:type==='bool'?'boolLocal':'local',slot,init});
          fields.push({name:field.name,expr:{kind:'variable',name:internal}});
          scope.push({name:internal,type,slot});
        }
        scope.push({name:expr.name,type:'applyProduct',factory:expr.factory,fields});
        let body=resolve(expr.body,owner,depth+expr.fields.length+1,scope);
        for(let i=inits.length-1;i>=0;i--)body={...inits[i],body};
        return body;
      }
      case 'receiverRepeat':
        if(owner.ownerKind!=='method')fail('receiver loop outside method');
        return {kind:'receiverRepeat',count:expr.count,call:resolve(expr.call,owner,depth+1,bindings),
          body:resolve(expr.body,owner,depth+1,bindings)};
      case 'local': {
        if(expr.localType==='receiverLiteral'&&owner.ownerKind==='method'){
          if(bindings.some(b=>b.name===expr.name))fail('duplicate receiver local');
          return resolve(expr.body,owner,depth+1,[...bindings,{name:expr.name,type:'receiverLiteral',init:expr.init}]);
        }
        const previous=bindings.findLast(b=>b.name===expr.name);
        const pairAlias=expr.init.kind==='variable'&&bindings.findLast(b=>b.name===expr.init.name);
        if(pairAlias?.type==='pairScalar'){
          if(!expr.immutablePairAlias||previous||owner.params.includes(expr.name)||
             expr.name==='Pair'||GENERATOR_RESERVED.has(expr.name)||CLASS_METHOD_RESERVED.has(expr.name)||
             isProtectedPreludeIdentity(expr.name)||
             owner.ownerKind==='method'||owner.inlineTask||owner.kind!=='fnc'||
             (expr.constPairAlias&&!pairAlias.constPair))
            fail('E_PAIR_PUN_PROFILE: Pair alias must be an immutable root binding with valid const provenance');
          return resolve(expr.body,owner,depth+1,[...bindings,{...pairAlias,name:expr.name}]);
        }
        if(owner.ownerKind==='method'||owner.params.includes(expr.name))
          fail('LOCAL_DUPLICATE_OR_SHADOW: '+expr.name);
        if(expr.scalarSet){
          if(owner.kind!=='fnc'||owner.inlineTask||!previous||previous.type!=='int'||
             !previous.lexicalLet||previous.taskMutable||taskWrites(expr,expr.name))
            fail('E_SCALAR_SET: requires an existing unshared writable int let');
        }else if(expr.transferSet){
          if(!previous||previous.type!=='int'||!previous.lexicalLet||previous.taskMutable||owner.inlineTask||
             taskWrites(expr,expr.name))
            fail('E_OWNERSHIP: transfer set requires an existing writable unshared int let');
        }else if(expr.taskRebind){
          if(expr.rebind||!previous||previous.type!=='int')fail('E_TASK_LOCAL_WRITE: requires previously declared int local');
        }else if(expr.literalRebind){
          if(!previous||previous.type!=='int'||!previous.literalMutable)
            fail('E_DENOTE_BOUNDARY_UNSUPPORTED: assignment requires writable literal local');
        }else if(expr.rebind){
          if(!previous||previous.type!==expr.localType||!previous.writable)
            fail(expr.localType==='bool'?'E_BOOL_REBIND: requires writable bool local':'E_STRING_REBIND: requires writable typed string local');
        }else if(previous){
          // Root integer let shadowing only; preserve existing task-write,
          // parameter, capability and fixed-binding restrictions.
          const canShadow=expr.lexicalLet===true&&previous.lexicalLet===true&&
            previous.type==='int'&&!previous.taskMutable&&!owner.inlineTask&&
            !taskWrites(expr,expr.name);
          if(!canShadow)fail('LOCAL_DUPLICATE_OR_SHADOW: '+expr.name);
        }
        if(nextCaptureSlot>=MAX_TOKENS)fail('local slot budget exceeded');
        const slot=nextCaptureSlot++;
        const optionBoolInit=expr.localType==='option<bool>'&&expr.init.kind==='call'&&expr.init.qualifier==='Option'&&['some','none'].includes(expr.init.name);
        const init=optionBoolInit?{kind:'intrinsic',name:expr.init.name==='some'?'Option.boolSome':'Option.boolNone',args:expr.init.args.map(a=>{if(a.name!==null)fail('named Option constructor argument');return resolve(a.expr,owner,depth+1,bindings);})}:resolve(expr.init,owner,depth+1,bindings);
        const type=['discardScalar','inferredTrap','directionalInferred','inferredInt'].includes(expr.localType)?resolvedType(init,owner):expr.localType==='constInt'?'int':expr.localType;
        if(expr.localType==='discardScalar'&&!['int','bool'].includes(type))
          fail('discarded arm expression must be int or bool',null,'E_VALUE_ARM');
        if(expr.ownedSnapshot&&resolvedType(init,owner)!==(expr.localType==='bool'?'bool':'int'))fail('E_OWNED_HANDLER: snapshot operand type mismatch');
        if(['trapResult','trapOptionResult','trapBoolResult'].includes(expr.localType)&&(init.kind!=='trap'||resolvedType(init,owner)!==expr.localType))fail('E_TRAP_TYPE: typed Result local requires matching checked trap initializer');
        if(expr.localType==='inferredTrap'&&!['trapResult','trapOptionResult'].includes(type))fail('inferred trap local requires Result');
        if(expr.localType==='inferredInt'&&type!=='int')fail('inferred val requires int in program-v2; use an explicit supported type');
        if(expr.localType==='directionalInferred'&&!['int','float','trapResult','trapOptionResult'].includes(type))fail('directional binding requires supported scalar or trapped Result');
        if(expr.localType==='constInt'){
          // Narrow, fail-closed constant-expression subset: evaluate only
          // literal scalar expressions; no calls, parameters or captures.
          const checked=n=>{if(n<MIN||n>MAX)fail('constant int overflow');return n;};
          const fold=e=>{
            if(e.kind==='int')return BigInt(e.value);
            if(e.kind==='bool')return e.value;
            if(e.kind==='neg')return checked(-fold(e.inner));
            if(e.kind==='not'){const v=fold(e.inner);if(typeof v!=='boolean')fail('constant bool required');return !v;}
            if(e.kind==='if'){const p=fold(e.condition),y=fold(e.yes),n=fold(e.no);if(typeof p!=='boolean'||typeof y!==typeof n)fail('constant conditional types');return p?y:n;}
            if(e.kind==='compare'||e.kind==='boolCompare'||e.kind==='binary'){
              const a=fold(e.left),b=fold(e.right);
              if(typeof a!==typeof b)fail('constant operand type mismatch');
              switch(e.op){
                case '==':return a===b;case '!=':return a!==b;
                case '<':return a<b;case '>':return a>b;case '<=':return a<=b;case '>=':return a>=b;
                case '+':if(typeof a==='bigint')return checked(a+b);break;
                case '-':if(typeof a==='bigint')return checked(a-b);break;
                case '*':if(typeof a==='bigint')return checked(a*b);break;
              }
            }
            fail('directional const initializer is not a proven constant expression');
          };
          if(typeof fold(init)!=='bigint')fail('directional const int requires int');
        }
        if(expr.scalarSet&&resolvedType(init,owner)!=='int')
          fail('E_SCALAR_SET: int assignment required');
        if((expr.bindingTransfer||expr.rebind)&&resolvedType(init,owner)!==type)
          fail('E_OWNERSHIP: arrow source must match its scalar destination');
        if(expr.taskRebind&&resolvedType(init,owner)!=='int')fail('E_TASK_LOCAL_WRITE: int assignment required');
        const taskMutable=expr.taskWritable===true&&taskWrites(expr.body,expr.name);
        // Host-only source identity; no new fields in the validated guest IR.
        // Do not index rewritten, shadowed, transferred or writable slots.
        if(indexLocals && type==='int' && !previous && !owner.inlineTask &&
           !expr.lexicalLet && !expr.taskWritable && !expr.writable && !expr.rebind &&
           !expr.taskRebind && !expr.literalRebind && !expr.literalName && !expr.literalMutable &&
           !expr.bindingTransfer && !expr.transferSet && !expr.scalarSet && !taskMutable &&
           ['int','inferredInt'].includes(expr.localType) &&
           /^[A-Za-z_][A-Za-z0-9_]{0,127}$/.test(expr.name))
          indexLocals.set(slot,Object.freeze({name:expr.name,mutable:false}));
        // Retain only checked straight-line scalar let/set provenance.
        // Each rebind is a new IR slot but denotes the same source binding.
        // Never infer mutability from an arbitrary lowered local.
        if(indexLocals && type==='int' && owner.kind==='fnc' && !owner.inlineTask &&
           expr.lexicalLet===true && !taskMutable && !expr.writable && !expr.rebind &&
           !expr.taskRebind && !expr.literalRebind && !expr.literalName && !expr.literalMutable &&
           (!expr.bindingTransfer||expr.transferSet) && expr.localType==='int' &&
           /^[A-Za-z_][A-Za-z0-9_]{0,127}$/.test(expr.name)){
          // `set a <- b` copies an int, so it is the same kind of update.
          const update=expr.scalarSet||expr.transferSet;
          if(!previous && !update)
            indexLocals.set(slot,Object.freeze({name:expr.name,mutable:true}));
          else if(update && previous && indexLocals.get(previous.slot)?.mutable===true &&
                  indexLocals.get(previous.slot)?.name===expr.name)
            indexLocals.set(slot,Object.freeze({name:expr.name,mutable:true,previousSlot:previous.slot}));
        }
        return {kind:expr.ownedSnapshot?(type==='bool'?'ownedBoolLocal':'ownedIntLocal'):taskMutable?'taskMutableLocal':type==='option<bool>'?'optionBoolLocal':type==='trapBoolResult'?'trapBoolLocal':type==='option<int>'?'optionLocal':type==='result<int,int>'?'resultLocal':type==='trapOptionResult'?'trapOptionLocal':type==='trapResult'?'trapLocal':type==='float'?'floatLocal':type==='bool'?'boolLocal':type==='string'?'stringLocal':'local',slot,init,
          body:resolve(expr.body,owner,depth+1,[...bindings,{name:expr.name,slot,type,writable:expr.writable===true&&['string','bool'].includes(type),taskMutable,lexicalLet:expr.lexicalLet===true&&type==='int',literalMutable:expr.literalMutable===true||expr.literalRebind===true,...(expr.mutableReceiver?{mutableReceiver:true}:{})}])};
      }
      case 'taskScope':{
        if(owner.inlineTask||owner.ownerKind==='method'||owner.returnType==='void'||owner.returnType==='infer')fail('E_SYNC_TASK_PROFILE: unsupported task boundary');
        return {kind:'taskScope',body:resolve(expr.body,{...owner,inlineTask:true},depth+1,bindings)};
      }
      case 'taskSet':case 'taskDeferInt':{
        const target=bindings.findLast(b=>b.name===expr.name);
        if(!owner.inlineTask||!target?.taskMutable||target.type!=='int')fail('E_SYNC_TASK_PROFILE: assignment requires writable outer int local');
        return {kind:expr.kind,slot:target.slot,value:resolve(expr.value,owner,depth+1,bindings),body:resolve(expr.body,owner,depth+1,bindings)};
      }
      case 'taskDefer':{
        if(!owner.inlineTask||owner.params.some(n=>n==='stdio'||n==='process')||bindings.some(b=>b.name==='stdio'||b.name==='process')||functions.some(f=>f.name==='stdio'||f.name==='process')||modules.length||classes.length||generators.length)fail('E_SYNC_TASK_PROFILE: unshadowed literal stdout defer required');
        return {kind:'taskDefer',message:expr.message,body:resolve(expr.body,owner,depth+1,bindings)};
      }
      case 'rootStdoutDefer':
      case 'stdoutSeq': {
        if((expr.kind==='rootStdoutDefer'&&(owner.inlineTask||(owner.returnType??'int')!=='int'))||owner.ownerKind==='method'||owner.params.some(n=>n==='stdio'||n==='process')||bindings.some(b=>b.name==='stdio'||b.name==='process')||functions.some(f=>f.name==='stdio'||f.name==='process')||modules.length||classes.length||generators.length)fail('E_STDOUT_PROFILE: unshadowed root callable required');
        return {kind:expr.kind,message:expr.message,body:resolve(expr.body,owner,depth+1,bindings)};
      }
      case 'seqVoidCall': {
        if(expr.call.kind!=='methodCall'&&(expr.call.kind!=='call'||expr.call.qualifier!==null))
          fail('VOID_STATEMENT_DIRECT_CALL_REQUIRED');
        const call=resolve(expr.call,owner,depth+1,bindings);
        const isMethod=call.kind==='methodCall'||call.kind==='namedMethodCall';
        if(!isMethod&&call.kind!=='call'&&call.kind!=='namedCall')
          fail('VOID_STATEMENT_DIRECT_CALL_REQUIRED');
        const returned=isMethod?classes[call.classIndex].methods[call.methodIndex].returnType:functions[call.target].returnType;
        if((returned??'int')!=='void')
          fail('VOID_STATEMENT_REQUIRES_VOID_RETURN');
        return {kind:'seqVoidCall',call,value:resolve(expr.value,owner,depth+1,bindings)};
      }
      case 'selfField':
        if(owner.ownerKind!=='method'||classes[owner.classIndex].finalInt!==expr.name)
          fail('E_FINAL_FIELD: unknown or inaccessible field');
        return {kind:'selfField'};
      case 'selfCall': {
        if(owner.ownerKind!=='method')fail('self call outside an instance method');
        const cls=classes[owner.classIndex],table=classTables[owner.classIndex];
        const methodIndex=table.methodSlots.get(expr.name+'/'+expr.args.length);
        if(methodIndex===undefined){
          if(table.methodFamilies.has(expr.name))
            fail('method arity mismatch for '+cls.name+'.'+expr.name);
          fail('unknown self method '+cls.name+'.'+expr.name);
        }
        const method=cls.methods[methodIndex];
        if(method.returnType==='void')fail('void self method cannot be used as expression');
        const bound=bindArguments(method.params,expr.args,cls.name+'.'+expr.name,
          owner,depth,bindings);
        return bound.hasNamed?
          {kind:'namedSelfCall',methodIndex,args:bound.args,paramOrder:bound.paramOrder}:
          {kind:'selfCall',methodIndex,args:bound.args};
      }
      case 'newClass': {
        if(owner.ownerKind==='method')
          fail('class construction inside method body unsupported in convergence slice');
        const classIndex=classByName.get(expr.name);
        if(classIndex===undefined)fail('unknown class '+expr.name);
        if(classes[classIndex].finalInt){
          const [a]=expr.args;
          if(expr.args.length!==1||a.name!==null||a.expr.kind!=='int')
            fail('E_FINAL_FIELD: expected one positional integer literal');
          return {kind:'newClass',classIndex,initial:a.expr.value};
        }
        if(expr.args.length!==0)fail('fieldless constructor arity mismatch for '+expr.name);
        return {kind:'newClass',classIndex};
      }
      case 'methodCall': {
        if(owner.ownerKind==='method')
          fail('nested method calls inside method body unsupported in convergence slice');
        const receiver=resolve(expr.receiver,owner,depth+1,bindings);
        const receiverType=resolvedType(receiver,owner);
        if(['option<int>','result<int,int>','result<int,string>'].includes(receiverType)){
          if(expr.args.length!==0)fail('checked ADT method requires zero arguments');
          if(expr.name==='unwrap')return {kind:'intrinsic',name:receiverType==='option<int>'?'Option.unwrap':receiverType==='result<int,string>'?'Result.stringUnwrap':'Result.unwrap',args:[receiver]};
          if(receiverType==='option<int>'&&['is_some','is_none'].includes(expr.name)){
            const test={kind:'intrinsic',name:'Option.is_some',args:[receiver]};return expr.name==='is_none'?{kind:'not',inner:test}:test;
          }
          fail('unsupported checked ADT method');
        }
        if(!receiverType.startsWith('class:'))fail('method receiver is not a class value');
        const classIndex=Number(receiverType.slice(6));
        const table=classTables[classIndex],cls=classes[classIndex];
        const methodIndex=table.methodSlots.get(expr.name+'/'+expr.args.length);
        if(methodIndex===undefined){
          if(table.methodFamilies.has(expr.name))
            fail('method arity mismatch for '+cls.name+'.'+expr.name);
          fail('unknown method '+cls.name+'.'+expr.name);
        }
        const method=cls.methods[methodIndex];
        if(!method.pub)fail('private method call '+cls.name+'.'+expr.name);
        if(method.mutableReceiver&&expr.receiver.kind!=='newClass'&&
           bindings.findLast(b=>b.name===expr.receiver.name)?.mutableReceiver!==true)
          fail('E_RECEIVER_CAPTURE: write requires mutable receiver for '+cls.name+'.'+expr.name);
        const bound=bindArguments(method.params,expr.args,cls.name+'.'+expr.name,
          owner,depth,bindings);
        const base={classIndex,methodIndex,receiver,args:bound.args};
        return bound.hasNamed?{kind:'namedMethodCall',...base,paramOrder:bound.paramOrder}:
          {kind:'methodCall',...base};
      }
      case 'variable': {
        const captured=bindings.findLast(b=>b.name===expr.name);
        if(captured?.type==='receiverLiteral')return captured.init;
        if(captured?.type==='pairScalar')fail('E_PAIR_PUN_PROFILE: whole Pair use requires a materialized Pair ABI');
        if(captured?.type==='applyProduct')fail('E_STORED_APPLY_PROFILE: Product escape requires materialized ABI');
        if(captured?.type==='caughtError')fail('E_CATCH_BINDING: caught Error is only available for typed rethrow');
        if(captured)return {kind:captured.type==='error'?'errorCapture':captured.type==='option<bool>'?'optionBoolCapture':captured.type==='trapBoolResult'?'trapBoolCapture':captured.type==='option<int>'?'optionCapture':captured.type==='result<int,int>'?'resultCapture':captured.type==='trapOptionResult'?'trapOptionCapture':captured.type==='trapResult'?'trapCapture':captured.type==='float'?'floatCapture':captured.type==='bool'?'boolCapture':captured.type==='string'?'stringCapture':'capture',slot:captured.slot};
        const index=owner.params.indexOf(expr.name);
        if(index<0) fail('unresolved identifier '+expr.name);
        return {kind:'param',index};
      }
      case 'trap':{
        if(owner.ownerKind==='method')fail('trap in methods unsupported');
        const inner=resolve(expr.inner,owner,depth+1,bindings);
        const operandType=resolvedType(inner,owner);
        if(!['int','bool','option<int>','result<int,int>','trapResult','trapOptionResult','trapBoolResult'].includes(operandType))fail('trap requires int, Option<int> or closed Result operand');
        return {kind:'trap',operandType,...(expr.mode?{mode:expr.mode}:{}),inner};
      }
      case 'scalarCopy':{
        const inner=resolve(expr.inner,owner,depth+1,bindings);
        if(!['int','bool'].includes(resolvedType(inner,owner)))
          fail('E_COPY_UNSUPPORTED_TYPE: only identity-free int and bool copies are admitted');
        // Identity-free values preserve the original checked expression once.
        // The final typed IR validator still checks all operand types/effects.
        return inner;
      }
      case 'neg':case 'not':{
        const inner=resolve(expr.inner,owner,depth+1,bindings);
        return {kind:expr.kind==='neg'&&resolvedType(inner,owner)==='float'?'floatNeg':expr.kind,inner};
      }
      case 'binary':{
        const left=resolve(expr.left,owner,depth+1,bindings),right=resolve(expr.right,owner,depth+1,bindings);
        const lt=resolvedType(left,owner),rt=resolvedType(right,owner);
        if(lt==='float'||rt==='float'){
          if(lt!=='float'||rt!=='float'||!['+','-','*','/'].includes(expr.op))fail('explicit float operands required');
          return {kind:'floatBin',op:expr.op,left,right};
        }
        return {kind:'binary',op:expr.op,left,right};
      }
      case 'compare': {
        const left=resolve(expr.left,owner,depth+1,bindings);
        const right=resolve(expr.right,owner,depth+1,bindings);
        const leftType=resolvedType(left,owner),rightType=resolvedType(right,owner);
        if(expr.scalarSwitch&&(leftType!=='int'||rightType!=='int'))fail('scalar switch comparison requires int operands');
        if(leftType==='string'||rightType==='string'){
          if(leftType!=='string'||rightType!=='string'||!['==','!='].includes(expr.op))
            fail('E_STRING_TYPE: string equality requires two typed string operands');
          return {kind:'stringCompare',op:expr.op,left,right};
        }
        if(leftType==='bool'||rightType==='bool'){
          if(leftType!=='bool'||rightType!=='bool'||!['==','!='].includes(expr.op))
            fail('Boolean comparison requires bool ==/!= bool');
          return {kind:'boolCompare',op:expr.op,left,right};
        }
        if(leftType==='symbol'||rightType==='symbol'){
          if(!['==','!='].includes(expr.op)||leftType!=='symbol'||rightType!=='symbol')
            fail('Symbol comparison requires Symbol ==/!= Symbol');
          return {kind:'symbolCompare',op:expr.op,left,right};
        }
        if(leftType==='float'||rightType==='float'){
          if(!['int','float'].includes(leftType)||!['int','float'].includes(rightType))fail('numeric comparison operands required');
          return {kind:'numericCompare',op:expr.op,leftType,rightType,left,right};
        }
        return {kind:'compare',op:expr.op,left,right};
      }
      case 'if': return {kind:'if',condition:resolve(expr.condition,owner,depth+1,bindings),
        yes:resolve(expr.yes,owner,depth+1,bindings),no:resolve(expr.no,owner,depth+1,bindings)};
      case 'call': {
        // A bare call cannot skip a lexical value to reach the receiver.
        // Explicit self calls already have their own node and remain valid.
        if(owner.ownerKind==='method'&&expr.qualifier===null&&
           (owner.params.includes(expr.name)||bindings.some(b=>b.name===expr.name)))
          fail('shadowed method target: '+expr.name+' is a local value');
        const local=bindings.findLast(b=>b.name===expr.qualifier);
        const invocationMember=expr.qualifier!==null&&['call','apply'].includes(expr.name);
        if(expr.applyFactory&&(owner.params.includes(expr.applyFactory)||
           bindings.some(b=>b.name===expr.applyFactory)||modules.includes(expr.applyFactory)||
           classes.some(c=>c.name===expr.applyFactory)||functions.some(f=>f.name===expr.applyFactory)||
           generators.some(g=>g.name===expr.applyFactory)))
          fail('E_CALLABLE_APPLY_PROFILE: Product factory is shadowed');
        if(expr.applyProduct&&(!invocationMember||local||owner.params.includes(expr.qualifier)||
             modules.includes(expr.qualifier)||['Integer','Option','Result'].includes(expr.qualifier)))
          fail('E_CALLABLE_APPLY_PROFILE: immediate Product apply requires an unshadowed static fnc');
        if(invocationMember&&!local&&!owner.params.includes(expr.qualifier)&&
           !modules.includes(expr.qualifier)&&!['Integer','Option','Result'].includes(expr.qualifier)){
          const key=(owner.module===null?'@file/':'@module/'+owner.module+'/')+expr.qualifier;
          if(symbolKinds.has(key)){
            let args=expr.args,product=expr.applyProduct;
            if(expr.name==='apply'&&!product&&args.length===1&&args[0].name===null&&args[0].expr.kind==='variable'){
              const binding=bindings.findLast(b=>b.name===args[0].expr.name);
              if(binding?.type==='applyProduct'){
                args=binding.fields;product=binding.factory==='Record'?'record':'tuple';
              }
            }
            if(owner.ownerKind==='method'||expr.name==='apply'&&!product)
              fail('E_CALLABLE_APPLY_PROFILE: apply requires a fixed immediate or stored Tuple or Record');
            const target=slots.get(key+'/'+args.length);
            if(typeof target!=='number'||functions[target].kind!=='fnc')
              fail('E_CALLABLE_APPLY_PROFILE: wrong arity or unsupported callable');
            if(functions[target].genericParameter!==undefined)fail('E_GENERIC_UNSUPPORTED: generic templates require direct calls');
            if(product==='record'&&functions[target].params.some(name=>name==='_'||!name))
              fail('E_CALLABLE_APPLY_PROFILE: retained formal names required');
            const bound=bindArguments(functions[target].params,args,key,owner,depth,bindings);
            return bound.hasNamed?{kind:'namedCall',target,args:bound.args,paramOrder:bound.paramOrder}:
              {kind:'call',target,args:bound.args};
          }
        }
        if(expr.applyProduct)fail('E_CALLABLE_APPLY_PROFILE: unresolved static fnc');
        if(expr.bareIntrinsic)fail('E_BARE_INTRINSIC: requires an unshadowed static fnc');
        if(expr.standaloneTaskUnwrap&&(!owner.inlineTask||!local||!['option<int>','result<int,int>'].includes(local.type)||expr.args.length!==0))
          fail('E_SYNC_TASK_PROFILE: checked unwrap requires a typed lexical Option<int> or Result<int,int>');
        if(local){
          if(local.type==='option<bool>'){
            if(expr.name!=='unwrap'||expr.args.length!==0)fail('unsupported bool Option method/arity');
            return {kind:'intrinsic',name:'Option.boolUnwrap',args:[{kind:'optionBoolCapture',slot:local.slot}]};
          }
          if(local.type==='trapBoolResult'){
            if(!['is_ok','is_err','unwrap'].includes(expr.name)||expr.args.length!==0)fail('unsupported bool Result method/arity');
            return {kind:'trapBoolMethod',name:expr.name,receiver:{kind:'trapBoolCapture',slot:local.slot}};
          }
          if(['option<int>','result<int,int>'].includes(local.type)){
            const option=local.type==='option<int>';
            const receiver={kind:option?'optionCapture':'resultCapture',slot:local.slot};
            if(expr.name==='expect'){
              if(owner.ownerKind==='method'||expr.args.length!==1||expr.args[0].name!==null)fail('E_EXPECT: one positional string message required');
              const message=resolve(expr.args[0].expr,owner,depth+1,bindings);
              if(resolvedType(message,owner)!=='string')fail('E_EXPECT: string message required');
              return {kind:'intrinsic',name:option?'Option.expect':'Result.expect',args:[receiver,message]};
            }
            if(expr.name!=='unwrap'||expr.args.length!==0)fail('unsupported typed local method/arity');
            return {kind:'intrinsic',name:option?'Option.unwrap':'Result.unwrap',args:[receiver]};
          }
          if(!['trapResult','trapOptionResult','trapBoolResult'].includes(local.type)||!['is_ok','is_err','unwrap'].includes(expr.name)||expr.args.length!==0)fail('unsupported local Result method/arity');
          const option=local.type==='trapOptionResult';
          return {kind:option?'trapOptionMethod':'trapMethod',name:expr.name,receiver:{kind:option?'trapOptionCapture':'trapCapture',slot:local.slot}};
        }
        if(expr.qualifier!==null&&owner.params.includes(expr.qualifier)&&['unwrap','expect'].includes(expr.name)){
          const index=owner.params.indexOf(expr.qualifier), type=owner.paramTypes?.[index];
          if(!['option<int>','result<int,int>'].includes(type)||owner.ownerKind==='method')
            fail('unsupported typed parameter method/arity');
          const receiver={kind:'param',index};
          if(expr.name==='expect'){
            if(expr.args.length!==1||expr.args[0].name!==null)fail('E_EXPECT: one positional string message required');
            const message=resolve(expr.args[0].expr,owner,depth+1,bindings);
            if(resolvedType(message,owner)!=='string')fail('E_EXPECT: string message required');
            return {kind:'intrinsic',name:type==='option<int>'?'Option.expect':'Result.expect',args:[receiver,message]};
          }
          if(expr.args.length!==0)fail('unsupported typed parameter method/arity');
          return {kind:'intrinsic',name:type==='option<int>'?'Option.unwrap':'Result.unwrap',args:[receiver]};
        }
        if(expr.qualifier==='Option'||expr.qualifier==='Result'){
          const key=expr.qualifier+'.'+expr.name;
          const signatures={
            'Option.some':[1,'option<int>'],
            'Option.none':[0,'option<int>'],
            'Option.is_some':[1,'bool'],
            'Option.unwrap_or':[2,'int'],
            'Result.ok':[1,'result<int,int>'],
            'Result.err':[1,'result<int,int>'],
            'Result.is_ok':[1,'bool'],
            'Result.unwrap_or':[2,'int'],
            'Result.unwrap_err_or':[2,'int']
          };
          const sig=signatures[key];
          if(!sig)fail('unknown portable constructor/intrinsic '+key);
          if(expr.args.some(a=>a.name!==null))
            fail('named arguments are unsupported for portable intrinsic '+key);
          if(expr.args.length!==sig[0])fail('intrinsic arity mismatch '+key);
          const typedKey=owner.returnType==='result<int,string>'&&['Result.ok','Result.err'].includes(key)?(key==='Result.ok'?'Result.stringOk':'Result.stringErr'):key;
          return {kind:'intrinsic',name:typedKey,args:expr.args.map(a=>resolve(a.expr,owner,depth+1,bindings))};
        }
        // Unqualified class methods shadow file-level functions. In this
        // bounded slice, explicit root calls from methods remain rejected.
        if(owner.ownerKind==='method'){
          if(expr.qualifier!==null)
            fail('qualified function calls inside method body unsupported');
          return resolve({kind:'selfCall',name:expr.name,args:expr.args},
            owner,depth+1,bindings);
        }
        const mod=expr.qualifier===null?owner.module:expr.qualifier;
        if(mod!==null && !modules.includes(mod)) fail('unknown module '+mod);
        const key=(mod===null?'@file/':'@module/'+mod+'/')+expr.name;
        let target=slots.get(key+'/'+expr.args.length);
        if(target===undefined&&mod===null&&!owner.params.includes(expr.name)&&
           !bindings.some(b=>b.name===expr.name)){
          for(const [index,fn] of functions.entries()){
            if(fn.module!==null||fn.name!==expr.name||!fn.literalDefaults||
               fn.params.length<=expr.args.length)continue;
            if(target!==undefined)fail('ambiguous default arguments for '+key);
            target=index;
          }
        }
        if(target===undefined) {
          if(symbolKinds.has(key)){
            const missing=expr.args.some(a=>a.name!==null)&&functions.some(fn=>
              fn.module===mod&&fn.name===expr.name&&fn.params.length>expr.args.length);
            fail('call arity mismatch for '+key,expr.args.at(-1)?.loc,missing?'E_NAMED_MISSING':null);
          }
          fail('unresolved callable '+key);
        }
        if(typeof target!=='number')
          fail('generator values are not source-callable in JS sync generator v1; consume them through the iterator ABI');
        if(expr.qualifier!==null && mod!==owner.module && !functions[target].pub) fail('private module member '+key);
        const genericParameter=functions[target].genericParameter;
        if(expr.explicitGeneric&&genericParameter===undefined)
          fail('generic specialization requires a generic declaration',null,'E_GENERIC_BINDER');
        if(genericParameter!==undefined){
          if(owner.module!==null||expr.qualifier!==null||
             owner.params.includes(expr.name)||bindings.some(b=>b.name===expr.name))
            fail('generic callable scope or shadowing unsupported',null,'E_GENERIC_BINDER');
          if(expr.genericLabel!=null&&expr.genericLabel!==genericParameter)
            fail('unknown named generic parameter '+expr.genericLabel,null,'E_GENERIC_BINDER');
          // The existing checked IR call validates int arguments in both
          // positional and named formal-slot order. The single int instance
          // has no runtime type argument, dynamic dispatch, or erased fallback.
        }
        const bound=bindArguments(functions[target].params,expr.args,key,
          owner,depth,bindings,functions[target].literalDefaults);
        return bound.hasNamed?{kind:'namedCall',target,args:bound.args,paramOrder:bound.paramOrder}:
          {kind:'call',target,args:bound.args};
      }
      case 'match':
        if(owner.ownerKind==='method')
          fail('match inside method body unsupported in convergence slice');
        return {kind:'match',...(expr.subjectType==='string'?{subjectType:'string',first:expr.first}:expr.subjectType==='bool'?{subjectType:'bool'}:{}),subject:resolve(expr.subject,owner,depth+1,bindings),
        arms:expr.arms.map(arm=>({value:arm.value,body:resolve(arm.body,owner,depth+1,bindings),...(arm.guardFalse?{guardFalse:true}:{})}))};
      case 'adtMatch': {
        if(owner.ownerKind==='method')
          fail('ADT match inside method body unsupported in convergence slice');
        const subject=resolve(expr.subject,owner,depth+1,bindings);
        const subjectType=resolvedType(subject,owner);
        let adt=expr.adt==='result<int,int>'&&subjectType==='trapResult'?'trapResult':expr.adt;
        if(adt==='mixedVariantPatterns'){
          if(!['option<int>','result<int,int>'].includes(subjectType))
            fail('mixed variant patterns require a checked Option<int> or Result<int,int> subject');
          const permitted=subjectType==='option<int>'?['Some','None']:['Ok','Err'];
          const groups=new Map();
          for(const [i,a] of expr.arms.entries()){
            const key=a.variantGroup===undefined?'direct:'+i:'group:'+a.variantGroup;
            if(!groups.has(key))groups.set(key,[]);
            groups.get(key).push(a);
          }
          const specialized=[];
          for(const group of groups.values()){
            const applicable=group.filter(a=>permitted.includes(a.tag));
            if(!applicable.length)fail(group.every(a=>a.variantGroup===undefined)
              ?'cannot mix Option and Result variant patterns: variant pattern arm cannot match the checked subject family'
              :'variant pattern arm cannot match the checked subject family');
            specialized.push(...applicable);
          }
          if(permitted.some(tag=>!specialized.some(a=>a.tag===tag&&a.payloadConstraint===undefined)))
            fail('non-exhaustive specialized ADT match');
          expr={...expr,adt:subjectType,arms:specialized};adt=subjectType;
        }
        // Validate coverage after subject specialization, including the
        // ordinary single-family case. Conditional tests never close a tag.
        const fullTags=new Set(),conditionalKeys=new Set();
        for(const arm of expr.arms){
          if(fullTags.has(arm.tag))fail('duplicate match pattern '+arm.tag+' (duplicate or unreachable ADT variant '+arm.tag+')');
          if(arm.payloadConstraint===undefined){fullTags.add(arm.tag);continue;}
          const key=arm.tag+':'+(typeof arm.payloadConstraint==='string'?'literal:'+arm.payloadConstraint:'name:'+arm.payloadConstraint.name);
          if(conditionalKeys.has(key))fail('duplicate constrained ADT pattern '+key);
          conditionalKeys.add(key);
        }
        if(adt==='trapResult'&&expr.arms.some(arm=>arm.tag==='Err'&&arm.bind!==null)&&
           !(subject.kind==='trap'&&subject.operandType==='int'))
          fail('E_ERROR_BINDING: typed Error binding requires a proven scalar trap; mixed returned Err payload is not Error');
        // Scalar-only new capture forms: dispatch the already tag-checked
        // payload through existing validated scalar match IR. Each arm gets
        // a separate lexical name scope, even when the underlying slot is
        // shared. No new IR opcode or unchecked runtime projection.
        const refined=expr.arms.some(a=>a.payloadConstraint!==undefined||a.constCapture);
        if(refined){
          if(!['option<int>','result<int,int>'].includes(subjectType)||adt!==subjectType)
            fail('constrained/const capture requires a checked scalar ADT',null,'E_PATTERN_PAYLOAD_TYPE');
          const tags=[...new Set(expr.arms.map(a=>a.tag))];
          const arms=tags.map(tag=>{
            const group=expr.arms.filter(a=>a.tag===tag);
            const needsSlot=group.some(a=>a.bind!==null||a.payloadConstraint!==undefined);
            let slot=null;
            if(needsSlot){
              if(tag==='None'||nextCaptureSlot>=MAX_TOKENS)fail('invalid ADT capture slot');
              slot=nextCaptureSlot++;
            }
            const branches=group.map(a=>{
              let scope=bindings;
              if(a.bind!==null){
                if(owner.params.includes(a.bind)||bindings.some(b=>b.name===a.bind))
                  fail('ADT payload binding shadows an existing name '+a.bind);
                scope=[...bindings,{name:a.bind,slot,type:'int'}];
              }
              const body=resolve(a.body,owner,depth+1,scope);
              if(expr.typed&&resolvedType(body,owner)!=='int')fail('explicit match<int> requires integer arm results');
              // Resolve the comparator in the surrounding scope, not
              // the newly introduced capture's scope. Bare names are reads.
              let comparator=null;
              if(a.payloadConstraint!==undefined&&typeof a.payloadConstraint!=='string'){
                comparator=resolve({kind:'variable',name:a.payloadConstraint.name},owner,depth+1,bindings);
                if(resolvedType(comparator,owner)!=='int')
                  fail('payload comparison requires an existing int value',null,'E_PATTERN_PAYLOAD_TYPE');
              }
              return {value:a.payloadConstraint??null,body,comparator};
            });
            let body;
            if(branches.some(a=>a.comparator!==null)){
              // A runtime equality constraint is conditional; do not
              // sort, hoist, or merge it with literal tests. Each reached
              // comparison reads its operand once after the tag check.
              if(branches.length>64)fail('runtime payload comparison arm budget exceeded');
              const tail=branches.at(-1);
              if(tail.value!==null)fail('runtime payload comparisons require unconditional fallback');
              body=tail.body;
              for(let i=branches.length-2;i>=0;i--){
                const a=branches[i];
                if(a.value===null)fail('unreachable payload comparison');
                const right=a.comparator??{kind:'int',value:a.value};
                body={kind:'if',condition:{kind:'compare',op:'==',left:{kind:'capture',slot},right},yes:a.body,no:body};
              }
            }else{
              body=branches.length===1?branches[0].body:{kind:'match',subject:{kind:'capture',slot},
                arms:branches.map(({value,body})=>({value,body}))};
            }
            return {tag,slot,body};
          });
          return {kind:'adtMatch',adt,subject,arms};
        }
        const arms=expr.arms.map(arm=>{
          let slot=null,scope=bindings;
          if(arm.bind!==null){
            if(owner.params.includes(arm.bind)||bindings.some(b=>b.name===arm.bind))
              fail('ADT payload binding shadows an existing name '+arm.bind);
            if(nextCaptureSlot>=MAX_TOKENS)fail('ADT capture slot budget exceeded');
            slot=nextCaptureSlot++;
            scope=[...bindings,{name:arm.bind,slot,type:adt==='trapResult'&&arm.tag==='Err'?'error':'int'}];
          }
          return {tag:arm.tag,slot,body:resolve(arm.body,owner,depth+1,scope)};
        });
        if(expr.typed&&arms.some(arm=>resolvedType(arm.body,owner)!=='int'))
          fail('explicit match<int> requires integer arm results');
        return {kind:'adtMatch',adt,subject,arms};
      }
      default: fail('unsupported expression node');
    }
  }
  const resolved=functions.map(fn=>{
    const {genericParameter,pureDeclaration,literalDefaults,...concrete}=fn;
    const body=fn.body===null?null:resolve(fn.body,fn);
    if(pureDeclaration)valueRoots.push(body);
    return {...concrete,body};
  });
  const resolvedGenerators=generators.map(gen=>({
    ...gen,yields:gen.yields.map(expr=>resolve(expr,gen))
  }));
  const resolvedClasses=classes.map((cls,classIndex)=>({
    ...cls,
    // Calls have checked the receiver, so the IR does not keep its mode.
    methods:cls.methods.map(({mutableReceiver,...method})=>({
      ...method,
      body:method.body===null?null:resolve(method.body,{
        ...method,module:null,ownerKind:'method',classIndex
      })
    }))
  }));
  // Inspect the resolved target rather than trusting an annotation or name.
  // Iterate to avoid recursive graph expansion, including in constant-dead arms.
  const seenPure=new WeakSet();
  while(valueRoots.length){
    const e=valueRoots.pop();
    if(!e||writes.has(e))fail('mutation, task or unknown effect in value conditional',null,'E_IF_EFFECT');
    if(seenPure.has(e))continue;
    seenPure.add(e);
    switch(e.kind){
      case 'int':case 'float':case 'bool':case 'symbol':case 'string':case 'param':
      case 'capture':case 'boolCapture':case 'floatCapture':case 'stringCapture':
      case 'optionCapture':case 'optionBoolCapture':case 'resultCapture':
      case 'trapCapture':case 'trapOptionCapture':case 'trapBoolCapture':break;
      // Observing a previously computed Result does not repeat its initializer.
      case 'trapMethod':case 'trapBoolMethod':case 'trapOptionMethod':
        valueRoots.push(e.receiver);break;
      case 'trap':case 'neg':case 'not':case 'floatNeg':case 'refinementCheck':case 'i32Check':
        valueRoots.push(e.inner);break;
      case 'binary':case 'floatBin':case 'compare':case 'boolCompare':case 'numericCompare':
      case 'stringCompare':case 'symbolCompare':valueRoots.push(e.left,e.right);break;
      case 'if':valueRoots.push(e.condition,e.yes,e.no);break;
      case 'local':case 'boolLocal':case 'floatLocal':case 'stringLocal':
      case 'trapLocal':case 'trapBoolLocal':case 'trapOptionLocal':
      case 'optionLocal':case 'optionBoolLocal':case 'resultLocal':
        valueRoots.push(e.init,e.body);break;
      case 'match':case 'adtMatch':
        valueRoots.push(e.subject,...e.arms.map(a=>a.body));break;
      case 'intrinsic':valueRoots.push(...e.args);break;
      case 'call':case 'namedCall':{
        const target=resolved[e.target];
        if(!target||target.kind!=='fnc'||target.throws||!target.body)
          fail('unverified conditional callee',null,'E_IF_EFFECT');
        valueRoots.push(target.body,...e.args);break;
      }
      default:fail('unverified effect in value conditional: '+e.kind,null,'E_IF_EFFECT');
    }
  }
  const graph=resolved.map(()=>new Set());
  function inspect(expr,owner) {
    if(expr===null)return; // Pure void bodies contain no calls or effects.
    if(expr.kind==='closedNamedStage')inspect(expr.input,owner);
    else if(expr.kind==='call'||expr.kind==='namedCall') {
      graph[owner].add(expr.target);expr.args.forEach(a=>inspect(a,owner));
    } else if(expr.kind==='methodCall'||expr.kind==='namedMethodCall') {
      inspect(expr.receiver,owner);expr.args.forEach(a=>inspect(a,owner));
    } else if(expr.kind==='newClass') {
      // fieldless construction has no call-graph edge in this slice
    } else if(expr.kind==='intrinsic')expr.args.forEach(a=>inspect(a,owner));
    else if(['binary','floatBin','compare','boolCompare','stringCompare','numericCompare','symbolCompare'].includes(expr.kind)) {inspect(expr.left,owner);inspect(expr.right,owner);}
    else if(expr.kind==='if') {inspect(expr.condition,owner);inspect(expr.yes,owner);inspect(expr.no,owner);}
    else if(expr.kind==='tryCatch'){inspect(expr.body,owner);inspect(expr.handler,owner);}
    else if(expr.kind==='seqVoidCall'){inspect(expr.call,owner);inspect(expr.value,owner);}
    else if(['rootStdoutDefer','stdoutSeq','taskScope','taskDefer'].includes(expr.kind))inspect(expr.body,owner);
    else if(['taskSet','taskDeferInt'].includes(expr.kind)){inspect(expr.value,owner);inspect(expr.body,owner);}
    else if(['taskMutableLocal','local','floatLocal','boolLocal','stringLocal','trapLocal','trapOptionLocal','trapBoolLocal','optionBoolLocal','optionLocal','resultLocal'].includes(expr.kind)){inspect(expr.init,owner);inspect(expr.body,owner);}
    else if(['trapMethod','trapOptionMethod','trapBoolMethod'].includes(expr.kind))inspect(expr.receiver,owner);
    else if(['neg','floatNeg','not','trap'].includes(expr.kind)) inspect(expr.inner,owner);
    else if(expr.kind==='match'||expr.kind==='adtMatch') {
      inspect(expr.subject,owner);expr.arms.forEach(a=>inspect(a.body,owner));
    }
  }
  resolved.forEach((f,i)=>inspect(f.body,i));
  // Conservative until there is a fuel/call-depth budget: matches may contain
  // conditional recursion, but rejecting cycles is safer than permitting an
  // unbounded JS stack explosion. This is NOT an Oreslang language restriction.
  const colors=new Uint8Array(resolved.length);
  function visit(i) {
    if(colors[i]===1) fail('recursive call graph unsupported pending fuel budget');
    if(colors[i]===2) return;
    colors[i]=1;for(const j of graph[i])visit(j); colors[i]=2;
  }
  resolved.forEach((_,i)=>visit(i));
  return {
    sourceNamespace:parsed.namespace,modules,functions:resolved,
    ...(resolvedExports.size?{fileExports:[...resolvedExports.values()].map(e=>({
      name:e.name,kind:e.kind,
      visibility:e.visibility
    }))}:{}),
    ...(resolvedGenerators.length?{generators:resolvedGenerators}:{}),
    ...(resolvedClasses.length?{classes:resolvedClasses}:{})
  };
}
function emitProgram(program, options, wrapperPlans = null) {
  const regexTables=[];
  const kernels=selectCheckedI64KernelsV1(program,options?.wasmKernels);
  const hosted=program.functions.some(f=>hasStdout(f.body));
  function hasStdout(n){return !!n&&typeof n==='object'&&(['rootStdoutDefer','stdoutSeq','taskDefer','loopStdoutDefer'].includes(n.kind)||Object.values(n).some(hasStdout));}
  const hostArgs=args=>hosted?['_stdout',...args]:args;
  const out=[
    '// experimental Oreslang program-v2, provisional signed-64 integer model',
    'const _arithmeticBrand=new WeakSet();',
    'function _arith(code,message){const e=new RangeError(message);Object.defineProperties(e,{name:{value:code==="integer_overflow"?"ArithmeticOverflowError":"DivisionByZeroError"},code:{value:code,enumerable:true},abiCode:{value:code==="integer_overflow"?65537:65538,enumerable:true}});_arithmeticBrand.add(e);return Object.freeze(e);}',
    'function _check(v){if(typeof v!=="bigint")throw new TypeError("Oreslang signed i64 BigInt required");if(v<-(1n<<63n)||v>(1n<<63n)-1n)throw _arith("integer_overflow","ORES_I64_OVERFLOW: checked signed 64-bit overflow");return v;}',
    // Do not expose JS engine-specific "Division by zero" RangeError text as
    // an unclassified Oreslang guest failure. This is a provisional host-side
    // code, NOT the portable guest Error wire ABI or actor CONTROL signal.
    'function _rem(a,b){_check(a);_check(b);if(b===0n)throw _arith("division_by_zero","ORES_I64_DIVISION_BY_ZERO: checked signed 64-bit remainder by zero");return _check(a%b);}'
  ];
  for(const [index,bytes] of kernels)out.push('const _wasmKernel'+index+'=new WebAssembly.Instance(new WebAssembly.Module(Uint8Array.from('+JSON.stringify(bytes)+'))).exports.run;');
  if(hosted)out.push('function _writeStdout(sink,message){try{if(sink(message)!==undefined)throw new TypeError("stdout sink must return undefined");}catch{throw new TypeError("stdout capability failed");}}');
  // Local immutable literal receivers have no visible identity. Reuse each
  // class/value pair within one call only, lazily on its first executed path.
  let receivers=null;
  function emitExpr(expr,depth=0) {
    if(depth > MAX_DEPTH) fail('codegen depth exceeded');
    switch(expr.kind) {
      case 'tryCatch':return '(()=>{try{return '+emitExpr(expr.body,depth+1)+';}catch(_v'+expr.slot+'){if(!_isOrdinaryGuest(_v'+expr.slot+'))throw _v'+expr.slot+';return '+emitExpr(expr.handler,depth+1)+';}})()';
      case 'caughtTypeTest':{
        const error='_v'+expr.slot;
        const code=expr.errorType==='ArithmeticOverflowError'?'integer_overflow':'division_by_zero';
        return '(_arithmeticBrand.has('+error+')&&'+error+'.code==='+JSON.stringify(code)+')';
      }
      case 'rethrow':return '(()=>{throw _v'+expr.slot+';})()';
      case 'throwError':return '(()=>{throw _checkGuestError('+emitExpr(expr.value,depth+1)+');})()';
      case 'guestEffect':return '_guestEffect('+JSON.stringify(expr.effect)+','+JSON.stringify(expr.message)+')';
      case 'int': return expr.value+'n';
      case 'float': return '('+String(Number(expr.value))+')';
      case 'symbol':return '_symbol('+JSON.stringify(expr.value)+')';
      case 'bool': return expr.value?'true':'false';
      case 'pipeString':{
        // A statically bounded primitive-only concatenation. Each scalar is
        // read exactly once, left-to-right; no user conversion or eval.
        const pieces=[JSON.stringify(expr.segments[0])];
        expr.holes.forEach((h,i)=>pieces.push('(\'\'+'+emitExpr(h.value,depth+1)+')',JSON.stringify(expr.segments[i+1])));
        return '('+pieces.join('+')+')';
      }
      case 'string': return JSON.stringify(expr.value);
      case 'param':return '_p'+expr.index;
      case 'closedNamedStage':return emitNamedStage(expr.body,emitExpr(expr.input,depth+1));
      case 'closedRecur': {
        const e=x=>emitExpr(x,depth+1);
        // All scratch values computed left-to-right before committing
        // any state. One iterative activation, no per-recur call.
        const exits=expr.guards??[{condition:expr.condition,result:expr.result}];
        return '(()=>{'+expr.states.map(s=>'let _v'+s.slot+'='+e(s.init)+';').join('')+
          'while(true){'+exits.map(g=>'if('+e(g.condition)+')return '+e(g.result)+';').join('')+
          expr.updates.map((u,i)=>'const _next'+i+'='+e(u)+';').join('')+
          expr.states.map((s,i)=>'_v'+s.slot+'=_next'+i+';').join('')+
          '}})()';
      }
      case 'ordinaryLoop': {
        const e=(x,d)=>emitExpr(x,d+1);
        const steps=(items,d)=>{
          if(d>MAX_DEPTH)fail('loop codegen depth');
          let code='',cleanups=0;
          for(const st of items){
            // Wrap the remaining statements at the reached registration point.
            // JS finally runs on fallthrough, nearest-loop exit, return or throw.
            if(st.kind==='loopStdoutDefer'){code+='try{';cleanups++;continue;}
            code+=step(st,d);
          }
          for(let i=items.length-1;i>=0;i--)if(items[i].kind==='loopStdoutDefer')
            code+='}finally{_writeStdout(_stdout,'+JSON.stringify(items[i].message)+');}';
          return code;
        };
        const step=(st,d)=>{
          if(st.kind==='branch')return 'if('+e(st.condition,d)+'){'+steps(st.yes,d+1)+'}else{'+steps(st.no,d+1)+'}';
          if(st.kind==='loop')return 'while('+e(st.condition,d)+'){'+steps(st.steps,d+1)+'}';
          if(st.kind==='break'||st.kind==='continue')return st.kind+';';
          if(st.kind==='return')return 'return '+e(st.value,d)+';';
          if(st.kind==='bind'||st.kind==='mutableBind')return (st.kind==='mutableBind'?'let ':'const ')+'_v'+st.slot+'='+e(st.init,d)+';';
          if(st.kind==='set')return '_v'+st.slot+'='+e(st.value,d)+';';
          fail('unknown ordinary loop step');
        };
        return '(()=>{'+expr.states.map(st=>'let _v'+st.slot+'='+e(st.init,depth)+';').join('')+
          'while('+e(expr.condition,depth)+'){'+steps(expr.steps,depth+1)+'}return '+e(expr.body,depth)+';})()';
      }
      case 'scalarWhileMany': {
        const emitSteps=(steps,d)=>steps.map(step=>{
          if(d>MAX_DEPTH)fail('loop codegen depth exceeded');
          if(step.kind==='bind')return (step.mutable?'let ':'const ')+'_v'+step.slot+'='+emitExpr(step.init,d+1)+';';
          if(step.kind==='set')return '_v'+step.slot+'='+emitExpr(step.value,d+1)+';';
          if(step.kind==='loopExit')return 'if('+emitExpr(step.condition,d+1)+'){'+step.exit+';}';
          return 'while('+emitExpr(step.condition,d+1)+'){'+emitSteps(step.steps,d+1)+'}';
        }).join('');
        return '(()=>{'+expr.states.map(s=>'let _v'+s.slot+'='+emitExpr(s.init,depth+1)+';').join('')+
          'while('+emitExpr(expr.condition,depth+1)+'){'+emitSteps(expr.steps,depth+1)+'}return '+emitExpr(expr.body,depth+1)+';})()';
      }
      case 'scalarWhile': {
        const v='_v'+expr.slot;
        return '(('+v+')=>{while('+emitExpr(expr.condition,depth+1)+'){'+v+'='+emitExpr(expr.update,depth+1)+';}return '+emitExpr(expr.body,depth+1)+';})('+emitExpr(expr.init,depth+1)+')';
      }
      case 'capture':case 'floatCapture':case 'boolCapture':case 'stringCapture':case 'trapCapture':case 'trapOptionCapture':case 'trapBoolCapture':case 'optionBoolCapture':case 'optionCapture':case 'resultCapture':case 'errorCapture':return '_v'+expr.slot;
      case 'trapLocal': {
        // Only the exact validated single-use status shape is eligible.
        // Retain the normal Option carrier check outside the trap catch.
        const wantsOk=selectTrapStatusProjection(expr);
        if(wantsOk!==null)return '((_checkoption('+emitExpr(expr.init.inner,depth+1)+').kind==='+JSON.stringify(wantsOk?'Some':'None')+')?('+emitExpr(expr.body.yes,depth+1)+'):('+emitExpr(expr.body.no,depth+1)+'))';
        return '((_v'+expr.slot+')=>('+emitExpr(expr.body,depth+1)+'))('+emitExpr(expr.init,depth+1)+')';
      }
      case 'ownedBoolLocal':case 'ownedIntLocal':
        // The lifted callback has no heap identity. End the lifetime of
        // each capture on normal and exceptional exits alike.
        return '((_v'+expr.slot+')=>{try{return '+emitExpr(expr.body,depth+1)+';}finally{_v'+expr.slot+'='+(expr.kind==='ownedBoolLocal'?'false':'0n')+';}})('+emitExpr(expr.init,depth+1)+')';
      case 'taskMutableLocal':case 'local':case 'floatLocal':case 'boolLocal':case 'stringLocal':case 'trapOptionLocal':case 'trapBoolLocal':case 'optionBoolLocal':case 'optionLocal':case 'resultLocal':return '((_v'+expr.slot+')=>('+emitExpr(expr.body,depth+1)+'))('+emitExpr(expr.init,depth+1)+')';
      // Oreslang checked signed-i64 arithmetic is not JS BigInt.asIntN
      // wrapping arithmetic. Check the computed result before returning.
      case 'i32Check':
        return '((v)=>{_check(v);if(v<-2147483648n||v>2147483647n){const e=new RangeError("E_I32_OVERFLOW: checked signed 32-bit overflow");Object.defineProperty(e,"code",{value:"i32_overflow",enumerable:true});throw Object.freeze(e);}return v;})('+emitExpr(expr.inner,depth+1)+')';
      case 'refinementCheck':
        return '((v)=>{_check(v);if(v<'+expr.minimum+'n||v>'+expr.maximum+'n){const e=new RangeError("E_REFINEMENT_CHECK_FAILED: checked refinement violated");Object.defineProperty(e,"code",{value:"refinement_violation",enumerable:true});throw Object.freeze(e);}return v;})('+emitExpr(expr.inner,depth+1)+')';
      case 'neg':return '_check(-('+emitExpr(expr.inner,depth+1)+'))';
      case 'trap':return '_trap(()=>('+emitExpr(expr.inner,depth+1)+'),'+JSON.stringify(expr.operandType)+(expr.mode?','+JSON.stringify(expr.mode):'')+')';
      case 'trapMethod':case 'trapOptionMethod':case 'trapBoolMethod':return '_trapMethod('+JSON.stringify(expr.name)+','+emitExpr(expr.receiver,depth+1)+','+(expr.kind==='trapBoolMethod'?'"bool"':expr.kind==='trapOptionMethod')+')';
      case 'floatNeg':return '(-('+emitExpr(expr.inner,depth+1)+'))';
      case 'floatBin':return '(('+emitExpr(expr.left,depth+1)+')'+expr.op+'('+emitExpr(expr.right,depth+1)+'))';
      case 'numericCompare':{
        // Abstract relational comparison of BigInt and Number is exact. Equality
        // uses both ordered comparisons, not Number(bigint) or JS loose equality.
        const op=expr.op==='=='?'a<=b&&a>=b':expr.op==='!='?'!(a<=b&&a>=b)':'a'+expr.op+'b';
        return '((a,b)=>('+op+'))('+emitExpr(expr.left,depth+1)+','+emitExpr(expr.right,depth+1)+')';
      }
      case 'not':return '!('+emitExpr(expr.inner,depth+1)+')';
      case 'binary':
        if(expr.op==='<<<'||expr.op==='>>>'||expr.op==='ashr'){
          const staticCount=expr.right.kind==='int'?BigInt(expr.right.value):
            expr.right.kind==='neg'&&expr.right.inner.kind==='int'?-BigInt(expr.right.inner.value):null;
          if(staticCount!==null&&(staticCount<0n||staticCount>63n))fail('E_SHIFT_DISTANCE: expected 0..63');
          const left=emitExpr(expr.left,depth+1),right=emitExpr(expr.right,depth+1);
          // Evaluate both operands once; validate before shifting, never mask counts.
          const shift=expr.op==='<<<'?'a<<b':expr.op==='ashr'?'a>>b':'BigInt.asUintN(64,a)>>b';
          return '((a,b)=>{_check(a);_check(b);if(b<0n||b>63n)throw new RangeError("E_GUEST_SHIFT_DISTANCE: expected 0..63");return BigInt.asIntN(64,'+shift+');})('+left+','+right+')';
        }
        // Evaluate operands once, left-to-right; do not expose engine-specific zero-divisor errors.
        if(expr.op==='/')return '((a,b)=>{_check(a);_check(b);if(b===0n)throw _arith("division_by_zero","ORES_I64_DIVISION_BY_ZERO: checked signed 64-bit division by zero");return _check(a/b);})(('+emitExpr(expr.left,depth+1)+'),('+emitExpr(expr.right,depth+1)+'))';
        if(expr.op==='%')return '_rem(('+emitExpr(expr.left,depth+1)+'),('+emitExpr(expr.right,depth+1)+'))';
        // Inline so programs without Integer.mod keep byte-identical output.
        if(expr.op==='mod')return '((a,b)=>{const r=_rem(a,b);return r<0n?_check(b>0n?r+b:r-b):r;})(('+emitExpr(expr.left,depth+1)+'),('+emitExpr(expr.right,depth+1)+'))';
        return '_check(('+emitExpr(expr.left,depth+1)+')'+expr.op+'('+emitExpr(expr.right,depth+1)+'))';
      case 'compare':return '(('+emitExpr(expr.left,depth+1)+')'+expr.op+'('+emitExpr(expr.right,depth+1)+'))';
      case 'stringCompare':case 'boolCompare':return '(('+emitExpr(expr.left,depth+1)+')'+
        (expr.op==='=='?'===':'!==')+'('+emitExpr(expr.right,depth+1)+'))';
      case 'symbolCompare': {
        const equal='_symboleq('+emitExpr(expr.left,depth+1)+','+
          emitExpr(expr.right,depth+1)+')';
        return expr.op==='=='?equal:'!('+equal+')';
      }
      case 'if':return '(('+emitExpr(expr.condition,depth+1)+')?('+
        emitExpr(expr.yes,depth+1)+'):('+emitExpr(expr.no,depth+1)+'))';
      case 'taskScope':return '('+emitExpr(expr.body,depth+1)+')';
      case 'taskDeferInt':return '(()=>{try{return '+emitExpr(expr.body,depth+1)+';}finally{_v'+expr.slot+'='+emitExpr(expr.value,depth+1)+';}})()';
      case 'taskSet':return '(()=>{_v'+expr.slot+'=_check('+emitExpr(expr.value,depth+1)+');return '+emitExpr(expr.body,depth+1)+';})()';
      case 'rootStdoutDefer':case 'taskDefer':return '(()=>{try{return '+emitExpr(expr.body,depth+1)+';}finally{_writeStdout(_stdout,'+JSON.stringify(expr.message)+');}})()';
      case 'stdoutSeq':return expr.message===''?emitExpr(expr.body,depth+1):'(()=>{_writeStdout(_stdout,'+JSON.stringify(expr.message)+');return '+emitExpr(expr.body,depth+1)+';})()';
      case 'seqVoidCall':
        return '(()=>{'+emitExpr(expr.call,depth+1)+';return '+
          emitExpr(expr.value,depth+1)+';})()';
      case 'receiverRepeat':
        return '(()=>{for(let _i=0;_i<'+expr.count+';_i++){'+emitExpr(expr.call,depth+1)+';}return '+emitExpr(expr.body,depth+1)+';})()';
      case 'selfField':return 'this.#value';
      case 'newClass':{
        if(!Object.hasOwn(expr,'initial'))return 'new _class'+expr.classIndex+'()';
        const init='new _class'+expr.classIndex+'('+expr.initial+'n)';
        if(!receivers)return init;
        if(!receivers.has(init))receivers.set(init,'_bound'+receivers.size);
        return '('+receivers.get(init)+'??='+init+')';
      }
      case 'selfCall':return 'this.#ores_method'+expr.methodIndex+'('+
        expr.args.map(x=>emitExpr(x,depth+1)).join(',')+')';
      case 'namedSelfCall': {
        const definitions=expr.args.map((arg,i)=>
          'const _selfArg'+i+'='+emitExpr(arg,depth+1)+';');
        const order=new Array(expr.args.length);
        expr.paramOrder.forEach((slot,i)=>{order[slot]='_selfArg'+i;});
        return '(()=>{'+definitions.join('')+'return this.#ores_method'+expr.methodIndex+
          '('+order.join(',')+');})()';
      }
      case 'methodCall': {
        const method=program.classes[expr.classIndex].methods[expr.methodIndex];
        return '('+emitExpr(expr.receiver,depth+1)+')['+JSON.stringify(method.name)+']('+
          expr.args.map(x=>emitExpr(x,depth+1)).join(',')+')';
      }
      case 'namedMethodCall': {
        const method=program.classes[expr.classIndex].methods[expr.methodIndex];
        const declarations=['const _receiver='+emitExpr(expr.receiver,depth+1)+';'];
        expr.args.forEach((arg,i)=>declarations.push(
          'const _namedMethod'+i+'='+emitExpr(arg,depth+1)+';'));
        const formal=new Array(expr.args.length);
        expr.paramOrder.forEach((slot,i)=>{formal[slot]='_namedMethod'+i;});
        return '(()=>{'+declarations.join('')+'return _receiver['+
          JSON.stringify(method.name)+']('+formal.join(',')+');})()';
      }
      case 'call': {
        const actuals=expr.args.map(x=>emitExpr(x,depth+1));
        const plan=wrapperPlans?.get(expr.target);
        if(plan)return emitProjectedCall(plan,actuals);
        return '_f'+expr.target+'('+hostArgs(actuals).join(',')+')';
      }
      case 'namedCall': {
        const declarations=expr.args.map((arg,i)=>
          'const _named'+i+'='+emitExpr(arg,depth+1)+';');
        const formal=new Array(expr.args.length);
        expr.paramOrder.forEach((slot,i)=>{formal[slot]='_named'+i;});
        return '(()=>{'+declarations.join('')+'return _f'+expr.target+'('+
          hostArgs(formal).join(',')+');})()';
      }
      case 'intrinsic': {
        const funcs={
          'Option.some':'_some','Option.none':'_none','Option.boolSome':'_boolSome','Option.boolNone':'_none','Option.boolUnwrap':'_boolOptionUnwrap',
          'Option.is_some':'_is_some','Option.unwrap_or':'_option_or','Option.unwrap':'_optionUnwrap','Result.unwrap':'_resultUnwrap','Option.expect':'_optionExpect','Result.expect':'_resultExpect',
          'Result.ok':'_ok','Result.err':'_err','Result.stringOk':'_stringOk','Result.stringErr':'_stringErr','Result.stringUnwrap':'_stringResultUnwrap',
          'Result.is_ok':'_is_ok','Result.unwrap_or':'_result_or',
          'Result.unwrap_err_or':'_error_or'
        };
        const target=funcs[expr.name];
        if(!target)fail('unsupported portable intrinsic');
        return target+'('+expr.args.map(x=>emitExpr(x,depth+1)).join(',')+')';
      }
      case 'adtMatch': {
        const check=({'trapResult':'_checkTrapResult','option<int>':'_checkoption','option<bool>':'_checkoptionbool','result<int,int>':'_checkresult','result<int,string>':'_checkstringresult'})[expr.adt];
        if(!check)fail('unsupported ADT match runtime type');
        const lines=['(()=>{const _subject='+emitExpr(expr.subject,depth+1)+';'+check+'(_subject);switch(_subject.kind){'];
        for(const arm of expr.arms){
          lines.push('case '+JSON.stringify(arm.tag)+':{');
          if(arm.slot!==null)lines.push('const _v'+arm.slot+'=_subject.value;');
          lines.push('return '+emitExpr(arm.body,depth+1)+';}');
        }
        lines.push('default:throw new TypeError("Oreslang ADT match illegal tag");}})()');
        return lines.join('');
      }
      case 'match': {
        if(expr.subjectType==='string'){
          const fallback=expr.arms.at(-1).value===null;
          const dfa=regexDispatch(expr.arms.filter(a=>a.value!==null).map(a=>a.value),expr.first,fallback,fail);
          const table='_rx'+regexTables.length;
          regexTables.push('const '+table+'='+JSON.stringify(dfa)+';');
          const lines=['(()=>{const input='+emitExpr(expr.subject,depth+1)+',t='+table+';let q=0;',
            'for(const ch of input){const cp=ch.codePointAt(0);let lo=0,hi=t.cuts.length;',
            'while(lo+1<hi){const mid=(lo+hi)>>>1;if(t.cuts[mid]<=cp)lo=mid;else hi=mid;}q=t.rows[q][lo];}',
            'switch(t.winners[q]){'];
          expr.arms.forEach((arm,i)=>lines.push('case '+i+':return '+emitExpr(arm.body,depth+1)+';'));
          return lines.join('')+'}})()';
        }
        // _subject is evaluated exactly once. A branch returns immediately,
        // so no fallthrough and unmatched arm expressions stay lazy.
        const lines=['(()=>{const _subject='+emitExpr(expr.subject,depth+1)+';switch(_subject){'];
        expr.arms.forEach(arm=>{
          if(arm.guardFalse)return; // already checked, never selected
          if(Array.isArray(arm.value)) {
            for(const value of arm.value)lines.push('case '+(typeof value==='boolean'?String(value):value+'n')+':');
          } else lines.push(arm.value===null?'default:':'case '+(typeof arm.value==='boolean'?String(arm.value):arm.value+'n')+':');
          lines.push('return '+emitExpr(arm.body,depth+1)+';');
        });
        lines.push('}})()');
        return lines.join('');
      }
      default: fail('unsupported codegen expression');
    }
  }
  const classMethods=(program.classes??[]).flatMap(cls=>cls.methods);
  function containsKind(value,kind){return !!value&&typeof value==='object'&&(value.kind===kind||Object.values(value).some(v=>containsKind(v,kind)));}
  const hasBoolTrap=containsKind(program,'trapBoolLocal')||containsKind(program,'trapBoolMethod')||containsKind(program,'trapBoolCapture')||containsTypedBoolTrap(program);
  function containsTypedBoolTrap(v){return !!v&&typeof v==='object'&&((v.kind==='trap'&&['bool','trapBoolResult'].includes(v.operandType))||Object.values(v).some(containsTypedBoolTrap));}
  function containsAdt(value,type){return !!value&&typeof value==='object'&&((value.kind==='adtMatch'&&value.adt===type)||Object.values(value).some(v=>containsAdt(v,type)));}
  function containsIntrinsic(value,name){return !!value&&typeof value==='object'&&((value.kind==='intrinsic'&&value.name===name)||Object.values(value).some(v=>containsIntrinsic(v,name)));}
  // Validated IR may inline the carrier rather than bind an Option<bool> local.
  const hasBoolOption=containsKind(program,'optionBoolLocal')||containsAdt(program,'option<bool>')||containsIntrinsic(program,'Option.boolSome')||containsIntrinsic(program,'Option.boolUnwrap');
  if(containsAdt(program,'option<bool>')||hasBoolTrap||program.functions.some(fn=>fn.returnType==='bool'||fn.paramTypes?.includes('bool'))||
     classMethods.some(method=>method.returnType==='bool'||method.paramTypes.includes('bool')))
    out.push('function _checkbool(v){if(typeof v!=="boolean")throw new TypeError("Oreslang bool required");return v;}');
  function usesSymbol(expr) {
    if(expr===null)return false;
    switch(expr.kind) {
      case 'symbol':return true;
      case 'closedNamedStage':return usesSymbol(expr.input);
      case 'newClass':return false;
      case 'methodCall':case 'namedMethodCall':
        return usesSymbol(expr.receiver)||expr.args.some(usesSymbol);
      case 'selfCall':case 'namedSelfCall':
        return expr.args.some(usesSymbol);
      case 'call':case 'namedCall':case 'intrinsic':return expr.args.some(usesSymbol);
      case 'binary':case 'floatBin':case 'compare':case 'boolCompare':case 'stringCompare':case 'numericCompare':case 'symbolCompare':
        return usesSymbol(expr.left)||usesSymbol(expr.right);
      case 'ordinaryLoop': {
        const visit=steps=>steps.some(st=>st.kind==='branch'?usesSymbol(st.condition)||visit(st.yes)||visit(st.no):st.kind==='loop'?usesSymbol(st.condition)||visit(st.steps):['break','continue','loopStdoutDefer'].includes(st.kind)?false:usesSymbol(st.init??st.value));
        return expr.states.some(st=>usesSymbol(st.init))||usesSymbol(expr.condition)||visit(expr.steps)||usesSymbol(expr.body);
      }
      case 'scalarWhileMany': {
        const visit=steps=>steps.some(s=>s.kind==='loop'?usesSymbol(s.condition)||visit(s.steps):s.kind==='loopExit'?usesSymbol(s.condition):usesSymbol(s.init??s.value));
        return expr.states.some(s=>usesSymbol(s.init))||usesSymbol(expr.condition)||visit(expr.steps)||usesSymbol(expr.body);
      }
      case 'scalarWhile':return [expr.init,expr.condition,expr.update,expr.body].some(usesSymbol);
      case 'if':return usesSymbol(expr.condition)||usesSymbol(expr.yes)||usesSymbol(expr.no);
      case 'tryCatch':return usesSymbol(expr.body)||usesSymbol(expr.handler);
      case 'seqVoidCall':return usesSymbol(expr.call)||usesSymbol(expr.value);
      case 'rootStdoutDefer':case 'stdoutSeq':case 'taskScope':case 'taskDefer':return usesSymbol(expr.body);
      case 'taskSet':case 'taskDeferInt':return usesSymbol(expr.value)||usesSymbol(expr.body);
      case 'ownedBoolLocal':case 'ownedIntLocal':case 'taskMutableLocal':case 'local':case 'floatLocal':case 'boolLocal':case 'stringLocal':case 'trapLocal':case 'trapOptionLocal':case 'trapBoolLocal':case 'optionBoolLocal':case 'optionLocal':case 'resultLocal':return usesSymbol(expr.init)||usesSymbol(expr.body);
      case 'trap':return usesSymbol(expr.inner);
      case 'trapMethod':case 'trapOptionMethod':case 'trapBoolMethod':return usesSymbol(expr.receiver);
      case 'i32Check':case 'refinementCheck':case 'neg':case 'floatNeg':case 'not':return usesSymbol(expr.inner);
      case 'match':case 'adtMatch':return usesSymbol(expr.subject)||
        expr.arms.some(arm=>usesSymbol(arm.body));
      default:return false;
    }
  }
  const hasSymbol=program.functions.some(fn=>fn.returnType==='symbol'||
    fn.paramTypes?.includes('symbol')||usesSymbol(fn.body))||
    (program.generators??[]).some(gen=>gen.yields.some(usesSymbol))||
    classMethods.some(method=>method.returnType==='symbol'||
      method.paramTypes.includes('symbol')||(method.body!==null&&usesSymbol(method.body)));
  if(hasSymbol) {
    out.push(
      'const _symbolBrand=new WeakSet();',
      'function _symbolKind(k,n){const x=Object.create(null);Object.defineProperty(x,"kind",{value:k,enumerable:true});Object.defineProperty(x,"name",{value:n,enumerable:true});Object.freeze(x);_symbolBrand.add(x);return x;}',
      'function _symbol(n){return _symbolKind("PROCESS",n);}',
      'function _checksymbol(v){if(!v||typeof v!=="object"||!_symbolBrand.has(v)||Object.getPrototypeOf(v)!==null||!Object.isFrozen(v))throw new TypeError("Oreslang Symbol required");return v;}',
      'function _symboleq(a,b){_checksymbol(a);_checksymbol(b);return a.kind===b.kind&&a.name===b.name;}',
      'function _wireName(n,stable){if(typeof n!=="string"||n.length>1024)throw new TypeError("Oreslang Symbol wire name budget");for(let i=0;i<n.length;i++){const u=n.charCodeAt(i);if(u>=55296&&u<=56319){const lo=n.charCodeAt(i+1);if(!(lo>=56320&&lo<=57343))throw new TypeError("Oreslang Symbol wire UTF-16");i++;}else if(u>=56320&&u<=57343)throw new TypeError("Oreslang Symbol wire UTF-16");}if(n.normalize("NFC")!==n)throw new TypeError("Oreslang Symbol wire requires NFC");const bytes=new TextEncoder().encode(n).length;if(bytes<1||bytes>256)throw new TypeError("Oreslang Symbol wire byte budget");for(const ch of n){const cp=ch.codePointAt(0);if(cp<32||(cp>=127&&cp<=159)||/[\\p{Cf}\\p{Zl}\\p{Zp}]/u.test(ch)||cp===1564||cp===8206||cp===8207||(cp>=8234&&cp<=8238)||(cp>=8294&&cp<=8297))throw new TypeError("Oreslang Symbol wire forbidden Unicode");}if(stable&&!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(n))throw new TypeError("Oreslang Symbol wire stable UUID");return n;}',
      'function _wireDecode(v,policy="trusted"){if(policy!=="trusted"&&policy!=="untrusted-core")throw new TypeError("Oreslang Symbol wire policy");if(!v||typeof v!=="object"||Array.isArray(v)||(Object.getPrototypeOf(v)!==Object.prototype&&Object.getPrototypeOf(v)!==null))throw new TypeError("Oreslang Symbol wire object");const keys=Reflect.ownKeys(v);if(keys.length!==2||!keys.includes("$symbol")||!keys.includes("name")||keys.some(k=>typeof k!=="string"))throw new TypeError("Oreslang Symbol wire shape");for(const k of ["$symbol","name"]){const d=Object.getOwnPropertyDescriptor(v,k);if(!d||!Object.hasOwn(d,"value")||!d.enumerable)throw new TypeError("Oreslang Symbol wire accessor/non-enumerable");}const kind=v.$symbol;if(kind!=="process"&&kind!=="stable")throw new TypeError("Oreslang Symbol wire kind");const name=_wireName(v.name,kind==="stable");if(policy==="untrusted-core"&&(kind!=="process"||!["ready","error","Symbol.iterator"].includes(name)))throw new TypeError("Oreslang Symbol wire denied");return _symbolKind(kind==="process"?"PROCESS":"STABLE",name);}',
      'function _wireEncode(v){const s=_checksymbol(v);const x=Object.create(null);Object.defineProperty(x,"$symbol",{value:s.kind==="PROCESS"?"process":"stable",enumerable:true});Object.defineProperty(x,"name",{value:s.name,enumerable:true});return Object.freeze(x);}',
      'const _symbolWireV1=Object.freeze({encode:_wireEncode,decode:_wireDecode});'
    );
  }
  // Intrinsics may be nested entirely within an int-returning function
  // without appearing in its public signature. Include helpers based on
  // both typed signatures and the entire already-validated expression DAG.
  function usesPortableRuntime(expr) {
    if(expr===null)return false;
    switch(expr.kind) {
      case 'intrinsic':case 'trap':case 'trapMethod':case 'trapOptionMethod':case 'trapBoolMethod':return true;
      case 'closedNamedStage':return usesPortableRuntime(expr.input);
      case 'newClass':return false;
      case 'methodCall':case 'namedMethodCall':
        return usesPortableRuntime(expr.receiver)||expr.args.some(usesPortableRuntime);
      case 'selfCall':case 'namedSelfCall':
        return expr.args.some(usesPortableRuntime);
      case 'call':case 'namedCall':return expr.args.some(usesPortableRuntime);
      case 'binary':case 'floatBin':case 'compare':case 'boolCompare':case 'stringCompare':case 'numericCompare':case 'symbolCompare':
        return usesPortableRuntime(expr.left)||usesPortableRuntime(expr.right);
      case 'ordinaryLoop': {
        const visit=steps=>steps.some(st=>st.kind==='branch'?usesPortableRuntime(st.condition)||visit(st.yes)||visit(st.no):st.kind==='loop'?usesPortableRuntime(st.condition)||visit(st.steps):['break','continue','loopStdoutDefer'].includes(st.kind)?false:usesPortableRuntime(st.init??st.value));
        return expr.states.some(st=>usesPortableRuntime(st.init))||usesPortableRuntime(expr.condition)||visit(expr.steps)||usesPortableRuntime(expr.body);
      }
      case 'scalarWhileMany': {
        const visit=steps=>steps.some(s=>s.kind==='loop'?usesPortableRuntime(s.condition)||visit(s.steps):s.kind==='loopExit'?usesPortableRuntime(s.condition):usesPortableRuntime(s.init??s.value));
        return expr.states.some(s=>usesPortableRuntime(s.init))||usesPortableRuntime(expr.condition)||visit(expr.steps)||usesPortableRuntime(expr.body);
      }
      case 'scalarWhile':return [expr.init,expr.condition,expr.update,expr.body].some(usesPortableRuntime);
      case 'if':return usesPortableRuntime(expr.condition)||
        usesPortableRuntime(expr.yes)||usesPortableRuntime(expr.no);
      case 'tryCatch':return usesPortableRuntime(expr.body)||usesPortableRuntime(expr.handler);
      case 'seqVoidCall':return usesPortableRuntime(expr.call)||usesPortableRuntime(expr.value);
      case 'rootStdoutDefer':case 'stdoutSeq':case 'taskScope':case 'taskDefer':return usesPortableRuntime(expr.body);
      case 'taskSet':case 'taskDeferInt':return usesPortableRuntime(expr.value)||usesPortableRuntime(expr.body);
      case 'ownedBoolLocal':case 'ownedIntLocal':case 'taskMutableLocal':case 'local':case 'floatLocal':case 'boolLocal':case 'stringLocal':case 'trapLocal':case 'trapOptionLocal':case 'trapBoolLocal':case 'optionBoolLocal':case 'optionLocal':case 'resultLocal':return usesPortableRuntime(expr.init)||usesPortableRuntime(expr.body);
      case 'i32Check':case 'refinementCheck':case 'neg':case 'floatNeg':case 'not':return usesPortableRuntime(expr.inner);
      case 'match':return usesPortableRuntime(expr.subject)||
        expr.arms.some(arm=>usesPortableRuntime(arm.body));
      case 'adtMatch':return true;
      default:return false;
    }
  }
  function containsCheckedUnwrap(value){
    return !!value&&typeof value==='object'&&((value.kind==='intrinsic'&&['Option.unwrap','Option.boolUnwrap','Result.unwrap','Result.stringUnwrap','Option.expect','Result.expect'].includes(value.name))||Object.values(value).some(containsCheckedUnwrap));
  }
  const hasCheckedUnwrap=containsCheckedUnwrap(program);
  if(program.functions.some(fn=>['option<int>','result<int,int>'].includes(fn.returnType)||
      fn.paramTypes?.some(t=>['option<int>','result<int,int>'].includes(t))||
      usesPortableRuntime(fn.body))||
     (program.generators??[]).some(gen=>gen.yields.some(usesPortableRuntime))||
     classMethods.some(method=>['option<int>','result<int,int>'].includes(method.returnType)||
      method.paramTypes.some(t=>['option<int>','result<int,int>'].includes(t))||
      (method.body!==null&&usesPortableRuntime(method.body)))) {
    out.push(
      ...(hasCheckedUnwrap?[
        'const _tagBrand=new WeakSet();',
        'function _tag(k,v){const x=Object.create(null);Object.defineProperty(x,"kind",{value:k,enumerable:true});Object.defineProperty(x,"value",{value:v,enumerable:true});_tagBrand.add(x);return Object.freeze(x);}'
      ]:['function _tag(k,v){const x=Object.create(null);Object.defineProperty(x,"kind",{value:k,enumerable:true});Object.defineProperty(x,"value",{value:v,enumerable:true});return Object.freeze(x);}']),
      (containsAdt(program,'option<bool>')||containsAdt(program,'result<int,string>'))?
        'function _checktag(x,types,checkPayload=_check){if(!x||typeof x!=="object"||Object.getPrototypeOf(x)!==null||!Object.isFrozen(x))throw new TypeError("Oreslang tagged value required");const keys=Reflect.ownKeys(x);if(keys.length!==2||!keys.includes("kind")||!keys.includes("value"))throw new TypeError("Oreslang tagged value shape required");const kd=Object.getOwnPropertyDescriptor(x,"kind"),vd=Object.getOwnPropertyDescriptor(x,"value");if(!kd||!vd||!Object.hasOwn(kd,"value")||!Object.hasOwn(vd,"value")||!kd.enumerable||!vd.enumerable||!types.includes(kd.value))throw new TypeError("Oreslang tagged value type required");if(kd.value==="None"){if(vd.value!==null)throw new TypeError("Oreslang None payload must be null");}else checkPayload(vd.value,kd.value);return x;}':
        'function _checktag(x,types){if(!x||typeof x!=="object"||Object.getPrototypeOf(x)!==null||!Object.isFrozen(x))throw new TypeError("Oreslang tagged value required");const keys=Reflect.ownKeys(x);if(keys.length!==2||!keys.includes("kind")||!keys.includes("value"))throw new TypeError("Oreslang tagged value shape required");const kd=Object.getOwnPropertyDescriptor(x,"kind"),vd=Object.getOwnPropertyDescriptor(x,"value");if(!kd||!vd||!Object.hasOwn(kd,"value")||!Object.hasOwn(vd,"value")||!kd.enumerable||!vd.enumerable||!types.includes(kd.value))throw new TypeError("Oreslang tagged value type required");if(kd.value==="None"){if(vd.value!==null)throw new TypeError("Oreslang None payload must be null");}else _check(vd.value);return x;}',
      'function _checkoption(v){return _checktag(v,["Some","None"]);}',
      ...(containsAdt(program,'option<bool>')?['function _checkoptionbool(v){return _checktag(v,["Some","None"],_checkbool);}']:[]),
      'function _checkresult(v){return _checktag(v,["Ok","Err"]);}',
      'function _some(v){return _tag("Some",_check(v));}',
      'function _none(){return _tag("None",null);}',
      ...(hasBoolOption?['function _boolSome(v){if(typeof v!=="boolean")throw new TypeError("bool required");return _tag("Some",v);}']:[]),
      'function _ok(v){return _tag("Ok",_check(v));}',
      'function _err(v){return _tag("Err",_check(v));}',
      'function _is_some(v){return _checkoption(v).kind==="Some";}',
      'function _is_ok(v){return _checkresult(v).kind==="Ok";}',
      'function _option_or(v,d){_check(d);const x=_checkoption(v);return x.kind==="Some"?x.value:d;}',
      'function _result_or(v,d){_check(d);const x=_checkresult(v);return x.kind==="Ok"?x.value:d;}',
      'function _error_or(v,d){_check(d);const x=_checkresult(v);return x.kind==="Err"?x.value:d;}',

    );
  }
  if((containsAdt(program,'result<int,string>')||program.functions.some(fn=>fn.returnType==='result<int,string>')||containsIntrinsic(program,'Result.stringOk')||containsIntrinsic(program,'Result.stringErr')||containsIntrinsic(program,'Result.stringUnwrap')))out.push(
    'function _stringOk(v){return _tag("Ok",_check(v));}',
    'function _stringErr(v){if(typeof v!=="string")throw new TypeError("typed Result string required");return _tag("Err",v);}',
    ...(containsAdt(program,'result<int,string>')?['function _checkstringresult(v){return _checktag(v,["Ok","Err"],(payload,tag)=>{if(tag==="Ok")_check(payload);else if(typeof payload!=="string")throw new TypeError("typed Result string required");});}']:[])
  );
  // Validated IR is bounded plain data. Emit private trap helpers only for
  // programs that actually use trap; keep ordinary ADT artifact overhead low.
  function containsTrap(value){
    if(!value||typeof value!=='object')return false;
    if(['trap','trapMethod','trapOptionMethod','trapBoolMethod'].includes(value.kind)||(value.kind==='intrinsic'&&['Option.unwrap','Option.boolUnwrap','Result.unwrap','Result.stringUnwrap','Option.expect','Result.expect'].includes(value.name))||(value.kind==='adtMatch'&&value.adt==='trapResult'))return true;
    return Object.values(value).some(containsTrap);
  }
  function containsGuestEffect(value){
    if(!value||typeof value!=='object')return false;
    return value.kind==='guestEffect'||Object.values(value).some(containsGuestEffect);
  }
  const hasGuestEffect=containsGuestEffect(program);
  if(hasGuestEffect)out.push(
    'const _ordinaryGuestBrand=new WeakSet();',
    'function _guestEffect(kind,message){const e=new Error(message);Object.defineProperty(e,"effect",{value:kind,enumerable:true});if(kind==="throw")_ordinaryGuestBrand.add(e);throw Object.freeze(e);}'
  );
  function containsCatch(value){return !!value&&typeof value==='object'&&(value.kind==='tryCatch'||Object.values(value).some(containsCatch));}
  function containsTypedThrow(value){return !!value&&typeof value==='object'&&(value.kind==='throwError'||Object.values(value).some(containsTypedThrow));}
  const hasErrorParameter=program.functions.some(fn=>fn.paramTypes?.includes('error'))||containsTypedThrow(program);
  if(containsTrap(program)||containsCatch(program)||hasErrorParameter)out.push('function _isOrdinaryGuest(e){return _arithmeticBrand.has(e)||(typeof _ordinaryGuestBrand!=="undefined"&&_ordinaryGuestBrand.has(e))||(typeof _checkedUnwrapBrand!=="undefined"&&_checkedUnwrapBrand.has(e))||(typeof _noneErrorBrand!=="undefined"&&_noneErrorBrand.has(e));}');
  if(hasErrorParameter)out.push('function _checkGuestError(e){if(!_isOrdinaryGuest(e))throw new TypeError("untrusted guest Error");return e;}');
  if(containsTrap(program))out.push(
      'const _trapBrand=new WeakSet(),_checkedUnwrapBrand=new WeakSet();',
      ...(hasCheckedUnwrap?[
      'function _unwrapFailure(name,message,original){const e=new Error(message,{cause:original});Object.defineProperty(e,"name",{value:name});_checkedUnwrapBrand.add(e);throw Object.freeze(e);}',
      'function _optionUnwrap(v){if(!_tagBrand.has(v))throw new TypeError("untrusted Option unwrap carrier");const x=_checkoption(v);if(x.kind==="Some")return x.value;return _unwrapFailure("OptionUnwrapError","cannot unwrap None",undefined);}',
      ...(hasBoolOption?['function _boolOptionUnwrap(v){if(!_tagBrand.has(v))throw new TypeError("untrusted bool Option");if(v.kind==="Some"&&typeof v.value==="boolean")return v.value;if(v.kind!=="None"||v.value!==null)throw new TypeError("invalid bool Option");return _unwrapFailure("OptionUnwrapError","cannot unwrap None",undefined);}']:[]),
      'function _resultUnwrap(v){if(!_tagBrand.has(v))throw new TypeError("untrusted Result unwrap carrier");const x=_checkresult(v);if(x.kind==="Ok")return x.value;return _unwrapFailure("ResultUnwrapError","cannot unwrap Err",x.value);}',
      ...((program.functions.some(fn=>fn.returnType==='result<int,string>')||containsIntrinsic(program,'Result.stringOk')||containsIntrinsic(program,'Result.stringErr')||containsIntrinsic(program,'Result.stringUnwrap'))?['function _stringResultUnwrap(v){if(!_tagBrand.has(v))throw new TypeError("untrusted Result unwrap carrier");if(v.kind==="Ok")return _check(v.value);if(v.kind!=="Err"||typeof v.value!=="string")throw new TypeError("invalid typed Result payload");return _unwrapFailure("ResultUnwrapError","cannot unwrap Err",v.value);}']:[]),
      'function _expectPanic(message,cause){if(typeof message!=="string")throw new TypeError("expect message must be string");const e=new Error(message,{cause});Object.defineProperty(e,"effect",{value:"panic",enumerable:true});throw Object.freeze(e);}',
      'function _optionExpect(v,message){if(!_tagBrand.has(v))throw new TypeError("untrusted Option expect carrier");if(typeof message!=="string")throw new TypeError("expect message must be string");const x=_checkoption(v);if(x.kind==="Some")return x.value;return _expectPanic(message,undefined);}',
      'function _resultExpect(v,message){if(!_tagBrand.has(v))throw new TypeError("untrusted Result expect carrier");if(typeof message!=="string")throw new TypeError("expect message must be string");const x=_checkresult(v);if(x.kind==="Ok")return x.value;return _expectPanic(message,x.value);}'
      ]:[]),
      'function _checkTrapResult(v){if(!_trapBrand.has(v))throw new TypeError("invalid trap Result");return v;}',
      "const _noneErrorBrand=new WeakSet();",
      "function _noneError(){const e=Object.freeze(Object.assign(Object.create(null),{name:\"OptionAbsentError\",message:\"optional success is absent\"}));_noneErrorBrand.add(e);return e;}",
      "function _trapResult(k,v){const r=_tag(k,v);_trapBrand.add(r);return r;}",
      "function _trap(thunk,t,mode){let v;try{v=thunk();}catch(e){if(!_isOrdinaryGuest(e))throw e;return _trapResult(\"Err\",e);}if(t===\"trapResult\"||t===\"trapOptionResult\"||t===\"trapBoolResult\"){if(!_trapBrand.has(v))throw new TypeError(\"invalid trap Result\");return v;}if(t===\"option<int>\"){const o=_checkoption(v);if(mode===\"normalize\")return o.kind===\"Some\"?_trapResult(\"Ok\",o.value):_trapResult(\"Err\",_noneError());return _trapResult(\"Ok\",o);}const r=t===\"int\"?_ok(v):t===\"bool\"?_tag(\"Ok\",_checkbool(v)):_checkresult(v);_trapBrand.add(r);return r;}",
      'function _trapMethod(m,result,option){if(!_trapBrand.has(result))throw new TypeError("invalid trap Result");if(m==="is_ok")return result.kind==="Ok";if(m==="is_err")return result.kind==="Err";if(m==="unwrap"&&result.kind==="Ok")return option==="bool"?_checkbool(result.value):option?_checkoption(result.value):_check(result.value);if(m==="unwrap"){const e=new Error("cannot unwrap Err",{cause:result.value});Object.defineProperty(e,"name",{value:"ResultUnwrapError"});_checkedUnwrapBrand.add(e);throw Object.freeze(e);}throw new TypeError("invalid trap Result method");}'
  );
  (program.classes??[]).forEach((cls,classIndex)=>{
    const local='_class'+classIndex;
    out.push('class '+local+' {','#oresBrand=1;');
    if(cls.finalInt)out.push('#value;',
      'constructor(..._args){if(new.target!=='+local+'||_args.length!==1)throw new TypeError("invalid final field constructor");this.#value=_check(_args[0]);Object.preventExtensions(this);}');
    else out.push(
      'constructor(..._args){if(new.target!=='+local+')throw new TypeError("unsupported class derivation");if(_args.length!==0)throw new TypeError("constructor arity mismatch");Object.preventExtensions(this);}');
    // Methods remain receiver-bound. Private entrypoints are not properties
    // that guest code can extract and invoke with an unrelated receiver.
    cls.methods.forEach((method,methodIndex)=>{
      out.push('#ores_method'+methodIndex+'(..._args){',
        'if(_args.length!=='+method.params.length+')throw new TypeError("method arity mismatch");');
      method.params.forEach((_,i)=>{
        const type=method.paramTypes[i];
        const check={int:'_check',bool:'_checkbool',symbol:'_checksymbol',
          'option<int>':'_checkoption','result<int,int>':'_checkresult'}[type];
        if(!check)fail('unsupported method parameter type');
        out.push('const _p'+i+'=_args['+i+'];'+check+'(_p'+i+');');
      });
      if(method.returnType==='void')out.push('return;');
      else{
        const check={int:'_check',bool:'_checkbool',symbol:'_checksymbol','option<int>':'_checkoption','result<int,int>':'_checkresult'}[method.returnType];
        if(!check)fail('unsupported method return type');
        out.push('return '+check+'('+emitExpr(method.body)+');');
      }
      out.push('}');
    });
    const families=new Map();
    cls.methods.forEach((method,methodIndex)=>{
      if(!method.pub)return;
      if(!families.has(method.name))families.set(method.name,[]);
      families.get(method.name).push(methodIndex);
    });
    for(const [name,indices] of families){
      out.push(JSON.stringify(name)+'(..._args){',
        'if(this===null||(typeof this!=="object"&&typeof this!=="function")||!(#oresBrand in this))throw new TypeError("invalid Oreslang receiver");',
        'switch(_args.length){');
      for(const methodIndex of indices){
        const method=cls.methods[methodIndex];
        out.push('case '+method.params.length+':return this.#ores_method'+methodIndex+'(..._args);');
      }
      out.push('default:throw new TypeError("method arity mismatch");','}','}');
    }
    out.push('}','Object.freeze('+local+'.prototype);','Object.freeze('+local+');');
  });
  (program.generators??[]).forEach((gen,i)=>{
    const params=gen.params.map((_,j)=>'_p'+j);
    out.push('function* _gbody'+i+'('+params.join(',')+'){');
    params.forEach(p=>out.push('_check('+p+');'));
    for(const yielded of gen.yields)
      out.push('yield _check('+emitExpr(yielded)+');');
    out.push('}');
    out.push('function _g'+i+'('+params.join(',')+'){');
    params.forEach(p=>out.push('_check('+p+');'));
    out.push('const _inner=_gbody'+i+'('+params.join(',')+');');
    out.push('let _closed=false,_failure=null;');
    out.push('const _iter=Object.create(null);');
    out.push('Object.defineProperty(_iter,"next",{value:function(..._args){if(_args.length!==0)throw new TypeError("Oreslang Iterator.next takes no arguments");if(_failure!==null)throw _failure;if(_closed)return Object.freeze({value:undefined,done:true});try{const _step=_inner.next();if(_step.done)_closed=true;return Object.freeze({value:_step.value,done:_step.done});}catch(_error){_closed=true;_failure=_error;throw _error;}},enumerable:true});');
    out.push('Object.defineProperty(_iter,"close",{value:function(..._args){if(_args.length!==0)throw new TypeError("Oreslang Iterator.close takes no arguments");if(_closed&&_failure===null)return;_closed=true;_failure=null;try{_inner.return();}catch(_error){_failure=_error;throw _error;}},enumerable:true});');
    out.push('Object.defineProperty(_iter,Symbol.iterator,{value:function(){return this;}});');
    out.push('return Object.freeze(_iter);');
    out.push('}');
  });
  if(program.functions.some(fn=>fn.returnType==='float'||fn.paramTypes?.includes('float')))
    out.push('function _checkfloat(v){if(typeof v!=="number")throw new TypeError("Atto binary64 Number required");return v;}');
  if(program.functions.some(fn=>fn.paramTypes?.includes('string')))
    out.push('function _checkstring(v){if(typeof v!=="string"||v.length>256||!v.isWellFormed()||new TextEncoder().encode(v).length>256)throw new TypeError("bounded Atto string required");return v;}');
  program.functions.forEach((fn,i)=>{
    const params=fn.params.map((_,j)=>'_p'+j);
    out.push('function _f'+i+'('+hostArgs(params).join(',')+'){');
    params.forEach((p,j)=>{
      const type=fn.paramTypes?.[j]??'int';
      const check={int:'_check',float:'_checkfloat',bool:'_checkbool',string:'_checkstring',symbol:'_checksymbol',error:'_checkGuestError',
        'option<int>':'_checkoption','result<int,int>':'_checkresult'}[type];
      if(!check)fail('unsupported portable parameter type');
      out.push(check+'('+p+');');
    });
    const insertion=out.length;
    receivers=new Map();
    const returnType=fn.returnType??'int';
    const check={int:'_check',float:'_checkfloat',bool:'_checkbool',symbol:'_checksymbol','option<int>':'_checkoption','result<int,int>':'_checkresult'}[returnType];
    // Private string Result has a separate checked representation; preserve it.
    if(kernels.has(i)){
      // Parameter checks above prevent WebAssembly's implicit modulo coercion.
      // Translate overflow through the original guest error brand, not a host trap.
      out.push('const [_result,_status]=_wasmKernel'+i+'(_p0,_p1);');
      const zeroOperation=fn.body.op==='/'?'division':'remainder';
      out.push('if(_status===2)throw _arith("division_by_zero","ORES_I64_DIVISION_BY_ZERO: checked signed 64-bit '+zeroOperation+' by zero");if(_status===1)_check(9223372036854775808n);if(_status!==0)throw new TypeError("E_WASM_KERNEL_STATUS");return _check(_result);');
    }
    else if(returnType==='void')out.push('return;');
    else if(check)out.push('return '+check+'('+emitExpr(fn.body)+');');
    else if(returnType==='string'&&fn.body.kind==='string')out.push('return '+emitExpr(fn.body)+';');
    else if(returnType==='result<int,string>'&&!fn.pub)out.push('return '+emitExpr(fn.body)+';');
    else fail('unsupported portable return type');
    if(receivers.size)out.splice(insertion,0,'let '+[...receivers.values()].join(',')+';');
    receivers=null;
    out.push('}');
  });
  let dispatcherNumber=0;
  function publicCallableGroups(module) {
    const result=new Map();
    const group=name=>{
      if(!result.has(name))result.set(name,{functions:[],generators:[]});
      return result.get(name);
    };
    program.functions.forEach((fn,i)=>{
      if(fn.module===module&&fn.pub)group(fn.name).functions.push(i);
    });
    (program.generators??[]).forEach((gen,i)=>{
      if(gen.module===module&&gen.pub)group(gen.name).generators.push(i);
    });
    return result;
  }
  function exportCallableGroup(group) {
    // One dispatcher owns the exported name across ordinary functions and
    // generators. Same-arity collisions were rejected during resolution.
    const name='_dispatch'+(dispatcherNumber++);
    out.push('function '+name+'(..._args){'+(hosted?'if(typeof _args[0]!=="function")throw new TypeError("explicit stdout capability required");':'')+'switch(_args.length){');
    for(const i of group.functions)
      out.push('case '+(program.functions[i].params.length+(hosted?1:0))+':return _f'+i+'(..._args);');
    for(const i of group.generators)
      out.push('case '+program.generators[i].params.length+':return _g'+i+'(..._args);');
    out.push('default:throw new TypeError("Oreslang overload arity mismatch");}}');
    return name;
  }
  program.modules.forEach((module,i)=>{
    out.push('const _module'+i+'=Object.create(null);');
    for(const [name,group] of publicCallableGroups(module)) {
      const callable=exportCallableGroup(group);
      out.push('Object.defineProperty(_module'+i+','+JSON.stringify(name)+',{value:'+callable+',enumerable:true,configurable:false,writable:false});');
    }
    out.push('Object.freeze(_module'+i+');');
    out.push('export { _module'+i+' as '+JSON.stringify(module)+' };');
  });
  for(const [name,group] of publicCallableGroups(null)) {
    out.push('export { '+exportCallableGroup(group)+' as '+JSON.stringify(name)+' };');
  }
  (program.classes??[]).forEach((cls,i)=>{
    if(cls.pub)out.push('export { _class'+i+' as '+JSON.stringify(cls.name)+' };');
  });
  if(hasSymbol)out.push('export { _symbolWireV1 as "@oreslang/symbol-wire-v1" };');
  return [...regexTables,...out].join('\n')+'\n';
}
// This is not ambient file importing. The browser compiler embeds only the
// exact .atto testing module owned by THIS backend. No runtime IO, dynamic
// source resolution, graph traversal or host-owned mocks enter the guest.
const TESTING_SCALAR_IMPORT_IDS = new Set([
  'std/testing_scalar', 'std/testing_scalar.atto',
  'atto.std/testing_scalar', 'atto.std/testing_scalar.atto'
]);
// Closed compiler-owned module import. No file lookup, source splice, host
// import or ordinary eager forwarding function. Until lexical alias scoping
// is expanded, all uses of a core module alias must be qualified calls.
function lowerCompilerOwnedBooleanImports(tokens){
  let i=0;
  const aliases=new Set();
  while(tokens[i]?.value==='import'&&tokens[i+1]?.value==='module'&&
        tokens[i+3]?.value==='from'&&tokens[i+4]?.kind==='str'&&
        isCoreBooleanUnit(tokens[i+4].value)){
    const alias=tokens[i+2],end=tokens[i+5];
    if(alias?.kind!=='id'||!isIdentifier(alias.value)||end?.value!==';'||
       aliases.has(alias.value)||aliases.size>=8||
       CLASS_METHOD_RESERVED.has(alias.value)||GENERATOR_RESERVED.has(alias.value)||
       isProtectedPreludeIdentity(alias.value)||coreBooleanIntrinsic(alias.value)||
       ['Integer','Symbol','main'].includes(alias.value)||alias.value.startsWith('__atto_'))
      fail('E_CORE_BOOL_IMPORT: invalid, reserved or duplicate module alias',alias);
    aliases.add(alias.value);i+=6;
  }
  if(!aliases.size)return {rootTokens:tokens,aliases};
  const rootTokens=tokens.slice(i);
  for(let j=0;j<rootTokens.length;j++){
    const t=rootTokens[j];
    if(t.kind==='id'&&aliases.has(t.value)){
      if(rootTokens[j-1]?.value==='.'||rootTokens[j+1]?.value!=='.'||
         rootTokens[j+2]?.kind!=='id'||!coreBooleanIntrinsic(rootTokens[j+2].value)||
         rootTokens[j+3]?.value!=='(')
        fail('E_CORE_BOOL_IMPORT: alias is reserved for qualified core Boolean calls',t);
    }
  }
  return {rootTokens,aliases};
}

function lowerCompilerOwnedTestingImports(tokens) {
  let i=0,declarations=0;
  const locals=new Map(),seenExports=new Set();
  const next=()=>tokens[i];
  const eat=v=>{if(next()?.value===v){i++;return true;}return false;};
  const requireToken=v=>{
    if(!eat(v))fail('E_STD_IMPORT: expected '+v,next());
  };
  const identifier=()=>{
    const t=next();
    if(t?.kind!=='id'||!isIdentifier(t.value))
      fail('E_STD_IMPORT: expected import function identifier',t);
    i++;
    return t.value;
  };
  // Only `import fnc ... from "<compiler-owned testing id>";` is lowered
  // here; every other import form keeps its existing fail-closed diagnostics.
  const isTestingImport=j=>{
    if(tokens[j]?.value!=='import'||tokens[j+1]?.value!=='fnc')return false;
    for(let k=j+2;k<tokens.length&&k<j+64;k++){
      if(tokens[k].value===';')return false;
      if(tokens[k].value==='from')return tokens[k+1]?.kind==='str'&&TESTING_SCALAR_IMPORT_IDS.has(tokens[k+1].value);
    }
    return false;
  };
  while(next()?.value==='import' && isTestingImport(i)) {
    const pos=next();
    if(++declarations>8)fail('E_STD_IMPORT: too many library import declarations',pos);
    i++;
    requireToken('fnc');
    const names=[];
    do {
      const exported=identifier();
      const local=eat('as')?identifier():exported;
      if(!TESTING_SCALAR_EXPORTS.includes(exported))
        fail('E_STD_IMPORT: unknown compiler-owned assertion '+exported,pos);
      if(locals.has(local)||seenExports.has(exported))
        fail('E_STD_IMPORT: duplicated or shadowed assertion import',pos);
      if(local.startsWith('__atto_'))
        fail('E_STD_IMPORT: reserved import alias',pos);
      locals.set(local,exported);
      seenExports.add(exported);
      names.push(local);
      if(names.length>TESTING_SCALAR_EXPORTS.length)
        fail('E_STD_IMPORT: import binding budget exceeded',pos);
    } while(eat(','));
    requireToken('from');
    const path=next();
    if(path?.kind!=='str'||!TESTING_SCALAR_IMPORT_IDS.has(path.value))
      fail('E_STD_IMPORT: unsupported compiler-owned library path',path);
    i++;requireToken(';');
  }
  return {rootTokens:declarations?tokens.slice(i):tokens,locals};
}
function bindCompilerOwnedTestingImports(parsed,locals) {
  if(!locals.size)return parsed;
  // Parse the embedded .atto source through the same parser as user code.
  // Its six public declarations remain separately owned in this compiler.
  const library=new Parser(tokenize(TESTING_SCALAR_SOURCE)).parse();
  if(library.modules.length||library.classes.length||library.generators.length||
      library.functions.length!==TESTING_SCALAR_EXPORTS.length||
      library.functions.some(f=>!f.pub||f.module!==null)||
      TESTING_SCALAR_EXPORTS.some(n=>!library.functions.some(f=>f.name===n)))
    fail('E_STD_IMPORT: compiler-owned library source contract mismatch');
  for(const [local,exported] of locals) {
    if(parsed.functions.some(f=>f.name===local)||
       parsed.generators.some(g=>g.name===local)||
       parsed.classes.some(c=>c.name===local)||parsed.modules.includes(local))
      fail('E_STD_IMPORT: imported name collides with local declaration '+local);
    const fn=library.functions.find(f=>f.name===exported);
    parsed.functions.push({...fn,name:local,pub:false});
  }
  if(parsed.functions.length>512)
    fail('E_STD_IMPORT: linked function budget exceeded');
  return parsed;
}

// Mixed profile: validate unused leading refinement declarations through the
// existing quantity checker. No alias use is erased; active refinement values
// require integrated nominal ADT/quantity typing and remain unsupported here.
function admitUnusedRefinementsBeforeCheckedUnwrap(tokens){
  if(!['type','declare'].includes(tokens[0]?.value)||
     !tokens.some((t,i)=>t.value==='|>'&&tokens[i+1]?.value==='match')||
     !tokens.some(t=>t.value==='trap!'||t.value==='trap'))return null;
  let end=0;const aliases=new Set();
  while(['type','declare'].includes(tokens[end]?.value)){
    const start=end;
    if(tokens[end].value==='declare')end++;
    if(tokens[end]?.value!=='type')fail('expected type after declare',tokens[end]);
    const name=tokens[end+1];
    if(name?.kind!=='id'||isProtectedPreludeIdentity(name.value)||
       GENERATOR_RESERVED.has(name.value)||name.value==='main'||aliases.has(name.value))
      fail('invalid or duplicate mixed-profile refinement',name);
    aliases.add(name.value);
    while(end<tokens.length&&tokens[end].value!==';'&&tokens[end].kind!=='eof')end++;
    if(tokens[end]?.value!==';'||end===start)fail('unterminated refinement declaration',tokens[end]);
    end++;
  }
  const remainder=tokens.slice(end);
  if(remainder.some(t=>t.kind==='id'&&aliases.has(t.value)))
    fail('active refinement use requires integrated ADT proof lowering',remainder[0]);
  const proof=lowerVerifiedQuantitySource([...tokens.slice(0,end),...tokenize('pub fnc main() -> int { return 0; }')],fail);
  if(proof===null)fail('unsupported refinement declaration',tokens[0]);
  validateProgramIRV2({schemaVersion:PROGRAM_IR_VERSION,dialect:PROGRAM_IR_DIALECT,integerModel:PROGRAM_IR_INT_MODEL,...proof});
  return remainder;
}

export function compileToProgramIRV2(source, options) {
  const sourceTokens=joinLibraryNames(joinModuleNames(tokenize(source,false,false,options?.stdout===true,true,true,true),fail));
  const transfers=new Set(sourceTokens.filter(t=>t.kind==='captureTake'));
  checkSession(sourceTokens,fail);
  const forwarded=lowerForwarding(sourceTokens,fail,name=>GENERATOR_RESERVED.has(name)||isProtectedPreludeIdentity(name));
  const tokens=lowerContextualScalar(forwarded,fail,GENERATOR_RESERVED,isProtectedPreludeIdentity,MAX_TOKENS);
  rejectExecutionDomains(tokens,fail,{inlineScalarTasks:true});
  rejectUnsupportedHttpActors(tokens,fail);
  rejectUnsupportedStaticSelect(tokens);
  rejectUnsupportedTrapEffect(tokens);
  const mixed=admitUnusedRefinementsBeforeCheckedUnwrap(tokens);
  // Preserve original user token locations and all original admission checks.
  // A selected implicit profile never falls back to ordinary lowering.
  const implicit=mixed===null&&requestsMeasurePrelude(tokens);
  const quantity=mixed===null?lowerVerifiedQuantitySource(
    implicit?[...tokenize(MEASURE_SOURCE).slice(0,-1),...tokens]:tokens,fail):null;
  if(implicit&&quantity===null)fail('E_VERIFY_UNSUPPORTED: measurement prelude requires typed quantity source',tokens[0]);
  if(quantity!==null&&transfers.size)fail('OWNERSHIP_BANG_BACKEND_UNSUPPORTED: take! outside a local plan');
  if(quantity!==null)return validateProgramIRV2({
    schemaVersion:PROGRAM_IR_VERSION,dialect:PROGRAM_IR_DIALECT,integerModel:PROGRAM_IR_INT_MODEL,...quantity
  });
  const core=lowerCompilerOwnedBooleanImports(mixed??tokens);
  const linked=lowerCompilerOwnedTestingImports(core.rootTokens);
  // Resolve the unit before inlining erases its layer. A scalar-only
  // implementation still belongs to std, even for unused imports.
  if(options?.freestandingCore&&linked.locals.size)
    fail('E_CORE_LAYER: freestanding core cannot import std/testing_scalar');
  const onWarning=options?.onWarning??(warning=>console.warn(
    'warning['+warning.code+']: '+warning.message+' at '+warning.line+':'+warning.column));
  const parser=new Parser(linked.rootTokens,core.aliases,onWarning,options?.trapOptionalV2===true);
  const parsed=bindCompilerOwnedTestingImports(parser.parse(),linked.locals);
  lowerScalarReceivers(parsed,fail,
    name=>GENERATOR_RESERVED.has(name)||CLASS_METHOD_RESERVED.has(name)||isProtectedPreludeIdentity(name));
  specializeLocalCalls(parsed,fail,parser.partialSlots??0,
    name=>GENERATOR_RESERVED.has(name)||CLASS_METHOD_RESERVED.has(name)||isProtectedPreludeIdentity(name),transfers);
  if(transfers.size)fail('OWNERSHIP_BANG_BACKEND_UNSUPPORTED: take! outside a local plan');
  const program=resolveProgram(parsed,options?.indexLocals);
  return validateProgramIRV2({
    schemaVersion:PROGRAM_IR_VERSION,
    dialect:PROGRAM_IR_DIALECT,
    integerModel:PROGRAM_IR_INT_MODEL,
    ...program
  },false,options?.stdout===true);
}
// Strict verification admits only the explicitly checked quantity frontend.
 // An unverified ordinary source path must never be used as a fallback.
export function compileVerifiedStrict(source) {
  const tokens=tokenize(source);
  checkSession(tokens,fail);
  rejectExecutionDomains(tokens,fail);
  rejectUnsupportedHttpActors(tokens,fail);
  rejectUnsupportedStaticSelect(tokens);
  rejectUnsupportedTrapEffect(tokens);
  const quantity=lowerVerifiedQuantitySource(tokens,fail,true);
  if(quantity===null)fail('E_VERIFY_UNSUPPORTED: strict profile requires typed quantity source',tokens[0]);
  return emitProgram(validateProgramIRV2({
    schemaVersion:PROGRAM_IR_VERSION,dialect:PROGRAM_IR_DIALECT,integerModel:PROGRAM_IR_INT_MODEL,...quantity
  },true));
}
export function compileProgramIRV2(ir, options) {
  return emitProgram(validateProgramIRV2(ir,false,options?.stdout===true),options);
}
export function compileProgramV2(source, options) {
  return emitProgram(compileToProgramIRV2(source,options),options);
}
// Source-only opt-in: validate ordinary IR before planning. No serialized
// optimization metadata or untrusted plan admission.
export function compileProjectedWrapperV1(source) {
  const ir=compileToProgramIRV2(source);
  return emitProgram(ir,undefined,projectedWrapperPlans(ir));
}
export function checkProgramV2(source) {
  compileProgramV2(source);
  return true;
}

// The current AttoLang scalar contract admits checked truncating division and
// named Integer.rem/mod, not raw percent syntax. Other program-v2 forms remain restricted.
// Keep this an explicit profile rather than silently changing legacy .ores
// syntax or treating a broader JS-only feature as verified Java/LLVM parity.
export function compileToAttoScalarIRV1(source, options) {
  const ir=compileToProgramIRV2(source,options);
  if(ir.sourceNamespace!==null||ir.modules.length||
     (ir.classes?.length??0)||(ir.generators?.length??0))
    fail('AttoLang scalar-v1 admits only root integer functions');
  const visit=expr=>{
    switch(expr.kind){
      case 'int':case 'bool':case 'param':case 'capture':return;
      // Both branches must pass profile admission even though only one executes.
      case 'if':visit(expr.condition);visit(expr.yes);visit(expr.no);return;
      case 'not':return visit(expr.inner);
      case 'compare':
        if(!['==','!=','<','<=','>','>='].includes(expr.op))
          fail('AttoLang scalar-v1 unsupported comparison '+expr.op);
        visit(expr.left);visit(expr.right);return;
      case 'boolCompare':
        if(!['==','!='].includes(expr.op))
          fail('AttoLang scalar-v1 unsupported Boolean comparison '+expr.op);
        visit(expr.left);visit(expr.right);return;
      case 'local':visit(expr.init);visit(expr.body);return;
      case 'i32Check':case 'refinementCheck':case 'neg':return visit(expr.inner);
      case 'binary':
        if(!['+','-','*','/','%','mod','^','&','|','<<<','>>>','ashr'].includes(expr.op))
          fail('AttoLang scalar-v1 removed or unsupported operator '+expr.op);
        visit(expr.left);visit(expr.right);return;
      case 'call':
        for(const arg of expr.args)visit(arg);
        return;
      default:fail('AttoLang scalar-v1 expression not yet supported: '+expr.kind);
    }
  };
  for(const fn of ir.functions){
    if(fn.kind!=='fnc'||(fn.returnType??'int')!=='int'||
       (fn.paramTypes??fn.params.map(()=>'int')).some(t=>t!=='int'))
      fail('AttoLang scalar-v1 admits only int fnc signatures');
    visit(fn.body);
  }
  return ir;
}
export function compileAttoScalarV1(source) {
  return compileProgramIRV2(compileToAttoScalarIRV1(source));
}
export function checkAttoScalarV1(source) {
  compileAttoScalarV1(source);
  return true;
}
