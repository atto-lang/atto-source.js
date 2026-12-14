// Explicit restricted hosted ESM profile; the general program-v2 compiler
// remains unchanged. Use its real lexer, not source rewriting or eval.
import {tokenizeCountedProfileSource,ProgramCompileError} from './program-v2.mjs';
import {validLocalString} from './program-ir-v2.mjs';
export function compileHostedDualStdioV1(source){return compileProfile(source,false);}
export function compileHostedTripleStdioV1(source){return compileProfile(source,true);}
function compileProfile(source,triple){
  const tokens=tokenizeCountedProfileSource(source);let at=0;
  const fail=()=>{throw new ProgramCompileError('E_HOSTED_DUAL_STDIO: closed literal main required',tokens[at]);};
  const take=(kind,value)=>{const t=tokens[at];if(t?.kind!==kind||t.value!==value)fail();at++;};
  const word=w=>take('id',w),punct=p=>take('sym',p);
  word('pub');word('fnc');word('main');punct('(');punct(')');punct(':');word('int');punct('{');
  let total=0;const records=[];
  while(tokens[at]?.kind==='id'&&['stdio','process'].includes(tokens[at].value)){
    const root=tokens[at++].value;punct('.');
    const endpoint=tokens[at];const allowed=root==='stdio'?['out','err']:['stdout','stderr'];
    if(triple)allowed.push(root==='stdio'?'meta':'stdmeta');
    if(endpoint?.kind!=='id'||!allowed.includes(endpoint.value))fail();
    at++;punct('.');word('write_line');punct('(');
    const literal=tokens[at++];if(literal?.kind!=='localString')fail();
    const record=literal.literal+'\n';
    if(!validLocalString(record)||records.length>=1024)fail();
    total+=new TextEncoder().encode(record).length;if(total>16384)fail();
    punct(')');punct(';');
    records.push([['stdout','stderr','stdmeta'][allowed.indexOf(endpoint.value)],record]);
  }
  if(records.length===0)fail();
  word('return');
  const n=tokens[at++];if(n?.kind!=='int'||! /^[0-9]{1,3}$/.test(n.value)||Number(n.value)>255)fail();
  punct(';');punct('}');if(tokens[at]?.kind!=='eof'||at!==tokens.length-1)fail();
  // A generated async host entry point models internal cooperative parking;
  // no suspension syntax is added to source. No ambient process access.
  // Trusted host owns both queues and the final flush disposition.
  const out=[
    'export async function main(host, deadline=5000){',
    'if(!host||typeof host.shutdown!=="function")throw new TypeError("trusted dual stdio host required");',
    'if(!Number.isSafeInteger(deadline)||deadline<1||deadline>60000)throw new RangeError("invalid shutdown deadline");',
    'for(const q of [host.stdout,host.stderr'+(triple?',host.stdmeta':'')+'])if(!q||typeof q.tryAdmitImmediate!=="function"||typeof q.admit!=="function")throw new TypeError("both descriptor capabilities required");',
    'let admissionFailure=null;',
    ...records.map(([fd,text])=>'{const q=host.'+fd+',text='+JSON.stringify(text)+';let result=q.tryAdmitImmediate(text);if(result===null)result=await q.admit(text).admitted;if(!result.ok){admissionFailure=result.code;return {...await host.shutdown(74,deadline),admissionFailure};}}'),
    'return {...await host.shutdown('+Number(n.value)+',deadline),admissionFailure};',
    '}'
  ];
  return out.join('\n')+'\n';
}
