// Host-only composition of logical occurrence retirement and the existing root arena.
// Synchronous metadata and token allocations remain; no compiler or zero-GC claim.
import {ErrorRootArena} from './error-root-arena-v1.mjs';
const MAX=(1n<<64n)-1n;
const refused=e=>e instanceof Error && (e.message==='Exhausted'||e.message==='GenerationExhausted');
export class ErrorOccurrences {
  #arena; #entries=Array(4).fill(null);
  constructor(ceiling=MAX){this.#arena=new ErrorRootArena(4,16,ceiling);}
  #entry(token){return this.#entries.find(e=>e!==null&&e.token===token);}
  #lease(token){
    for(const e of this.#entries) if(e){const i=e.leases.indexOf(token);if(i>=0&&token!==null)return [e,i];}
    return null;
  }
  issue(payload,parent=null){
    if(typeof payload!=='bigint'||payload<0n||payload>MAX)return null;
    if(parent!==null){const e=this.#entry(parent);if(!e||!['pending','claimed'].includes(e.state))return null;}
    for(let i=0;i<4;i++)if(this.#entries[i]===null){
      const e={token:Object.freeze({}),index:i,parent,root:null,state:'pending',leases:Array(3).fill(null)};
      try{e.root=this.#arena.allocate(i*4,payload);}catch(err){if(refused(err))continue;throw err;}
      this.#entries[i]=e;return e.token;
    }
    return null;
  }
  pin(token){
    const e=this.#entry(token);if(!e||e.state==='retired')return null;
    for(let i=0;i<3;i++)if(e.leases[i]===null){
      try{e.leases[i]=this.#arena.pin(e.root,e.index*4+i+1);return e.leases[i];}
      catch(err){if(!refused(err))throw err;}
    }
    return null;
  }
  read(lease){return this.#lease(lease)?this.#arena.message(lease):null;}
  #collect(e){if(e.state==='retired'&&e.leases.every(x=>x===null))this.#entries[e.index]=null;}
  release(lease){const found=this.#lease(lease);if(!found)return false;const [e,i]=found;
    this.#arena.release(lease);e.leases[i]=null;this.#collect(e);return true;}
  claim(token){const e=this.#entry(token);if(!e||e.state!=='pending')return false;e.state='claimed';return true;}
  discharge(token,disposition){const e=this.#entry(token);if(!e||e.state!=='claimed'||disposition!==true)return false;e.state='discharged';return true;}
  retire(token){const e=this.#entry(token);if(!e||e.state!=='discharged'||this.#entries.some(c=>c&&c.parent===token))return false;
    this.#arena.release(e.root);e.root=null;e.state='retired';this.#collect(e);return true;}
  occupied(){return this.#entries.filter(e=>e!==null).length;}
  liveCells(){return this.#arena.liveCells();}
}
