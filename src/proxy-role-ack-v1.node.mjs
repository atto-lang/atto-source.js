import {deriveSessionKeysV1} from './proxy-session-keys-v1.node.mjs';
import {ProxyAckEnvelopeVerifierV1} from './proxy-ack-envelope-v1.node.mjs';
// Trusted local role, never an inbound wire field; caller verifies handshake.
export function roleAckVerifierV1(exporter,context,local){
 if(local!=='initiator'&&local!=='responder')throw new TypeError('local role');
 const keys=deriveSessionKeysV1(exporter,context);
 try{return new ProxyAckEnvelopeVerifierV1(keys.session,local==='initiator'?keys.responderAck:keys.initiatorAck);}
 finally{keys.initiatorAck.fill(0);keys.responderAck.fill(0);}
}
