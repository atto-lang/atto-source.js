// Trusted owner-side shutdown coordinator; not a guest intrinsic or an OS reactor.
// The event loop must remain responsive. A timeout cannot interrupt synchronous
// blocking callbacks; a late async callback retains physical ownership.
import {BufferedStdioHost} from './buffered-stdio-host.mjs';
const ok=Object.freeze({ok:true});
const fail=code=>Object.freeze({ok:false,code});
function receipt(){let resolve;const promise=new Promise(r=>{resolve=r;});return {promise,resolve};}
// Trusted launcher must authorize distinct physical sinks; this module does not authenticate them.
const unavailable=fail('METADATA_UNAVAILABLE');
const unbound=Object.freeze({ok:true,available:false});
const makeUnboundQueue=()=>Object.freeze({
  tryAdmitImmediate:()=>unavailable,
  admit:()=>Object.freeze({admitted:Promise.resolve(unavailable),delivered:Promise.resolve(unavailable),cancel:()=>false}),
  seal:()=>Promise.resolve(unbound),abort:()=>false,quiescence:Promise.resolve(ok),
  accounting:Object.freeze({acceptedRecords:0,acceptedBytes:0,pendingRecords:0,pendingBytes:0})
});
class OutputShutdown {
  #queues;#keys;#flushes;#unbound=null;#logical=receipt();#physical=receipt();#started=null;
  constructor(endpoints,quotas){
    for(const [i,endpoint] of endpoints.entries()){
      if(i===2&&endpoint===null)continue;
      if(!endpoint||typeof endpoint.write!=='function'||typeof endpoint.flush!=='function')
        throw new TypeError('trusted write and flush capabilities required');
    }
    if(!Array.isArray(quotas)||quotas.length>4)throw new TypeError('invalid quotas');
    this.#queues=endpoints.map(e=>e===null?(this.#unbound=makeUnboundQueue()):new BufferedStdioHost(e.write,...quotas));
    this.#keys=['stdout','stderr','stdmeta'].slice(0,endpoints.length);
    this.#flushes=endpoints.map(e=>e?.flush);
  }
  endpoint(i){return this.#queues[i];}
  get quiescence(){return this.#physical.promise;}
  shutdown(intended,timeoutMs=5000){
    if(!Number.isSafeInteger(intended)||intended<0||intended>255||
       !Number.isSafeInteger(timeoutMs)||timeoutMs<1||timeoutMs>60000)
      throw new RangeError('invalid shutdown policy');
    if(this.#started){
      if(this.#started.intended!==intended||this.#started.timeoutMs!==timeoutMs)
        throw new Error('shutdown policy already fixed');
      return this.#logical.promise;
    }
    this.#started={intended,timeoutMs};
    const deadline=performance.now()+timeoutMs;
    const queues=this.#queues,outcomes=queues.map(q=>q===this.#unbound?unbound:null);
    // Seal all synchronously, before any flush invocation or await.
    const closes=queues.map(q=>q.seal());
    let timer;
    const finish=(i,result)=>{
      if(outcomes[i]!==null)return;
      outcomes[i]=result;
      if(outcomes.every(x=>x!==null)){
        clearTimeout(timer);
        this.#logical.resolve(Object.freeze({exitCode:intended!==0?intended:outcomes.every(x=>x.ok)?0:74,
          ...Object.fromEntries(this.#keys.map((key,i)=>[key,outcomes[i]]))}));
      }
    };
    const expire=()=>{
      for(let i=0;i<queues.length;i++)if(outcomes[i]===null){
        finish(i,fail('SHUTDOWN_TIMEOUT'));
        queues[i].abort('SHUTDOWN_TIMEOUT');
      }
    };
    // Timer delivery can lag behind a monotonic deadline. Check it at
    // each continuation boundary, not merely when its timer callback runs.
    const expired=()=>{
      if(performance.now()<deadline)return false;
      expire();return true;
    };
    const onTimer=()=>{
      if(!expired())timer=setTimeout(onTimer,Math.max(1,Math.ceil(deadline-performance.now())));
    };
    timer=setTimeout(onTimer,timeoutMs);
    const work=queues.map(async(q,i)=>{
      if(q===this.#unbound)return;
      try {
        const drained=await closes[i];
        if(outcomes[i]!==null||expired())return;
        if(!drained.ok){finish(i,drained);return;}
        try {await this.#flushes[i]();if(!expired())finish(i,ok);}
        catch {if(!expired())finish(i,fail('FLUSH_FAILURE'));}
      } finally {
        await (q.quiescence??q.physicallyDrained);
      }
    });
    // Queue drain and host flush retirement are both necessary for reuse.
    Promise.all(work).then(()=>this.#physical.resolve(ok),()=>{
      for(let i=0;i<queues.length;i++)finish(i,fail('SHUTDOWN_INTERNAL_FAILURE'));
      this.#physical.resolve(fail('SHUTDOWN_INTERNAL_FAILURE'));
    });
    return this.#logical.promise;
  }
}

export class DualStdioShutdown {
  #owner;
  constructor(stdout,stderr,quotas=[]){this.#owner=new OutputShutdown([stdout,stderr],quotas);}
  get stdout(){return this.#owner.endpoint(0);}
  get stderr(){return this.#owner.endpoint(1);}
  get quiescence(){return this.#owner.quiescence;}
  shutdown(intended,timeoutMs=5000){return this.#owner.shutdown(intended,timeoutMs);}
}

// Host-only capability binding, not compiler name resolution or guest access.
export class TripleStdioShutdown {
  #owner;#stdio;#process;
  constructor(stdout,stderr,stdmeta=null,quotas=[]){
    if(stdmeta!==null&&(stdmeta===stdout||stdmeta===stderr||
       stdmeta?.write===stdout?.write||stdmeta?.write===stderr?.write))
      throw new TypeError('metadata must have a distinct authorized sink');
    this.#owner=new OutputShutdown([stdout,stderr,stdmeta],quotas);
    this.#stdio=Object.freeze({out:this.stdout,err:this.stderr,meta:this.stdmeta});
    this.#process=Object.freeze({stdout:this.stdout,stderr:this.stderr,stdmeta:this.stdmeta});
  }
  get stdout(){return this.#owner.endpoint(0);}
  get stderr(){return this.#owner.endpoint(1);}
  get stdmeta(){return this.#owner.endpoint(2);}
  get stdio(){return this.#stdio;}
  get process(){return this.#process;}
  get quiescence(){return this.#owner.quiescence;}
  shutdown(intended,timeoutMs=5000){return this.#owner.shutdown(intended,timeoutMs);}
}
