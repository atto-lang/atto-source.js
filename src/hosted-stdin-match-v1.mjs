// Explicit closed compiler profile, not general readch lowering.
// The three nominal checked outcomes are matched exhaustively. Payload is
// deliberately discarded by the wildcard; no error or EOF is stringified.
import {tokenizeCountedProfileSource,ProgramCompileError} from './program-v2.mjs';
export function compileHostedStdinMatchV1(source){return compileProfile(source,false);}
export function compileHostedStdinEchoV1(source){return compileProfile(source,true);}
function compileProfile(source,echo){
  if(typeof source!=="string"||new TextEncoder().encode(source).length>65536)throw new TypeError("source quota");
  const tokens=tokenizeCountedProfileSource(source);let at=0;
  const fail=()=>{throw new ProgramCompileError("E_HOSTED_STDIN_MATCH: closed checked stdin match required",tokens[at]);};
  const take=(kind,value)=>{const t=tokens[at];if(t?.kind!==kind||t.value!==value)fail();at++;};
  const w=x=>take("id",x),p=x=>take("sym",x);
  const status=()=>{const t=tokens[at++];if(t?.kind!=="int"||!/^[0-9]+(?:_[0-9]+)*$/.test(t.value))fail();const n=Number(t.value.replaceAll("_",""));if(!Number.isSafeInteger(n)||n>255)fail();return n;};
  w("pub");if(tokens[at]?.value==="susp")w("susp");else w("suspends");
  w("fnc");w("main");p("(");p(")");p(":");w("int");w("using");w("io");p(",");w("suspend");p("{");
  w("return");w("match");w("readch");
  if(tokens[at]?.value==="stdio"){w("stdio");p(".");w("in");}else{w("process");p(".");w("stdin");}
  w("over");w("on");w("Ok");p("(");w("Some");p("(");
  if(echo){p("->");w("item");}else w("_");
  p(")");p(")");p("->");
  let record,writeError;
  if(echo){
    w("match");w("writech");
    if(tokens[at]?.value==="stdio"){w("stdio");p(".");w("out");}else{w("process");p(".");w("stdout");}
    p(",");w("item");w("over");w("on");w("Ok");p("(");w("_");p(")");p("->");record=status();p(",");
    w("on");w("Err");p("(");w("_");p(")");p("->");writeError=status();w("end");
  }else record=status();
  p(",");
  w("on");w("Ok");p("(");w("None");p(")");p("->");const eof=status();p(",");
  w("on");w("Err");p("(");w("_");p(")");p("->");const error=status();
  w("end");p(";");p("}");if(tokens[at]?.kind!=="eof"||at!==tokens.length-1)fail();
  if(echo)return "export function instantiate(){let phase=0;return Object.freeze({begin(){if(phase!==0)throw Error('invalid phase');phase=1;return 1;},resumeRead(tag,payload){if(phase!==1||!Number.isInteger(tag)||tag<0||tag>2|| (tag===0?(typeof payload!=='string'||payload.length>65536):payload!==null))throw Error('invalid read resume');if(tag===0){phase=2;return {write:payload};}phase=3;return {exitCode:"+eof+"*(tag===1)+"+error+"*(tag===2)};},resumeWrite(tag){if(phase!==2||(tag!==0&&tag!==1))throw Error('invalid write resume');phase=3;return ["+record+","+writeError+"][tag];}});}\n";
  // Fresh per-instance phase; both exports are synchronous guest turns.
  return "export function instantiate(){let phase=0;return Object.freeze({begin(){if(phase!==0)throw Error('invalid phase');phase=1;return 1;},resume(tag){if(phase!==1||!Number.isInteger(tag)||tag<0||tag>2)throw Error('invalid resume');phase=2;return ["+[record,eof,error].join(",")+"][tag];}});}\n";
}
