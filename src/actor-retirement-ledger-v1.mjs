// Trusted serialized host obligation ledger. Not a scheduler or OS I/O fence.
export class RetirementLedger {
  #live=new Map(); #closing=false; #retired=false; #limit;
  constructor(limit){
    if(!Number.isSafeInteger(limit)||limit<1||limit>4096)throw new RangeError('bounds');
    this.#limit=limit;
  }
  #add(stage){
    if(this.#retired)throw new Error('retired');
    if(this.#live.size===this.#limit)throw new Error('full');
    const token=Object.freeze({});this.#live.set(token,stage);return token;
  }
  #require(token,stage){if(this.#live.get(token)!==stage)throw new Error('obligation');}
  // A scheduler must hold the dispatch/retirement exclusion while admitting work.
  beginHandler(){if(this.#closing)throw new Error('closing');return this.#add('handler');}
  launchIo(handler){this.#require(handler,'handler');return this.#add('io');}
  #requireIo(token){const stage=this.#live.get(token);if(stage!=='io'&&stage!=='io_cancel_requested')throw new Error('obligation');return stage;}
  // Intent only: retain the obligation until physical completion.
  requestCancel(token){if(this.#requireIo(token)==='io_cancel_requested')return false;this.#live.set(token,'io_cancel_requested');return true;}
  completeIo(token){this.#requireIo(token);this.#live.set(token,'callback');}
  startCallback(token){this.#require(token,'callback');this.#live.set(token,'handler');}
  finishHandler(token){this.#require(token,'handler');this.#live.delete(token);}
  close(){this.#closing=true;}
  // Only the tracked obligation domain, not mailbox or physical quiescence.
  tryRetire(){if(!this.#closing||this.#live.size!==0)return false;this.#retired=true;return true;}
  stats(){let handlers=0,io=0,callbacks=0;for(const stage of this.#live.values()){
    if(stage==='handler')handlers++;else if(stage==='io'||stage==='io_cancel_requested')io++;else callbacks++;
  }return {handlers,io,callbacks,closing:this.#closing,retired:this.#retired};}
}
