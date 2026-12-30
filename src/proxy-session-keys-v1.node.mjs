import {createHmac} from 'node:crypto';
const nonzero=b=>b.some(x=>x!==0);
const mac=(key,msg)=>createHmac('sha256',key).update(msg).digest();
// Trusted authenticated-channel exporter and agreed context hash, not a handshake.
export function deriveSessionKeysV1(exporter,transcript){
  if(!Buffer.isBuffer(exporter)||!Buffer.isBuffer(transcript)||exporter.length!==32||transcript.length!==32||!nonzero(exporter)||!nonzero(transcript))throw new TypeError('session inputs');
  const prk=mac(transcript,exporter);
  try{
    const expand=label=>mac(prk,Buffer.concat([Buffer.from(label,'ascii'),Buffer.of(1)]));
    const session=Buffer.from(expand('ATTO-PROXY-V1/session-id').subarray(0,16));
    const initiatorAck=expand('ATTO-PROXY-V1/ack/initiator'),responderAck=expand('ATTO-PROXY-V1/ack/responder');
    if(!nonzero(session)||!nonzero(initiatorAck)||!nonzero(responderAck)||initiatorAck.equals(responderAck))throw new Error('degenerate keys');
    return {session,initiatorAck,responderAck};
  }finally{prk.fill(0);}
}
