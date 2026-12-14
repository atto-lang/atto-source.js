// Explicit closed compiler profile, not general readch lowering.
// The three nominal checked outcomes are matched exhaustively. Payload is
// deliberately discarded by the wildcard; no error or EOF is stringified.
import {tokenizeCountedProfileSource,ProgramCompileError} from './program-v2.mjs';
export function compileHostedStdinMatchV1(source){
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
  w("over");w("on");w("Ok");p("(");w("Some");p("(");w("_");p(")");p(")");p("->");const record=status();p(",");
  w("on");w("Ok");p("(");w("None");p(")");p("->");const eof=status();p(",");
  w("on");w("Err");p("(");w("_");p(")");p("->");const error=status();
  w("end");p(";");p("}");if(tokens[at]?.kind!=="eof"||at!==tokens.length-1)fail();
  // Fresh per-instance phase; both exports are synchronous guest turns.
  return "export function instantiate(){let phase=0;return Object.freeze({begin(){if(phase!==0)throw Error('invalid phase');phase=1;return 1;},resume(tag){if(phase!==1||!Number.isInteger(tag)||tag<0||tag>2)throw Error('invalid resume');phase=2;return ["+[record,eof,error].join(",")+"][tag];}});}\n";
}
