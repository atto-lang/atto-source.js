import assert from 'node:assert/strict';
import {create_execution_context} from '../src/unwind-context.mjs';

// Trusted host reference: cancellation while a recovery callback is suspended.
export async function recoveryCancellationMatrix(create, eq) {
  let cases=0, assertions=0;
  const check=(a,b)=>{eq(a,b);assertions++;};
  for(const kind of ['throw','raise']) for(const depth of [1,2,8])
    for(const mode of ['recover','delegate','panic','host-fatal']) {
      const c=create({tenant_id:'matrix',actor_id:1,generation:1});
      const initial=new Error('initial'), cancel=new Error('cancel'), failure=new Error('failure');
      const trace=[];
      for(let i=0;i<depth;i++){
        c.push_frame(i);
        c.register_defer(()=>{trace.push('defer:'+i);});
        c.register_recover(()=>{throw new Error('unexpected recovery');});
      }
      let release;
      const gate=new Promise(resolve=>{release=resolve;});
      c.register_susp_recover(async(_error,cursor)=>{
        trace.push('recovery:enter');
        await gate;
        trace.push('recovery:exit');
        if(mode==='delegate') return cursor.next();
        if(mode==='panic') c.signal_failure('panic',failure);
        if(mode==='host-fatal') throw failure;
        return c.recovered(42);
      });
      let publications=0;
      const pending=c.dispatch_failure_async(kind,initial).then(x=>{publications++;return x;});
      check(trace.join(','),'defer:'+(depth-1)+',recovery:enter');
      check(c.unwind_busy,true);
      check(c.request_cancel(cancel),true);
      check(c.request_cancel(new Error('duplicate')),false);
      await Promise.resolve();
      check(publications,0);
      release();
      const result=await pending;
      check(result.kind,'unhandled');
      const fatal=mode==='host-fatal';
      check(result.failure_kind,fatal?'host-fatal':'cancel');
      check(result.error,fatal?failure:cancel);
      check(result.suppressed.length,mode==='panic'||fatal?2:1);
      check(result.suppressed[0],initial);
      check(result.suppressed_kinds[0],kind);
      if(mode==='panic'||fatal){
        check(result.suppressed[1],fatal?cancel:failure);
        check(result.suppressed_kinds[1],fatal?'cancel':'panic');
      }
      check(result.suppressed_overflow,0);
      const expected=['defer:'+(depth-1),'recovery:enter','recovery:exit'];
      for(let i=depth-2;i>=0;i--)expected.push('defer:'+i);
      check(trace.join(','),expected.join(','));
      check(c.depth,0);check(c.unwind_busy,false);check(publications,1);
      c.retire();
      cases++;
    }
  // Noncancelled recovery remains a successful, typed decision.
  for(const kind of ['throw','raise']){
    const c=create({tenant_id:'matrix',actor_id:1,generation:1});
    c.push_frame(0);
    c.register_susp_recover(async()=>c.recovered(42));
    const r=await c.dispatch_failure_async(kind,new Error('initial'));
    check(r.kind,'recovered');check(r.value,42);check(c.depth,0);
    cases++;
  }
  return {cases,assertions};
}
const receipt=await recoveryCancellationMatrix(create_execution_context,assert.strictEqual);
assert.equal(receipt.cases,26);
console.log('RECOVERY_CANCELLATION_MATRIX_PASS',JSON.stringify(receipt));
