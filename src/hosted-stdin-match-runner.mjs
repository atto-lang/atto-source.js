// Restricted compiler-output runner; not an arbitrary guest sandbox.
// The trusted launcher supplies exactly one authorized source. Both guest
// turns return synchronously; no guest frame remains on the carrier at retire.
import {StdinStreamContinuation} from './stdin-descriptor-broker.mjs';
export async function runHostedStdinMatchV1(guest,source,recordLimit=65536,chunkLimit=65536){
  if(!guest||typeof guest.begin!=="function"||typeof guest.resume!=="function")throw new TypeError("trusted compiled guest required");
  const gate=new StdinStreamContinuation(source,recordLimit,chunkLimit);
  let exitCode=null,outcome=null,retirement;
  try{
    if(guest.begin()!==1)throw Error("invalid read request");
    const read=gate.beginRead();if(!read.ok)throw Error("input reservation failed");
    if(!gate.retire(read.token))throw Error("carrier retirement failed");
    if(!await read.wake||gate.wakeToken!==read.token)throw Error("read wake invalid");
    const dispatch=gate.dispatch(read.token);
    if(dispatch.state!=="ready")throw Error("read dispatch invalid");
    const result=await dispatch.result;
    outcome=result.ok?(result.value===null?"eof":"record"):"error";
    const tag=outcome==="record"?0:outcome==="eof"?1:2;
    exitCode=guest.resume(tag);
    if(!Number.isInteger(exitCode)||exitCode<0||exitCode>255)throw Error("invalid exit status");
  }finally{retirement=await gate.revoke();}
  return Object.freeze({exitCode:retirement.ok||exitCode!==0?exitCode:74,outcome,retirement});
}
