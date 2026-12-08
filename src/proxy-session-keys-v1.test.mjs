import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {deriveSessionKeysV1 as derive} from './proxy-session-keys-v1.node.mjs';
test('canonical 256 vectors and context changes',()=>{
 const h=createHash('sha256');for(let i=0;i<256;i++){const e=Buffer.from(Array.from({length:32},(_,j)=>i+3*j)),c=Buffer.from(Array.from({length:32},(_,j)=>7*i+11*j+1));const k=derive(e,c);h.update(k.session).update(k.initiatorAck).update(k.responderAck);c[0]^=1;const o=derive(e,c);for(const key of Object.keys(k))assert.notDeepEqual(k[key],o[key]);}
 assert.equal(h.digest('hex'),'3cecec9b4cce4bbde73863756b06403f392354c19adb4a54978d96c32d919145');const nz=Buffer.alloc(32,1);for(const [e,c] of [[Buffer.alloc(32),nz],[nz,Buffer.alloc(32)],[Buffer.alloc(31),nz],[nz,null]])assert.throws(()=>derive(e,c));
});
