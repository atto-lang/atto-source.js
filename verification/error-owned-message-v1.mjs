// Standalone bounded reference. JS allocates objects; not zero-GC or compiler lowering.
const decoder=new TextDecoder('utf-8',{fatal:true,ignoreBOM:true});
const MAX=(1n<<64n)-1n;
export class OwnedErrors {
  #cells=Array.from({length:2},()=>({bytes:new Uint8Array(8),len:0,refs:0}));
  #roots=Array.from({length:4},()=>({token:null,gen:0n,cell:-1}));
  #index(t){if(t===null||t===undefined)return -1;return this.#roots.findIndex(r=>r.token===t);}
  #free(r){return Number.isInteger(r)&&r>=0&&r<4&&!this.#roots[r].token&&this.#roots[r].gen<MAX;}
  #publish(r,c){const t=Object.freeze({});const x=this.#roots[r];x.gen++;x.token=t;x.cell=c;return t;}
  allocate(r,msg){
    if(!this.#free(r)||!(msg instanceof Uint8Array)||msg.length>8)return null;
    // Copy first; validate the snapshot that will actually be stored.
    const copy=new Uint8Array(msg);try{decoder.decode(copy);}catch{return null;}
    const i=this.#cells.findIndex(c=>c.refs===0);if(i<0)return null;
    const t=this.#publish(r,i),c=this.#cells[i];c.bytes.set(copy);c.len=copy.length;c.refs=1;return t;
  }
  pin(t,r){const i=this.#index(t);if(i<0||!this.#free(r))return null;const c=this.#roots[i].cell;const out=this.#publish(r,c);this.#cells[c].refs++;return out;}
  read(t){const i=this.#index(t);if(i<0)return null;const c=this.#cells[this.#roots[i].cell];return c.bytes.slice(0,c.len);}
  #release(i){const r=this.#roots[i],c=this.#cells[r.cell];r.cell=-1;r.token=null;if(--c.refs===0){c.len=0;c.bytes.fill(0);}}
  release(t){const i=this.#index(t);if(i<0)return false;this.#release(i);return true;}
  settle(t,dst,cleanup){
    const src=this.#index(t);if(src<0||!this.#free(dst)||!Array.isArray(cleanup)||cleanup.length>4)return null;
    const plan=[];for(const x of cleanup){const i=this.#index(x);if(i<0||i===src||plan.includes(i))return null;plan.push(i);}
    const out=this.#publish(dst,this.#roots[src].cell);this.#roots[src].cell=-1;this.#roots[src].token=null;
    for(let j=plan.length-1;j>=0;j--)this.#release(plan[j]);return out;
  }
  zeroed(){return this.#cells.every(c=>c.refs===0&&c.len===0&&c.bytes.every(x=>x===0));}
}
