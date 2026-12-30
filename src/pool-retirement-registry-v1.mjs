// HOST_ONLY: single trusted serialized owner of every registered pool and its ledger.
// All admission must pass through this registry. No raw pool/ledger escapes.
// No scheduler, GC receipt, OS cancellation, or physical code-image claim.
import {IoBufferPool} from './actor-pooled-io-v1.mjs';
import {RetirementLedger} from './actor-retirement-ledger-v1.mjs';

export class PoolRetirementRegistryV1 {
  #ledger; #pools=new Map(); #closed=false; #retired=false;
  #maxPools; #maxStorage; #reserved=0;
  #physical=new Map(); #physicalCapacity; #physicalFailed=false;
  constructor({maxPools,maxStorageBytes,obligationLimit,ioByteLimit,physicalCapacity=0}){
    if(!Number.isSafeInteger(physicalCapacity)||physicalCapacity<0||physicalCapacity>4096)throw new RangeError('physical capacity');
    this.#physicalCapacity=physicalCapacity;
    if(!Number.isSafeInteger(maxPools)||maxPools<1||maxPools>4096||
       !Number.isSafeInteger(maxStorageBytes)||maxStorageBytes<1)
      throw new RangeError('registry bounds');
    this.#maxPools=maxPools;this.#maxStorage=maxStorageBytes;
    this.#ledger=new RetirementLedger(obligationLimit,ioByteLimit);
  }
  register(slots,extent){
    if(this.#closed)throw Error('registry closed');
    if(this.#pools.size===this.#maxPools)throw Error('registry full');
    if(!Number.isSafeInteger(slots)||slots<1||slots>4096||
       !Number.isSafeInteger(extent)||extent<1||
       extent>Math.floor((this.#maxStorage-this.#reserved)/slots))
      throw new RangeError('registry storage budget');
    const pool=new IoBufferPool(slots,extent), token=Object.freeze({});
    this.#pools.set(token,pool);this.#reserved+=slots*extent;
    return token;
  }
  beginHandler(){if(this.#closed)throw Error('registry closed');return this.#ledger.beginHandler()}
  finishHandler(token){this.#ledger.finishHandler(token)}
  launch(poolToken,handler,operation){
    if(this.#closed)throw Error('registry closed');
    const pool=this.#pools.get(poolToken);
    if(!pool)throw Error('foreign pool');
    return pool.launch(this.#ledger,handler,operation);
  }
  // Trusted host observation only. Object identity is never recycled,
  // even after a slot is freed. No guest authority or worker kill receipt.
  enrollPhysical(){
    if(this.#closed||this.#physicalFailed||this.#physical.size===this.#physicalCapacity)return null;
    const token=Object.freeze({});
    this.#physical.set(token,'live');return token;
  }
  cancelPhysical(token){
    if(this.#physicalFailed||this.#physical.get(token)!=='live')return false;
    this.#physical.set(token,'cancelled');return true;
  }
  settlePhysical(token){
    const phase=this.#physical.get(token);
    if(this.#physicalFailed||(phase!=='live'&&phase!=='cancelled'))return false;
    return this.#physical.delete(token);
  }
  quarantinePhysical(token){
    const phase=this.#physical.get(token);
    if(phase!=='live'&&phase!=='cancelled')return false;
    this.#physical.set(token,'quarantine');this.#physicalFailed=true;return true;
  }
  close(){
    if(this.#closed)return false;
    this.#closed=true;
    this.#ledger.close();
    for(const pool of this.#pools.values())pool.close();
    return true;
  }
  // Clean pools can be released incrementally. Retirement requires all pools
  // and the owned ledger to be drained. Unused registered pools are included.
  // A quarantined pool remains a terminal blocker; no recovery is promised.
  tryRetire(){
    if(!this.#closed)return false;
    if(this.#retired)return true;
    let clean=true;
    for(const pool of this.#pools.values())if(!pool.releaseStorage())clean=false;
    if(!clean||this.#physicalFailed||this.#physical.size!==0)return false;
    if(!this.#ledger.tryRetire())return false;
    this.#retired=true;return true;
  }
  snapshot(){
    const pools=[...this.#pools.values()].map(pool=>({...pool.drainStatus(),storageBytes:pool.storageBytes()}));
    const physical={capacity:this.#physicalCapacity,live:0,cancelled:0,quarantine:0,failed:this.#physicalFailed};
    for(const phase of this.#physical.values())physical[phase]++;
    return {physical,closed:this.#closed,retired:this.#retired,registered:pools.length,
      reservedBytes:this.#reserved,pools,ledger:this.#ledger.stats(),ioBytes:this.#ledger.ioBudget().used};
  }
}
