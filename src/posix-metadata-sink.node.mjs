// Node/POSIX trusted launcher adapter. The launcher supplies the authorized
// descriptor and retains its lifetime until host quiescence. Never discover or
// implicitly claim fd 3, never close this borrowed descriptor, never expose it
// to guest code. fstat is defense in depth, not an authorization decision.
import {fstatSync,write as fsWrite} from 'node:fs';
import {boundedUtf8Bytes} from './buffered-stdio-host.mjs';

// Internal host primitive, exported for deterministic short-write regression.
// Only positive accepted bytes advance the suffix; zero/error never spin.
export async function writeAllMetadataBytes(bytes,writeSome){
 if(!(bytes instanceof Uint8Array)||bytes.length>65536||typeof writeSome!=='function')throw new TypeError('bounded metadata bytes required');
 let offset=0;
 while(offset<bytes.length){
  const remaining=bytes.length-offset;
  const n=await writeSome(bytes,offset,remaining);
  if(!Number.isSafeInteger(n)||n<=0||n>remaining)throw Error('invalid metadata write progress');
  offset+=n;
 }
}
export function createPosixMetadataSink(fd){
 if(process.platform==='win32')throw new TypeError('POSIX metadata descriptor required');
 if(!Number.isSafeInteger(fd)||fd<3||fd>2147483647)throw new RangeError('explicit nonstandard metadata descriptor required');
 const info=fstatSync(fd,{bigint:true});
 if(!(info.isFile()||info.isFIFO()||info.isSocket()||info.isCharacterDevice()))throw new TypeError('unsupported metadata descriptor kind');
 // Reject detectable aliases of stdin/stdout/stderr. Distinct open handles
 // to the same file/terminal are conservatively rejected by this profile.
 for(const peer of [0,1,2]){
  let other;
  try{other=fstatSync(peer,{bigint:true});}catch(e){if(e?.code!=='EBADF')throw e;continue;}
  if(info.dev===other.dev&&info.ino===other.ino)throw new TypeError('metadata descriptor aliases standard stream');
 }
 let busy=false;
 return Object.freeze({
  async write(text){
   const size=boundedUtf8Bytes(text);
   if(size<0||size>65536)throw new RangeError('invalid or oversized metadata record');
   if(busy)throw Error('metadata descriptor already writing');
   busy=true;
   try{
    const bytes=Buffer.from(text,'utf8');
    await writeAllMetadataBytes(bytes,(buffer,offset,length)=>new Promise((resolve,reject)=>{
     fsWrite(fd,buffer,offset,length,null,(error,n)=>error?reject(error):resolve(n));
    }));
   }finally{busy=false;}
  },
  // Completion means host accepted bytes, not durable fsync.
  async flush(){if(busy)throw Error('metadata descriptor still writing');}
 });
}
