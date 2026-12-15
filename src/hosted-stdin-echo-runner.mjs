// Trusted closed compiler-output echo runner. No ambient capabilities.
// Each guest turn returns before the host awaits a read or write admission.
// Payload is retained by the descriptor until dispatch, then transferred
// once into the bounded output queue; output delivery is a separate receipt.
import {StdinStreamContinuation} from './stdin-descriptor-broker.mjs';
export async function runHostedStdinEchoV1(guest,source,host,recordLimit=65536,chunkLimit=65536,deadline=5000){
  if(!guest||typeof guest.begin!=="function"||typeof guest.resumeRead!=="function"||typeof guest.resumeWrite!=="function"||
     !host||typeof host.shutdown!=="function"||typeof host.stdout?.tryAdmitImmediate!=="function"||typeof host.stdout?.admit!=="function")throw new TypeError("trusted guest and output host required");
  if(!Number.isSafeInteger(deadline)||deadline<1||deadline>60000)throw new RangeError("invalid deadline");
  const gate=new StdinStreamContinuation(source,recordLimit,chunkLimit);
  let exitCode=74,outcome=null,admissionFailure=null,retirement;
  try{
    if(guest.begin()!==1)throw Error("invalid read request");
    const read=gate.beginRead();if(!read.ok)throw Error("input reservation failed");
    if(!gate.retire(read.token)||!await read.wake||gate.wakeToken!==read.token)throw Error("invalid read wake");
    const d=gate.dispatch(read.token);if(d.state!=="ready")throw Error("invalid dispatch");
    const result=await d.result;
    outcome=result.ok?(result.value===null?"eof":"record"):"error";
    const tag=outcome==="record"?0:outcome==="eof"?1:2;
    const command=guest.resumeRead(tag,tag===0?result.value:null);
    if(tag===0){
      if(typeof command?.write!=="string"||command.write!==result.value)throw Error("invalid echo command");
      let admission=host.stdout.tryAdmitImmediate(command.write);
      if(admission===null)admission=await host.stdout.admit(command.write).admitted;
      admissionFailure=admission.ok?null:admission.code;
      exitCode=guest.resumeWrite(admission.ok?0:1);
    }else exitCode=command?.exitCode;
    if(!Number.isInteger(exitCode)||exitCode<0||exitCode>255)throw Error("invalid status");
  }catch(e){
    // Drain accepted prefix and retire input on internal guest failure.
    await Promise.all([gate.revoke(),host.shutdown(74,deadline)]);throw e;
  }
  const closing=gate.revoke();
  const output=await host.shutdown(exitCode,deadline);
  retirement=await closing;
  return Object.freeze({...output,exitCode:!retirement.ok&&output.exitCode===0?74:output.exitCode,outcome,admissionFailure,retirement});
}
