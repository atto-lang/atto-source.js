// Trusted descriptor-local UTF-8/LF framing. No guest authority or carrier blocking.
// The source must yield bounded Uint8Array chunks. Only one demand is accepted;
// one partially consumed chunk and one bounded record are retained.
const typedArrayLength=Object.getOwnPropertyDescriptor(Object.getPrototypeOf(Uint8Array.prototype),"length").get;
const typedArrayTag=Object.getOwnPropertyDescriptor(Object.getPrototypeOf(Uint8Array.prototype),Symbol.toStringTag).get;
export class StdinFrameError extends Error {
  constructor(code) { super(code); this.code=code; }
}
export class StdinLineProvider {
  #source; #buf; #used=0; #chunk=null; #offset=0; #limit; #chunkLimit;
  #busy=false; #eof=false; #failure=null;
  #closed=false; #closing=false; #closePromise=null; #closeResolve;
  #decoder=new TextDecoder("utf-8",{fatal:true,ignoreBOM:true});
  constructor(source,maxRecordBytes=65536,maxChunkBytes=65536) {
    if(!source||typeof source[Symbol.asyncIterator]!=="function"||
      !Number.isSafeInteger(maxRecordBytes)||maxRecordBytes<1||maxRecordBytes>65536||
      !Number.isSafeInteger(maxChunkBytes)||maxChunkBytes<1||maxChunkBytes>65536)
      throw new TypeError("invalid stdin source or limits");
    this.#source=source[Symbol.asyncIterator]();
    this.#limit=maxRecordBytes;this.#chunkLimit=maxChunkBytes;
    // Allow one extra CR only if it is removed by the immediately following LF.
    this.#buf=new Uint8Array(maxRecordBytes+1);
  }
  #record(lf) {
    let len=this.#used;
    if(lf&&len&&this.#buf[len-1]===13)len--;
    if(len>this.#limit)throw new StdinFrameError("RECORD_QUOTA");
    let value;
    try {value=this.#decoder.decode(this.#buf.subarray(0,len));}
    catch {throw new StdinFrameError("INVALID_UTF8");}
    this.#buf.fill(0,0,this.#used);this.#used=0;
    return value;
  }
  // The source is descriptor-owned. Closing never races iterator.return()
  // against an outstanding next(); a transport that never completes prevents
  // quiescence rather than reporting false physical retirement.
  #clear() {
    this.#buf.fill(0);this.#used=0;
    this.#chunk?.fill(0);this.#chunk=null;this.#offset=0;
  }
  close() {
    if(this.#closePromise)return this.#closePromise;
    this.#closePromise=new Promise(resolve=>{this.#closeResolve=resolve;});
    this.#closed=true;this.#clear();
    if(!this.#busy)this.#finishClose();
    return this.#closePromise;
  }
  #finishClose() {
    if(this.#closing)return;
    this.#closing=true;
    const source=this.#source;this.#source=null;
    Promise.resolve().then(()=>{
      const retire=source?.return;
      if(retire==null)return;
      if(typeof retire!=="function")throw new StdinFrameError("SOURCE_CLOSE_FAILURE");
      return Promise.resolve(retire.call(source)).then(result=>{
        if(result===null||(typeof result!=="object"&&typeof result!=="function")||result.done!==true)throw new StdinFrameError("SOURCE_CLOSE_FAILURE");
      });
    }).then(()=>this.#closeResolve(Object.freeze({ok:true})),
      ()=>this.#closeResolve(Object.freeze({ok:false,code:"SOURCE_CLOSE_FAILURE"})));
  }
  async read() {
    if(this.#closed)throw new StdinFrameError("REVOKED");
    if(this.#busy)throw new StdinFrameError("READ_BUSY");
    if(this.#failure)throw this.#failure;
    if(this.#eof)return null;
    this.#busy=true;
    try {
      for(;;) {
        if(this.#chunk!==null&&this.#offset<this.#chunk.length) {
          const byte=this.#chunk[this.#offset++];
          if(byte===10) {
            const record=this.#record(true);
            if(this.#offset===this.#chunk.length){this.#chunk=null;this.#offset=0;}
            return record;
          }
          if(this.#used===this.#buf.length||(this.#used===this.#limit&&byte!==13))
            throw new StdinFrameError("RECORD_QUOTA");
          this.#buf[this.#used++]=byte;
          continue;
        }
        this.#chunk=null;this.#offset=0;
        const next=await this.#source.next();
        const done=next.done;
        if(this.#closed)throw new StdinFrameError("REVOKED");
        if(done) {
          this.#eof=true;
          return this.#used?this.#record(false):null;
        }
        // Read the iterator result once and check the intrinsic length, not an
        // overridable property. Allocate the checked size even if a shared
        // backing buffer grows concurrently; set then fails closed if necessary.
        const chunk=next.value;
        if(this.#closed)throw new StdinFrameError("REVOKED");
        if(!(chunk instanceof Uint8Array)||typedArrayTag.call(chunk)!=="Uint8Array")throw new StdinFrameError("CHUNK_QUOTA_OR_TYPE");
        const length=typedArrayLength.call(chunk);
        if(length>this.#chunkLimit)throw new StdinFrameError("CHUNK_QUOTA_OR_TYPE");
        const snapshot=new Uint8Array(length);
        snapshot.set(chunk);
        this.#chunk=snapshot;
      }
    } catch (error) {
      this.#clear();
      if(this.#closed)throw new StdinFrameError("REVOKED");
      this.#failure=error instanceof StdinFrameError?error:new StdinFrameError("SOURCE_FAILURE");
      throw this.#failure;
    } finally {this.#busy=false;if(this.#closed)this.#finishClose();}
  }
}
