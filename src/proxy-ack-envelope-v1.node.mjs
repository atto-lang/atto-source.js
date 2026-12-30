import {createHmac, timingSafeEqual} from 'node:crypto';
const DOMAIN=Buffer.from('ATTOACK1','ascii');
const SIZE=81;
const MAX=(1n<<64n)-1n;
const nonzero=b=>b.some(x=>x!==0);
const validU64=x=>typeof x==='bigint'&&x>=0n&&x<=MAX;
// Node host-only verifier. Trusted negotiation supplies unique session ID and
// dedicated secret. Caller must exclusively own ordinary Buffer through verify.
// Returns correlation metadata only, never a host handle or authorization to ACK.
export class ProxyAckEnvelopeVerifierV1 {
  #sid; #key;
  constructor(sid,key){
    if(!Buffer.isBuffer(sid)||sid.length!==16||!Buffer.isBuffer(key)||key.length!==32)throw new TypeError('ACK configuration');
    this.#sid=Buffer.from(sid);this.#key=Buffer.from(key);
    if(!nonzero(this.#sid)||!nonzero(this.#key))throw new RangeError('zero ACK configuration');
  }
  verify(frame,direction,id,incarnation,completed,acked){
    if(!Buffer.isBuffer(frame)||frame.length!==SIZE||(direction!==0&&direction!==1)||!validU64(id)||id===0n||!validU64(incarnation)||incarnation===0n||!validU64(completed)||!validU64(acked)||acked>completed)return null;
    if(!timingSafeEqual(frame.subarray(0,8),DOMAIN)||!timingSafeEqual(frame.subarray(8,24),this.#sid)||frame[24]!==direction||frame.readBigUInt64BE(25)!==id||frame.readBigUInt64BE(33)!==incarnation)return null;
    const mac=createHmac('sha256',this.#key).update(frame.subarray(0,49)).digest();
    if(!timingSafeEqual(mac,frame.subarray(49)))return null;
    const offset=frame.readBigUInt64BE(41);
    return offset>=acked&&offset<=completed?offset:null;
  }
}
