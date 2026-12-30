// Synchronous fixed-capacity Error root arena candidate; not source compiler lowering.
// JS allocates tokens and host objects; no zero-GC or zero-allocation claim.
const MAX_U64=(1n<<64n)-1n;
const ISSUE=Symbol("Error root issuer");
let readToken;
class RootToken {
  #arena; #root; #generation;
  constructor(secret,arena,root,generation) {
    if(secret!==ISSUE) throw new TypeError("private root issuer");
    this.#arena=arena;this.#root=root;this.#generation=generation;
    Object.freeze(this);
  }
  static { readToken=t=>t!==null&&(typeof t==="object"||typeof t==="function")&&#arena in t ? [t.#arena,t.#root,t.#generation] : null; }
}
// Validate scalar UTF-8: reject overlong forms, surrogates, out-of-range
// scalars, stray continuation bytes and truncated sequences.
function validUtf8(bytes) {
  for(let i=0;i<bytes.length;) {
    const a=bytes[i++];
    if(a<0x80)continue;
    let n,lo=0x80,hi=0xbf;
    if(a>=0xc2&&a<=0xdf)n=1;
    else if(a>=0xe0&&a<=0xef){n=2;if(a===0xe0)lo=0xa0;if(a===0xed)hi=0x9f;}
    else if(a>=0xf0&&a<=0xf4){n=3;if(a===0xf0)lo=0x90;if(a===0xf4)hi=0x8f;}
    else return false;
    if(i+n>bytes.length||bytes[i]<lo||bytes[i]>hi)return false;
    i++;
    for(let j=1;j<n;j++,i++)if(bytes[i]<0x80||bytes[i]>0xbf)return false;
  }
  return true;
}
class ErrorRootArena {
  #domain=Symbol("arena");#cells;#roots;#ceiling;#messageCapacity;
  constructor(cells,roots,ceiling=MAX_U64,messageCapacity=null) {
    if(!Number.isInteger(cells)||!Number.isInteger(roots)||cells<1||roots<1||cells>4096||roots>4096||typeof ceiling!=="bigint"||ceiling<1n||ceiling>MAX_U64) throw new RangeError("Capacity");
    if(messageCapacity!==null&&(!Number.isInteger(messageCapacity)||messageCapacity<0||messageCapacity>4096||cells*messageCapacity>1048576))throw new RangeError("Capacity");
    this.#ceiling=ceiling;this.#messageCapacity=messageCapacity;
    this.#cells=Array.from({length:cells},()=>({g:0n,refs:0,message:0n,bytes:messageCapacity===null?null:new Uint8Array(messageCapacity)}));
    this.#roots=Array.from({length:roots},()=>({g:0n,cell:-1,cg:0n}));
  }
  #resolve(token) {
    const fields=readToken(token);
    if(!fields||fields[0]!==this.#domain) throw new Error("Foreign");
    const [,index,g]=fields,r=this.#roots[index];
    if(!r||r.g!==g||r.cell<0) throw new Error("Stale");
    const c=this.#cells[r.cell];
    if(c.g!==r.cg||c.refs===0) throw new Error("Stale");
    return [index,r.cell,r.cg];
  }
  #destination(index) {
    if(!Number.isInteger(index)||index<0||index>=this.#roots.length) throw new Error("Bounds");
    const r=this.#roots[index];
    if(r.cell>=0) throw new Error("Occupied");
    if(r.g===this.#ceiling) throw new Error("GenerationExhausted");
    return r.g+1n;
  }
  #publish(index,g,cell,cg) {
    // Allocate token before mutating any other state; allocation failures are
    // outside the modeled synchronous contract.
    const token=new RootToken(ISSUE,this.#domain,index,g);
    const r=this.#roots[index];r.g=g;r.cell=cell;r.cg=cg;
    return token;
  }
  allocate(dst,message) {
    let owned=null;
    if(this.#messageCapacity===null) {
      if(typeof message!=="bigint"||message<0n||message>MAX_U64) throw new Error("Message");
    } else {
      if(!(message instanceof Uint8Array))throw new Error("Message");
      if(message.byteLength>this.#messageCapacity)throw new Error("MessageTooLong");
      // Copy before validation/publication. Callers cannot mutate the
      // stored bytes through their input view or the returned message.
      owned=new Uint8Array(message);
      if(owned.length>this.#messageCapacity)throw new Error("MessageTooLong");
      if(!validUtf8(owned))throw new Error("InvalidUtf8");
    }
    const g=this.#destination(dst);
    const i=this.#cells.findIndex(c=>c.refs===0&&c.g<this.#ceiling);
    if(i<0) throw new Error("Exhausted");
    const c=this.#cells[i],cg=c.g+1n;
    const token=this.#publish(dst,g,i,cg);
    c.g=cg;c.refs=1;
    if(owned===null)c.message=message;
    else { c.bytes.set(owned);c.message=BigInt(owned.length); }
    return token;
  }
  transfer(token,dst) {
    const [src,i,cg]=this.#resolve(token),g=this.#destination(dst);
    const result=this.#publish(dst,g,i,cg);
    this.#roots[src].cell=-1;this.#roots[src].cg=0n;
    return result;
  }
  pin(token,dst) {
    const [,i,cg]=this.#resolve(token),g=this.#destination(dst),c=this.#cells[i];
    if(c.refs>=this.#roots.length) throw new Error("Exhausted");
    const result=this.#publish(dst,g,i,cg);
    c.refs++;
    return result;
  }
  #releaseValidated(src,i) {
    const c=this.#cells[i];
    this.#roots[src].cell=-1;this.#roots[src].cg=0n;
    if(--c.refs===0){c.message=0n;if(c.bytes!==null)c.bytes.fill(0);}
  }
  release(token) {
    const [src,i]=this.#resolve(token);
    this.#releaseValidated(src,i);
  }
  #cleanupPlan(cleanup,preserve=-1) {
    if(cleanup.length>this.#roots.length) throw new Error("Bounds");
    const plan=[];
    for(const token of cleanup) {
      const [src,i]=this.#resolve(token);
      if(src===preserve) throw new Error("PreservedRoot");
      if(plan.some(row=>row[0]===src)) throw new Error("DuplicateRoot");
      plan.push([src,i]);
    }
    return plan;
  }
  #applyCleanup(plan) {
    for(let i=plan.length-1;i>=0;i--) this.#releaseValidated(...plan[i]);
  }
  releaseScope(...cleanup) {
    const plan=this.#cleanupPlan(cleanup);
    this.#applyCleanup(plan);
  }
  settleExit(source,dst,...cleanup) {
    const [src,i,cg]=this.#resolve(source),g=this.#destination(dst);
    const plan=this.#cleanupPlan(cleanup,src);
    const result=this.#publish(dst,g,i,cg);
    this.#roots[src].cell=-1;this.#roots[src].cg=0n;
    this.#applyCleanup(plan);
    return result;
  }
  message(token) {
    const c=this.#cells[this.#resolve(token)[1]];
    return c.bytes===null?c.message:new Uint8Array(c.bytes.subarray(0,Number(c.message)));
  }
  sameIdentity(a,b) { const x=this.#resolve(a),y=this.#resolve(b);return x[1]===y[1]&&x[2]===y[2]; }
  liveCells() { return this.#cells.reduce((n,c)=>n+(c.refs>0?1:0),0); }
}
// Separate public constructor for the owned-message profile.
class OwnedErrorArena extends ErrorRootArena {
  constructor(cells,roots,messageCapacity,ceiling=MAX_U64) {
    if(messageCapacity===null||messageCapacity===undefined)throw new RangeError("Capacity");
    super(cells,roots,ceiling,messageCapacity);
  }
}
export { ErrorRootArena, OwnedErrorArena };
