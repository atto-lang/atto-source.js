// Trusted host codec; a decoded identity is a designation, not authority.
// No guest binding or implicit activation. Browser/Node compatible.
const MAGIC = Uint8Array.of(0x4f, 0x41, 0x49, 0x44, 1);
const DOMAIN = new TextEncoder().encode('ORESLANG_ACTOR_ID_V1\0');
const MAX = 1024;
const encoder = new TextEncoder();
const decoder = new TextDecoder('utf-8', {fatal: true, ignoreBOM: true});
const fail = () => { throw new RangeError('invalid canonical OAID v1 identity'); };
function text(value, max) {
  if (typeof value !== 'string' || !value.length || value.length > max ||
      !value.isWellFormed() || value !== value.normalize('NFC') || /[\x00-\x1f\x7f]/.test(value)) fail();
  const bytes = encoder.encode(value);
  if (bytes.length > max) fail();
  return bytes;
}
function equal(a,b) { return a.length === b.length && a.every((v,i) => v === b[i]); }
export function encodeActorIdentity(id) {
  const out = new Uint8Array(MAX), view = new DataView(out.buffer);
  let pos = 0;
  function room(n) { if (n > MAX-pos) fail(); }
  function put(b) { room(b.length); out.set(b,pos); pos += b.length; }
  function byte(n) { room(1); out[pos++] = n; }
  function field(value,max) { const b=text(value,max); room(2+b.length); view.setUint16(pos,b.length); pos+=2; put(b); }
  function key(k,nested=false) {
    if (!k || typeof k !== 'object') fail();
    switch(k.kind) {
      case 'string': byte(1); field(k.value,256); break;
      case 'uuid': {
        const v=k.value;
        if(typeof v!=='string'||!/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(v))fail();
        byte(2); const hex=v.replaceAll('-','');
        for(let i=0;i<32;i+=2)byte(Number.parseInt(hex.slice(i,i+2),16)); break;
      }
      case 'u64': case 'i64': {
        const v=k.value, signed=k.kind==='i64';
        if(typeof v!=='bigint'||v<(signed?-(1n<<63n):0n)||v>=(signed?1n<<63n:1n<<64n))fail();
        byte(signed?4:3); room(8); view.setBigUint64(pos,BigInt.asUintN(64,v)); pos+=8; break;
      }
      case 'compound': {
        if(nested||!Array.isArray(k.items)||k.items.length<2||k.items.length>8)fail();
        byte(5); byte(k.items.length); for(const item of k.items)key(item,true); break;
      }
      default: fail();
    }
  }
  if(!id||typeof id!=='object')fail();
  put(MAGIC); field(id.tenant,128); field(id.namespace,128); field(id.actor_type,128); key(id.key);
  return out.slice(0,pos);
}
export function decodeActorIdentity(input) {
  if(!(input instanceof Uint8Array)||input.byteLength<5||input.byteLength>MAX)fail();
  const b=new Uint8Array(input), view=new DataView(b.buffer); let pos=0;
  function room(n){if(n>b.length-pos)fail();}
  function take(n){room(n);const v=b.subarray(pos,pos+n);pos+=n;return v;}
  function byte(){return take(1)[0];}
  function field(max){room(2);const n=view.getUint16(pos);pos+=2;if(!n||n>max)fail();const bytes=take(n);let v;try{v=decoder.decode(bytes)}catch{fail()}if(!equal(text(v,max),bytes))fail();return v;}
  function key(nested=false){switch(byte()){
    case 1:return {kind:'string',value:field(256)};
    case 2:{const h=Array.from(take(16),v=>v.toString(16).padStart(2,'0')).join('');return {kind:'uuid',value:[h.slice(0,8),h.slice(8,12),h.slice(12,16),h.slice(16,20),h.slice(20)].join('-')};}
    case 3:case 4:{const tag=b[pos-1];room(8);const value=tag===3?view.getBigUint64(pos):view.getBigInt64(pos);pos+=8;return {kind:tag===3?'u64':'i64',value};}
    case 5:{if(nested)fail();const n=byte();if(n<2||n>8)fail();return {kind:'compound',items:Array.from({length:n},()=>key(true))};}
    default:fail();
  }}
  if(!equal(take(5),MAGIC))fail();
  const id={tenant:field(128),namespace:field(128),actor_type:field(128),key:key()};
  if(pos!==b.length||!equal(encodeActorIdentity(id),b))fail();
  return id;
}
export async function digestActorIdentity(id) {
  const bytes=encodeActorIdentity(id), frame=new Uint8Array(DOMAIN.length+bytes.length);
  frame.set(DOMAIN);frame.set(bytes,DOMAIN.length);
  return new Uint8Array(await globalThis.crypto.subtle.digest('SHA-256',frame));
}
