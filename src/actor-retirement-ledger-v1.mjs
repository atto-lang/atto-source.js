// Trusted serialized host obligation ledger. Not a scheduler or OS I/O fence.
export class RetirementLedger {
  #live=new Map(); #closing=false; #retired=false; #limit; #byteLimit; #bytes=0;
  constructor(limit,byteLimit=Number.MAX_SAFE_INTEGER){
    if(!Number.isSafeInteger(limit)||limit<1||limit>4096)throw new RangeError('bounds');
    if(!Number.isSafeInteger(byteLimit)||byteLimit<0)throw new RangeError('byte bounds');
    this.#limit=limit;this.#byteLimit=byteLimit;
  }
  #add(stage,bytes=0){
    if(this.#retired)throw new Error('retired');
    if(this.#live.size===this.#limit)throw new Error('full');
    const token=Object.freeze({});this.#live.set(token,{stage,bytes});this.#bytes+=bytes;return token;
  }
  #require(token,stage){const entry=this.#live.get(token);if(entry?.stage!==stage)throw new Error('obligation');return entry;}
  // A scheduler must hold the dispatch/retirement exclusion while admitting work.
  beginHandler(){if(this.#closing)throw new Error('closing');return this.#add('handler');}
  // Serialized preflight: no user code may run between this and admission.
  checkIoAdmission(handler,bytes=0){
    this.#require(handler,'handler');
    if(!Number.isSafeInteger(bytes)||bytes<0)throw new RangeError('byte bounds');
    if(this.#live.size===this.#limit)throw new Error('full');
    if(bytes>this.#byteLimit-this.#bytes)throw new Error('byte full');
  }
  launchIo(handler,bytes=0){this.checkIoAdmission(handler,bytes);return this.#add('io',bytes);}
  ioBudget(){return {capacity:this.#byteLimit,used:this.#bytes,free:this.#byteLimit-this.#bytes};}
  #requireIo(token){const entry=this.#live.get(token);if(entry?.stage!=='io'&&entry?.stage!=='io_cancel_requested')throw new Error('obligation');return entry;}
  // Intent only: retain the obligation until physical completion.
  requestCancel(token){const entry=this.#requireIo(token);if(entry.stage==='io_cancel_requested')return false;entry.stage='io_cancel_requested';return true;}
  completeIo(token){this.#requireIo(token).stage='callback';}
  startCallback(token){this.#require(token,'callback').stage='handler';}
  finishHandler(token){const entry=this.#require(token,'handler');this.#live.delete(token);this.#bytes-=entry.bytes;}
  close(){this.#closing=true;}
  // Only the tracked obligation domain, not mailbox or physical quiescence.
  tryRetire(){if(!this.#closing||this.#live.size!==0)return false;this.#retired=true;return true;}
  stats(){let handlers=0,io=0,callbacks=0;for(const {stage} of this.#live.values()){
    if(stage==='handler')handlers++;else if(stage==='io'||stage==='io_cancel_requested')io++;else callbacks++;
  }return {handlers,io,callbacks,closing:this.#closing,retired:this.#retired};}
}
