// Trusted host, closed mixed-scalar SoA. No arbitrary JS callbacks, raw
// buffer exposure, guest compiler lowering, or hostile-realm isolation.
const MIN_I64=-(1n<<63n), MAX_I64=(1n<<63n)-1n, MAX_U64=(1n<<64n)-1n;
const MAX_ROWS=256;
function checkI64(x) {
  if(typeof x!=="bigint"||x<MIN_I64||x>MAX_I64) throw new TypeError("invalid i64");
}
function checkBits(x) {
  if(typeof x!=="bigint"||x<0n||x>MAX_U64) throw new TypeError("invalid f64 bits");
}
function checkBool(x) { if(typeof x!=="boolean") throw new TypeError("invalid bool"); }
function checkIndex(n,limit) {
  if(!Number.isSafeInteger(n)||Object.is(n,-0)||n<0||n>=limit) throw new RangeError("index");
}
function checkName(name) {
  if(typeof name!=="string"||name.length===0||name.includes("\0")||
     new TextEncoder().encode(name).length>=64) throw new TypeError("invalid schema name");
}
const ROWS=new WeakMap(), LEASES=new WeakMap();
export class MixedOwnerV1 {
  #identity={};
  #nominal; #capacity; #generation=1n; #length=0;
  #ids; #enabled; #weight;
  #readers=0; #writer=false; #closed=false;
  constructor(nominal,capacity) {
    checkName(nominal);
    if(!Number.isSafeInteger(capacity)||capacity<1||capacity>MAX_ROWS) throw new RangeError("capacity");
    this.#nominal=nominal; this.#capacity=capacity;
    this.#ids=new BigInt64Array(capacity); this.#enabled=new Uint8Array(capacity);
    // Use integer bits, not JS Number, to preserve all binary64 payloads.
    this.#weight=new BigUint64Array(capacity);
  }
  #open(){if(this.#closed) throw new Error("closed owner");}
  #unborrowed(){if(this.#readers!==0||this.#writer) throw new Error("active lease");}
  #epoch(epoch){this.#open();if(epoch!==this.#generation) throw new Error("stale generation");}
  get generation(){this.#open();return this.#generation;}
  get length(){this.#open();return this.#length;}
  // Exact restricted schema is nominal, id:i64 mutable, enabled:bool
  // immutable, weight:f64 mutable, unexported. No supplied shape objects.
  validateEmpty(nominal,capacity,epoch){
    this.#epoch(epoch); this.#unborrowed();
    if(nominal!==this.#nominal||capacity!==this.#capacity||this.#length!==0)
      throw new Error("owner schema or capacity mismatch");
  }
  append(epoch,row,id,enabled,weightBits){
    this.#epoch(epoch); this.#unborrowed();
    checkIndex(row,this.#capacity);
    if(row!==this.#length) throw new RangeError("unexpected row");
    if(this.#generation===MAX_U64) throw new RangeError("generation exhausted");
    checkI64(id);checkBool(enabled);checkBits(weightBits);
    // Preflight even the opaque handle allocation before writing cells.
    const handle=Object.freeze({});
    const next=this.#generation+1n;
    ROWS.set(handle,{identity:this.#identity,row,epoch:next});
    this.#ids[row]=id;this.#enabled[row]=enabled?1:0;this.#weight[row]=weightBits;
    this.#length++;this.#generation=next;
    return handle;
  }
  row(index,epoch){
    this.#epoch(epoch);checkIndex(index,this.#length);
    const handle=Object.freeze({});
    ROWS.set(handle,{identity:this.#identity,row:index,epoch});
    return handle;
  }
  #row(handle,field){
    this.#open();checkIndex(field,3);
    const meta=ROWS.get(handle);
    if(!meta||meta.identity!==this.#identity) throw new Error("foreign row");
    this.#epoch(meta.epoch);checkIndex(meta.row,this.#length);
    return meta.row;
  }
  acquire(handle,field,write=false){
    if(typeof write!=="boolean") throw new TypeError("lease mode");
    const row=this.#row(handle,field);
    if(write&&field===1) throw new Error("immutable field");
    if(this.#writer||(write&&this.#readers!==0)) throw new Error("lease conflict");
    if(!write&&this.#readers===Number.MAX_SAFE_INTEGER) throw new RangeError("reader exhausted");
    const lease=Object.freeze({});
    LEASES.set(lease,{identity:this.#identity,row,field,write,epoch:this.#generation,active:true});
    if(write)this.#writer=true;else this.#readers++;
    return lease;
  }
  #lease(token){
    this.#open();const meta=LEASES.get(token);
    if(!meta||meta.identity!==this.#identity||!meta.active) throw new Error("invalid lease");
    this.#epoch(meta.epoch);return meta;
  }
  read(token){
    const {row,field}=this.#lease(token);
    if(field===0)return this.#ids[row];
    if(field===1)return this.#enabled[row]===1;
    return this.#weight[row];
  }
  write(token,value){
    const {row,field,write}=this.#lease(token);
    if(!write)throw new Error("read-only lease");
    if(field===0){checkI64(value);this.#ids[row]=value;}
    else if(field===2){checkBits(value);this.#weight[row]=value;}
    else throw new Error("immutable field");
  }
  release(token){
    const meta=this.#lease(token);meta.active=false;
    if(meta.write)this.#writer=false;else this.#readers--;
  }
  close(){
    this.#open();this.#unborrowed();
    this.#ids.fill(0n);this.#enabled.fill(0);this.#weight.fill(0n);
    this.#length=0;this.#closed=true;
  }
}
