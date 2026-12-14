import {StdinLineProvider} from './stdin-line-provider.mjs';
import {StdinLeaseHost} from './stdin-lease-host.mjs';

// Descriptor-owned async source. Authority and scheduler dispatch are external.
// A cancelled lease is distinct from permanent descriptor revocation.
export class StdinDescriptorBroker {
  #provider; #host; #retirement=null;
  constructor(source,maxRecordBytes=65536,maxChunkBytes=65536) {
    this.#provider=new StdinLineProvider(source,maxRecordBytes,maxChunkBytes);
    this.#host=new StdinLeaseHost(()=>this.#provider.read(),maxRecordBytes);
  }
  get accounting(){return this.#host.accounting;}
  claim(kind){return this.#host.claim(kind);}
  read(token){return this.#host.read(token);}
  cancel(token){return this.#host.cancel(token);}
  revoke(){
    if(!this.#retirement){
      const host=this.#host.revoke();
      const source=this.#provider.close();
      // Both the logical/physical lease and descriptor-owned source must retire.
      this.#retirement=Promise.all([host,source]).then(([,outcome])=>outcome);
    }
    return this.#retirement;
  }
}
