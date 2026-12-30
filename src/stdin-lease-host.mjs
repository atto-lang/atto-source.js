// Host-only descriptor-local stdin lease; not a guest API or a byte decoder.
export class StdinLeaseHost {
  // Trusted descriptor-local adapter. The provider returns one already-framed
  // UTF-16 JS string (strict UTF-8 encodable) or null for EOF.
  // Caller authenticates the endpoint grant; never reuse across tenants.
  #provider; #limit; #lease=null; #pending=null; #active=false;
  #staged=null; #eof=false; #failure=null; #revoked=false; #retired;
  constructor(provider,maxRecordBytes=65536){
    if(typeof provider!=="function"||!Number.isSafeInteger(maxRecordBytes)||maxRecordBytes<1||maxRecordBytes>65536)throw new TypeError("stdin provider or quota");
    this.#provider=provider;this.#limit=maxRecordBytes;
    let resolve;const promise=new Promise(r=>resolve=r);this.#retired={promise,resolve};
  }
  #error(code){return Object.freeze({ok:false,code});}
  #ok(value){return Object.freeze({ok:true,value});}
  #bytes(s){
    if(typeof s!=="string"||s.length>this.#limit)return -1;
    let bytes=0;
    for(let i=0;i<s.length;i++){
      const c=s.charCodeAt(i);
      if(c>=0xd800&&c<=0xdbff){
        if(++i>=s.length)return -1;
        const d=s.charCodeAt(i);if(d<0xdc00||d>0xdfff)return -1;bytes+=4;
      }else if(c>=0xdc00&&c<=0xdfff)return -1;
      else bytes+=c<0x80?1:c<0x800?2:3;
      if(bytes>this.#limit)return -1;
    }
    return bytes;
  }
  get accounting(){return Object.freeze({lease:Number(this.#lease!==null),pending:Number(this.#pending!==null),physical:Number(this.#active),stagedRecords:Number(this.#staged!==null),stagedBytes:this.#staged?.bytes??0});}
  get quiescence(){return this.#retired.promise;}
  claim(kind){
    if(kind!=="read"&&kind!=="stream")return this.#error("INVALID_KIND");
    if(this.#revoked)return this.#error("REVOKED");
    if(this.#lease)return this.#error("CONSUMER_BUSY");
    const token=Object.freeze(Object.create(null));this.#lease={token,kind};
    return Object.freeze({ok:true,token});
  }
  read(token){
    if(!this.#lease||this.#lease.token!==token)return Promise.resolve(this.#error("STALE_LEASE"));
    if(this.#pending)return Promise.resolve(this.#error("READ_BUSY"));
    let resolve;const promise=new Promise(r=>resolve=r);
    this.#pending={resolve};this.#pump();return promise;
  }
  // Trusted scheduler only: reserve without consuming until explicit release.
  reserve(token){
    if(!this.#lease||this.#lease.token!==token)return this.#error("STALE_LEASE");
    if(this.#pending)return this.#error("READ_BUSY");
    let resolve,notify;
    const result=new Promise(r=>resolve=r),ready=new Promise(r=>notify=r);
    this.#pending={resolve,notify,held:true};this.#pump();
    return Object.freeze({ok:true,result,ready});
  }
  release(token){
    if(!this.#lease||this.#lease.token!==token||!this.#pending?.held||
       !(this.#staged!==null||this.#failure||this.#eof))return false;
    this.#pending.held=false;this.#pump();return true;
  }
  // Owner-lane only: remove a demand without surrendering stream authority.
  cancelPending(token){
    if(!this.#lease||this.#lease.token!==token||this.#lease.kind!=="stream"||!this.#pending)return false;
    const pending=this.#pending;this.#pending=null;
    pending.notify?.(false);pending.resolve(this.#error("CANCELLED"));return true;
  }
  cancel(token){
    if(!this.#lease||this.#lease.token!==token)return false;
    const pending=this.#pending;this.#pending=null;this.#lease=null;
    pending?.notify?.(false);pending?.resolve(this.#error("CANCELLED"));return true;
  }
  revoke(){
    if(!this.#revoked){
      this.#revoked=true;this.#staged=null;this.#provider=null;
      const pending=this.#pending;this.#pending=null;this.#lease=null;
      pending?.notify?.(false);pending?.resolve(this.#error("REVOKED"));
      if(!this.#active)this.#retired.resolve(Object.freeze({ok:true}));
    }
    return this.#retired.promise;
  }
  #deliver(outcome,terminal=false){
    const pending=this.#pending;this.#pending=null;
    if(terminal||this.#lease.kind==="read")this.#lease=null;
    pending.resolve(outcome);
  }
  #pump(){
    if(this.#revoked||!this.#pending)return;
    if(this.#pending.held&&(this.#staged!==null||this.#failure||this.#eof)){this.#pending.notify(true);return;}
    if(this.#staged!==null){
      const value=this.#staged.value;this.#staged=null;this.#deliver(this.#ok(value));return;
    }
    if(this.#failure){this.#deliver(this.#failure,true);return;}
    if(this.#eof){this.#deliver(this.#ok(null),true);return;}
    if(this.#active)return;
    this.#active=true;
    // No guest callback or provider invocation occurs in the admission turn.
    Promise.resolve().then(()=>this.#revoked?null:this.#provider()).then(
      value=>this.#complete(value,false),()=>this.#complete(null,true));
  }
  #complete(value,failed){
    this.#active=false;
    if(this.#revoked){this.#retired.resolve(Object.freeze({ok:true}));return;}
    if(failed)this.#failure=this.#error("SOURCE_FAILURE");
    else if(value===null)this.#eof=true;
    else {
      const bytes=this.#bytes(value);
      if(bytes<0)this.#failure=this.#error("INVALID_OR_OVERSIZE_RECORD");
      else this.#staged={value,bytes};
    }
    // A completion belongs to the descriptor, not the cancelled lease.
    // Only a current demand may consume the staged record.
    this.#pump();
  }
}
