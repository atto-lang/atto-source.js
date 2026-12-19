import test from 'node:test';
import assert from 'node:assert/strict';
import {createHmac} from 'node:crypto';
import {deriveSessionKeysV1} from './proxy-session-keys-v1.node.mjs';
import {roleAckVerifierV1} from './proxy-role-ack-v1.node.mjs';
function envelope(s,k){const b=Buffer.alloc(81);b.write('ATTOACK1');s.copy(b,8);b.writeBigUInt64BE(1n,25);b.writeBigUInt64BE(1n,33);b.writeBigUInt64BE(3n,41);createHmac('sha256',k).update(b.subarray(0,49)).digest().copy(b,49);return b;}
test('role and context binding',()=>{
 for(let i=0;i<100;i++)for(const local of ['initiator','responder'])for(const c of [2,3]){
  const e=Buffer.alloc(32);e[0]=1;const context=Buffer.alloc(32);context[0]=c;
  const k=deriveSessionKeysV1(e,context),v=roleAckVerifierV1(e,context,local);
  const own=local==='initiator'?k.initiatorAck:k.responderAck,peer=local==='initiator'?k.responderAck:k.initiatorAck;
  context[0]^=1;const old=deriveSessionKeysV1(e,context),op=local==='initiator'?old.responderAck:old.initiatorAck;
  const check=f=>v.verify(f,0,1n,1n,3n,0n);
  assert.equal(check(envelope(k.session,own)),null);assert.equal(check(envelope(old.session,op)),null);assert.equal(check(envelope(k.session,op)),null);assert.equal(check(envelope(k.session,peer)),3n);
  assert.throws(()=>roleAckVerifierV1(e,context,'invalid'));assert.throws(()=>roleAckVerifierV1(Buffer.alloc(32),context,local));
 }
 console.log('400 role/context verifier cases PASS');
});
