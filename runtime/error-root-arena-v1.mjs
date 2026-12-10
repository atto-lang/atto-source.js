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
class ErrorRootArena {
  #domain=Symbol("arena");#cells;#roots;#ceiling;
  constructor(cells,roots,ceiling=MAX_U64) {
    if(!Number.isInteger(cells)||!Number.isInteger(roots)||cells<1||roots<1||cells>4096||roots>4096||typeof ceiling!=="bigint"||ceiling<1n||ceiling>MAX_U64) throw new RangeError("Capacity");
    this.#ceiling=ceiling;
    this.#cells=Array.from({length:cells},()=>({g:0n,refs:0,message:0n}));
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
    if(typeof message!=="bigint"||message<0n||message>MAX_U64) throw new Error("Message");
    const g=this.#destination(dst);
    const i=this.#cells.findIndex(c=>c.refs===0&&c.g<this.#ceiling);
    if(i<0) throw new Error("Exhausted");
    const c=this.#cells[i],cg=c.g+1n;
    const token=this.#publish(dst,g,i,cg);
    c.g=cg;c.refs=1;c.message=message;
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
    if(--c.refs===0)c.message=0n;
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
  message(token) { return this.#cells[this.#resolve(token)[1]].message; }
  sameIdentity(a,b) { const x=this.#resolve(a),y=this.#resolve(b);return x[1]===y[1]&&x[2]===y[2]; }
  liveCells() { return this.#cells.reduce((n,c)=>n+(c.refs>0?1:0),0); }
}
export { ErrorRootArena };
