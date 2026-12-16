import {create_phase_locked_interval} from './phase-locked-interval-host.mjs';
// Backend-owned JS host implementation for Atto std/time timer admission.
// This is NOT an Atto guest compiler intrinsic or a security capability.
// Positive i64 nanosecond values are represented as BigInt, never Number.
export const MAX_TIME_NS=(1n<<63n)-1n;
const NS_PER_MS=1000000n;
const HOST_TIMEOUT_LIMIT_MS=2147483647n;
export class StdTimeError extends Error {
  constructor(code) { super(code); this.name='StdTimeError'; this.code=code; }
}
function fail(code) { throw new StdTimeError(code); }
function duration(value) {
  if(typeof value!=='bigint')fail('DurationType');
  if(value<0n)fail('NegativeDuration');
  if(value>MAX_TIME_NS)fail('DurationOverflow');
  return value;
}
export function nanoseconds(value) { return duration(value); }
export function microseconds(value) { return scaled(value,1000n); }
export function milliseconds(value) { return scaled(value,1000000n); }
export function seconds(value) { return scaled(value,1000000000n); }
export function minutes(value) { return scaled(value,60000000000n); }
export function hours(value) { return scaled(value,3600000000000n); }
function scaled(value,scale) {
  duration(value);
  if(value>MAX_TIME_NS/scale)fail('DurationOverflow');
  return value*scale;
}
export function checked_add(a,b) {
  duration(a);duration(b);
  if(b>MAX_TIME_NS-a)fail('DurationOverflow');
  return a+b;
}
export function checked_sub(a,b) {
  duration(a);duration(b);
  if(b>a)fail('DurationUnderflow');
  return a-b;
}
export function checked_mul(a,factor) {
  duration(a);duration(factor);
  if(factor!==0n && a>MAX_TIME_NS/factor)fail('DurationOverflow');
  return a*factor;
}
function systemNowNs() {
  const ms=performance.now();
  if(!Number.isFinite(ms)||ms<0||!Number.isSafeInteger(Math.floor(ms*1e6)))
    fail('InvalidMonotonicClock');
  return BigInt(Math.floor(ms*1e6));
}
/**
 * Per-scheduler timer adapter. The host owns the clock, registration and
 * cancellation capability. Never expose the injected callbacks to guest code.
 * Zero delay still yields to the host event loop. This does not park a carrier.
 */
export class StdTimeRuntime {
  #now;#schedule;#cancel;#limit;#pending=0;
  constructor({now_ns=systemNowNs,schedule=setTimeout,cancel=clearTimeout,limit=64}={}) {
    if(typeof now_ns!=='function'||typeof schedule!=='function'||typeof cancel!=='function'||
       !Number.isInteger(limit)||limit<1||limit>4096) fail('InvalidTimerHost');
    this.#now=now_ns;this.#schedule=schedule;this.#cancel=cancel;this.#limit=limit;
  }
  get pending() { return this.#pending; }
  monotonic_now() {
    const now=this.#now();
    if(typeof now!=='bigint'||now<0n||now>MAX_TIME_NS)
      fail('InvalidMonotonicClock');
    return now;
  }
  sleep_ns(delay,{signal}={}) {
    duration(delay);
    const start=this.monotonic_now();
    if(delay>MAX_TIME_NS-start)fail('DeadlineOverflow');
    return this.#wait_until(start+delay,start,signal);
  }
  // Trusted host absolute deadline; past deadlines still yield one host event.
  sleep_until_ns(deadline,{signal}={}) {
    duration(deadline);
    return this.#wait_until(deadline,this.monotonic_now(),signal);
  }
  phase_locked_interval(period,{signal}={}) {
    return create_phase_locked_interval({
      period, signal, sample:()=>this.monotonic_now(),
      wait_until:(deadline,minimum)=>{
        const start=this.monotonic_now();
        if(start<minimum)fail('ClockWentBackwards');
        return this.#wait_until(deadline,start,signal,true);
      },
      next_release:phase_locked_next
    });
  }
  #wait_until(deadline,start,signal,with_receipt=false) {
    if(signal!==undefined &&
       (typeof AbortSignal!=='function'||!(signal instanceof AbortSignal)))
      fail('InvalidAbortSignal');
    if(this.#pending>=this.#limit)fail('TimerCapacityExceeded');
    this.#pending++;
    let last=start,timer=null,settled=false,armed=null;
    return new Promise((resolve,reject)=>{
      const finish=(error,receipt)=>{
        if(settled)return;
        settled=true;
        armed=null;
        if(timer!==null) {
          const current=timer;timer=null;
          try { this.#cancel(current); } catch(e) { error??=e; }
        }
        signal?.removeEventListener('abort',onAbort);
        this.#pending--;
        if(error)reject(error);else resolve(with_receipt?receipt:undefined);
      };
      const onAbort=()=>finish(new StdTimeError('TimerCancelled'));
      const arm=ms=>{
        if(settled)return;
        // Each physical registration has a fresh one-shot identity.
        const ticket={};armed=ticket;
        let returned=false;
        try {
          const handle=this.#schedule(()=>{
            if(settled||armed!==ticket)return;
            if(!returned) {
              finish(new StdTimeError('SynchronousTimerCallback'));
              return;
            }
            armed=null;
            timer=null;
            let now;
            try { now=this.monotonic_now(); }
            catch(e){finish(e);return;}
            if(settled)return;
            if(now<last){finish(new StdTimeError('ClockWentBackwards'));return;}
            last=now;
            if(now>=deadline){finish(undefined,now);return;}
            arm(nextWait(now));
          },ms);
          returned=true;
          timer=handle;
          if(settled){timer=null;this.#cancel(handle);}
        } catch(e){finish(e);}
      };
      const nextWait=now=>{
        const remaining=deadline-now;
        if(remaining<=0n)return 0;
        const ms=(remaining+NS_PER_MS-1n)/NS_PER_MS;
        return Number(ms>HOST_TIMEOUT_LIMIT_MS?HOST_TIMEOUT_LIMIT_MS:ms);
      };
      try {
        if(signal?.aborted){onAbort();return;}
        signal?.addEventListener('abort',onAbort,{once:true});
        if(signal?.aborted){onAbort();return;}
        // A zero-duration suspension must still have an event-loop boundary.
        arm(nextWait(start));
      } catch(e){finish(e);}
    });
  }
}


// Pure checked release arithmetic, aligned with the Java/LLVM/Forge host
// helpers. Cursor 0 denotes no publication; no timer registration, clock
// read, scheduler admission, or guest execution authority follows.
export function phase_locked_next(period, last, elapsed) {
  if ([period,last,elapsed].some(x=>typeof x!=='bigint'||x<0n||x>MAX_TIME_NS) ||
      period===0n || last===MAX_TIME_NS) return null;
  const next=last+1n, due=elapsed/period;
  const index=next>due?next:due;
  if(index===MAX_TIME_NS || index>MAX_TIME_NS/period) return null;
  const release=index*period;
  return {index,delay_ns:release>elapsed?release-elapsed:0n,skipped:index-next};
}
