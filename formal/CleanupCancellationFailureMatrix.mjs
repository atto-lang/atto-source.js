import assert from 'node:assert/strict';
import {create_execution_context} from '../src/unwind-context.mjs';

// Trusted host reference only, not guest/AOT or weak-memory qualification.
export async function cancellationMatrix(create, eq) {
  let cases=0, assertions=0;
  const check=(a,b)=>{eq(a,b); assertions++;};
  const kinds=['return','throw','raise','panic','cancel','host-fatal'];
  const effects=['ok','panic','host-fatal'];
  for(const initial of kinds) for(const inner of effects) for(const outer of effects) {
    const c=create({tenant_id:'test',actor_id:1,generation:1});
    const original=new Error('original'), cancellation=new Error('cancel'),
      duplicate=new Error('duplicate'), innerError=new Error('inner'), outerError=new Error('outer');
    const trace=[];
    let release;
    const gate=new Promise(resolve=>{release=resolve;});
    function effect(kind,error) {
      if(kind==='panic') c.signal_failure('panic',error);
      if(kind==='host-fatal') throw error;
    }
    c.push_frame(1);
    c.register_defer(()=>{trace.push('outer');effect(outer,outerError);});
    c.push_frame(2);
    c.register_susp_defer(async()=>{trace.push('enter');await gate;trace.push('exit');effect(inner,innerError);});
    let published=0;
    const result=(initial==='return'?c.return_frame_async(42):c.dispatch_failure_async(initial,original))
      .then(x=>{published++;return x;});
    check(c.unwind_busy,true);
    check(trace.join(','),'enter');
    check(c.request_cancel(cancellation),initial!=='cancel');
    check(c.request_cancel(duplicate),false);
    await Promise.resolve();
    check(published,0);
    check(trace.join(','),'enter');
    check(c.unwind_busy,true);
    release();
    const actual=await result;
    // Independent reference: stable highest rank, demoted errors appended in event order.
    const history=[];
    if(initial!=='return') history.push({kind:initial,error:original});
    if(initial!=='cancel') history.push({kind:'cancel',error:cancellation});
    if(inner!=='ok') history.push({kind:inner,error:innerError});
    if(outer!=='ok') history.push({kind:outer,error:outerError});
    const primary=history.reduce((a,b)=>kinds.indexOf(b.kind)>kinds.indexOf(a.kind)?b:a);
    // The suppression order is the order in which a failure loses primary status.
    const suppressed=[];
    let champion=history[0];
    for(const next of history.slice(1)){
      if(kinds.indexOf(next.kind)>kinds.indexOf(champion.kind)){suppressed.push(champion);champion=next;}
      else suppressed.push(next);
    }
    check(actual.kind,'unhandled');check(actual.failure_kind,primary.kind);check(actual.error,primary.error);
    check(actual.suppressed.length,suppressed.length);
    for(let i=0;i<suppressed.length;i++){check(actual.suppressed[i],suppressed[i].error);check(actual.suppressed_kinds[i],suppressed[i].kind);}
    check(actual.suppressed_overflow,0);check(published,1);check(c.depth,0);check(c.unwind_busy,false);
    check(trace.join(','),'enter,exit,outer');
    let late=false;try{c.request_cancel(duplicate);}catch(e){late=e.message==='E_NO_SUSPENDED_UNWIND';}check(late,true);
    cases++;
  }
  return {cases,assertions};
}
const receipt=await cancellationMatrix(create_execution_context,assert.strictEqual);
assert.equal(receipt.cases,54);
console.log('CANCELLATION_FAILURE_MATRIX_PASS',JSON.stringify(receipt));
