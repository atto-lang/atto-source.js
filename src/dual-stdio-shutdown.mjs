// Trusted owner-side shutdown coordinator; not a guest intrinsic or an OS reactor.
// The event loop must remain responsive. A timeout cannot interrupt synchronous
// blocking callbacks; a late async callback retains physical ownership.
import {BufferedStdioHost} from './buffered-stdio-host.mjs';
const ok=Object.freeze({ok:true});
const fail=code=>Object.freeze({ok:false,code});
function receipt(){let resolve;const promise=new Promise(r=>{resolve=r;});return {promise,resolve};}
export class DualStdioShutdown {
  #out;#err;#flushes;#logical=receipt();#physical=receipt();#started=null;
  constructor(stdout,stderr,quotas=[]){
    for(const endpoint of [stdout,stderr]){
      if(!endpoint||typeof endpoint.write!=='function'||typeof endpoint.flush!=='function')
        throw new TypeError('trusted write and flush capabilities required');
    }
    if(!Array.isArray(quotas)||quotas.length>4)throw new TypeError('invalid quotas');
    this.#out=new BufferedStdioHost(stdout.write,...quotas);
    this.#err=new BufferedStdioHost(stderr.write,...quotas);
    this.#flushes=[stdout.flush,stderr.flush];
  }
  get stdout(){return this.#out;}
  get stderr(){return this.#err;}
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
    const queues=[this.#out,this.#err],outcomes=[null,null];
    // Seal both synchronously, before any flush invocation or await.
    const closes=queues.map(q=>q.seal());
    let timer;
    const finish=(i,result)=>{
      if(outcomes[i]!==null)return;
      outcomes[i]=result;
      if(outcomes.every(x=>x!==null)){
        clearTimeout(timer);
        const [stdout,stderr]=outcomes;
        this.#logical.resolve(Object.freeze({exitCode:intended!==0?intended:stdout.ok&&stderr.ok?0:74,stdout,stderr}));
      }
    };
    const expire=()=>{
      for(let i=0;i<2;i++)if(outcomes[i]===null){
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
      for(let i=0;i<2;i++)finish(i,fail('SHUTDOWN_INTERNAL_FAILURE'));
      this.#physical.resolve(fail('SHUTDOWN_INTERNAL_FAILURE'));
    });
    return this.#logical.promise;
  }
}
