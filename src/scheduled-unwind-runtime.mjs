// Trusted host adapter for explicitly compiled scheduled-unwind-v1 ESM.
// Not a guest-visible capability API or security boundary for hostile JS.
import {ownedCallback} from './owned-callback-v1.mjs';
import {create_execution_context} from './unwind-context.mjs';
import {SelectableI64Future} from './selectable-i64-future.mjs';
const claimedFutures=new WeakSet();
export function validateFutures(futures,count){
  if(!Array.isArray(futures)||futures.length!==count||!Number.isSafeInteger(count)||count<1||count>8)
    throw new TypeError('E_SCHEDULED_FUTURE_ARITY');
  const snapshot=[];
  for(let i=0;i<count;i++){
    const d=Object.getOwnPropertyDescriptor(futures,String(i));
    if(!d||!Object.hasOwn(d,'value')||Object.getPrototypeOf(d.value??{})!==SelectableI64Future.prototype||snapshot.includes(d.value))
      throw new TypeError('E_SCHEDULED_FUTURE_IDENTITY');
    // Invoke the real private-field getter, never a caller-controlled getter.
    // An object with the right prototype is not necessarily a genuine Future.
    try{Object.getOwnPropertyDescriptor(SelectableI64Future.prototype,'status').get.call(d.value);}
    catch{throw new TypeError('E_SCHEDULED_FUTURE_IDENTITY');}
    if(Reflect.ownKeys(d.value).length)throw new TypeError('E_SCHEDULED_FUTURE_IDENTITY');
    snapshot.push(d.value);
  }
  return Object.freeze(snapshot);
}
// All-or-nothing trusted host handoff. Once admitted, a sealed Future may not
// be handed to another guest invocation, even if its recovery arm was skipped.
// Failed admission before execution refunds every reservation.
export function claimFutures(futures,count){
  const snapshot=validateFutures(futures,count);
  if(snapshot.some(f=>claimedFutures.has(f)))throw new Error('E_SCHEDULED_FUTURE_MOVED');
  for(const f of snapshot)claimedFutures.add(f);
  let state='reserved';
  return Object.freeze({futures:snapshot,commit(){if(state!=='reserved')return false;state='committed';return true;},abort(){if(state!=='reserved')return false;state='aborted';for(const f of snapshot)claimedFutures.delete(f);return true;}});
}
export function createContext(identity){return create_execution_context(identity);}
function suspendFuture(ctx,future,project){
  // The callback commits the Future's own one-shot subscription into a cell,
  // then publishes a scheduler completion. It never invokes a guest resume.
  return ctx.suspend_step((ok,fail)=>{
    const cell=future.createResultCell();
    future.subscribeReady(sub=>{
      try{
        if(!future.tryCommit(sub,cell))throw new Error('E_FUTURE_COMMIT');
        ok(Object.freeze({status:cell.status,error:cell.error,value:cell.value}));
      }catch(error){sub.close();fail(error);}
    });
  },outcome=>{
    if(outcome.status==='value')return project(outcome.value);
    if(outcome.status==='cancelled')ctx.signal_failure('cancel',new Error('E_FUTURE_CANCELLED'));
    if(outcome.status==='failed')ctx.signal_failure('raise',outcome.error);
    throw new Error('E_FUTURE_STATUS');
  });
}

export function deferFuture(ctx,future){return suspendFuture(ctx,future,()=>undefined);}
export function awaitFuture(ctx,future){return suspendFuture(ctx,future,value=>value);}
export function recoverFuture(ctx,future){return suspendFuture(ctx,future,value=>ctx.recovered(value));}

// Slots belong to one scheduled frame. Only the scheduler resumes them.
// The last quantum is synchronous, so the captured values can be consumed
// without exposing a Promise or a callback handle to the guest.
export function createHandlerSlot(ctx,inputs,argument,terms){
  return {ctx,inputs,argument,terms,values:[],handle:null,state:'new'};
}
function clearValues(values){values.fill(0n);values.length=0;}
export function dropHandlerSlot(ctx,slot){
  if(slot.ctx!==ctx)throw new Error('E_CAPTURE_OWNER');
  if(slot.state==='closed')return;
  slot.state='closed';
  if(slot.handle)slot.handle.drop();
  else clearValues(slot.values);
  slot.handle=null;slot.inputs=null;slot.argument=null;slot.terms=null;
}
export function invokeHandlerSlot(ctx,slot){
  if(slot.ctx!==ctx||slot.state!=='new')throw new Error('E_CAPTURE_UNAVAILABLE');
  slot.state='loading';
  function step(){
    const index=slot.values.length;
    if(index<slot.inputs.length){
      return suspendFuture(ctx,slot.inputs[index],value=>{
        slot.values.push(value);
        return step();
      });
    }
    slot.state='waiting';
    slot.handle=ownedCallback(slot.values,(values,input)=>{
      let result=input;
      for(const term of slot.terms){
        const operand=values[term.index];
        result=term.op==='+'?result+operand:term.op==='-'?result-operand:result*operand;
        if(result<-(1n<<63n)||result>=(1n<<63n))
          ctx.signal_failure('raise',new RangeError('ORES_I64_OVERFLOW'));
      }
      return result;
    },clearValues);
    return suspendFuture(ctx,slot.argument,value=>slot.handle.invoke(()=>value));
  }
  return step();
}
