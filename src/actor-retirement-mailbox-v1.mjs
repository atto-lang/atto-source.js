// Serialized trusted host composition, not a production scheduler or OS fence.
import {Mailbox} from './actor-adt-mailbox-v1.mjs';
import {RetirementLedger} from './actor-retirement-ledger-v1.mjs';

export class RetirementMailbox {
  #mailbox; #ledger; #limit;
  constructor(slots,bytes,obligations,ioBytes=Number.MAX_SAFE_INTEGER){
    this.#mailbox=new Mailbox(slots,bytes);
    this.#ledger=new RetirementLedger(obligations,ioBytes);this.#limit=obligations;
  }
  reserve(frame){return this.#mailbox.reserve(frame);}
  commit(ticket){this.#mailbox.commit(ticket);}
  rollback(ticket){this.#mailbox.rollback(ticket);}
  #sealIfDrained(){if(this.#mailbox.closedAndDrained())this.#ledger.close();}
  // A committed DATA record cannot disappear merely because handler credits
  // are exhausted. No user code runs between the two ledger operations.
  dispatch(){
    const m=this.#mailbox.stats();
    if(!m.queued){this.#sealIfDrained();return {kind:m.closed?'closed_drained':'open_empty'};}
    const s=this.#ledger.stats();
    if(s.handlers+s.io+s.callbacks===this.#limit)return {kind:'obligation_full'};
    // Ledger ingress stays open internally while accepted DATA is draining.
    // No caller can start an external handler except through this dispatch.
    const handler=this.#ledger.beginHandler();
    let message;
    try{message=this.#mailbox.poll();}catch(e){this.#ledger.finishHandler(handler);throw e;}
    if(message.kind!=='message'){this.#ledger.finishHandler(handler);throw new Error('dispatch invariant');}
    this.#sealIfDrained();return {kind:'message',value:message.value,handler};
  }
  checkIoAdmission(handler,bytes=0){this.#ledger.checkIoAdmission(handler,bytes);}
  launchIo(handler,bytes=0){return this.#ledger.launchIo(handler,bytes);}
  ioBudget(){return this.#ledger.ioBudget();}
  requestCancel(token){return this.#ledger.requestCancel(token);}
  completeIo(token){this.#ledger.completeIo(token);}
  startCallback(token){this.#ledger.startCallback(token);}
  finishHandler(token){this.#ledger.finishHandler(token);}
  close(){this.#mailbox.close();this.#sealIfDrained();}
  abort(){const count=this.#mailbox.abort();this.#sealIfDrained();return count;}
  tryRetire(){return this.#mailbox.closedAndDrained()&&this.#ledger.tryRetire();}
  stats(){return {mailbox:this.#mailbox.stats(),obligations:this.#ledger.stats()};}
}
