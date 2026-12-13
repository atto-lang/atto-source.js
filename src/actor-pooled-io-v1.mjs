// Trusted serialized host pool. Operations and callbacks must stop accessing
// the buffer before settling; no retained aliases or transfer are permitted.
// This bounds preallocated payload storage, not JS object/Promise allocations.
export class IoBufferPool {
  #free; #capacity; #extent; #quarantined=0; #closed=false; #released=false;
  #retirementLedger; #mixedLedgers=false;
  constructor(slots,extent){
    if(!Number.isSafeInteger(slots)||slots<1||slots>4096||
       !Number.isSafeInteger(extent)||extent<1||extent>Math.floor(Number.MAX_SAFE_INTEGER/slots))throw new RangeError('pool bounds');
    this.#capacity=slots;this.#extent=extent;
    this.#free=Array.from({length:slots},()=>new Uint8Array(extent));
  }
  stats(){return {capacity:this.#capacity,extent:this.#extent,available:this.#released?this.#capacity:this.#free.length,quarantined:this.#quarantined};}
  // A closed pool can drain existing leases, but quarantine is not clean drainage.
  close(){this.#closed=true;}
  drainStatus(){const available=this.#released?this.#capacity:this.#free.length,leased=this.#capacity-available-this.#quarantined;
    return {capacity:this.#capacity,available,leased,quarantined:this.#quarantined,closed:this.#closed,drained:this.#closed&&leased===0&&this.#quarantined===0};
  }
  // Closed, clean drainage is stable. Drop pool-owned references, not a GC receipt.
  releaseStorage(){
    if(!this.drainStatus().drained)return false;
    this.#free.length=0;this.#released=true;return true;
  }
  storageBytes(){return this.#released?0:(this.#capacity-this.#quarantined)*this.#extent;}
  // Reuse across ledgers remains valid, but cannot establish exclusive retirement.
  // The caller must still supply all scheduler and physical retirement fences.
  tryRetireAfterStorageRelease(ledger){
    return this.#released&&!this.#mixedLedgers&&this.#retirementLedger!==undefined&&
      ledger===this.#retirementLedger&&ledger.tryRetire();
  }
  #release(buffer){
    // A detached buffer cannot safely be reissued. Quarantine it instead of
    // allocating a replacement or claiming the original capacity is available.
    if(buffer.byteLength!==this.#extent){this.#quarantined++;return;}
    buffer.fill(0);this.#free.push(buffer);
  }
  launch(ledger,handler,operation){
    if(typeof operation!=='function')throw new TypeError('operation');
    if(this.#closed)throw new Error('pool closed');
    if(!this.#free.length)throw new Error('pool full');
    let buffer=this.#free.pop();let ticket;
    try{ticket=ledger.launchIo(handler,this.#extent);}
    catch(error){this.#release(buffer);throw error;}
    // Bind only after successful admission. Mixed ownership is sticky; do not
    // retain a growing set of past ledgers or rebind after a mixed use.
    if(!this.#mixedLedgers){
      if(this.#retirementLedger===undefined)this.#retirementLedger=ledger;
      else if(this.#retirementLedger!==ledger){this.#mixedLedgers=true;this.#retirementLedger=undefined;}
    }
    let stage='running',outcome;
    const ready=(async()=>{
      await Promise.resolve();
      try{outcome={kind:'ok',value:await operation(buffer)};}
      catch(error){outcome={kind:'error',error};}
      ledger.completeIo(ticket);stage='callback';
    })();
    return Object.freeze({ready,requestCancel:()=>ledger.requestCancel(ticket),settle:async callback=>{
      if(typeof callback!=='function')throw new TypeError('callback');
      if(stage!=='callback')throw new Error('execution stage');
      stage='settling';ledger.startCallback(ticket);
      try{return await callback(buffer,outcome);}
      finally{
        // Physical slot becomes available before logical credit is refunded.
        this.#release(buffer);buffer=undefined;outcome=undefined;ledger.finishHandler(ticket);stage='settled';
      }
    }});
  }
}
