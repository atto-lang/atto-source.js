import test from 'node:test';
import {createRequiredOperationScope} from '../src/required-operation-scope-v1.mjs';
async function checkScope(){
 const check=(b,m)=>{if(!b)throw Error(m)};
 const rejects=(f,m)=>{let got;try{f()}catch(e){got=e.message}check(got===m,"expected "+m)};
 let n=0;
 {const s=createRequiredOperationScope(2),a=s.admit(),b=a.admitChild(),calls=[];
 a.onCancel(()=>{calls.push("a");check(!s.requestCancel(),"reentrant cancel");rejects(()=>a.admitChild(),"E_SCOPE_CLOSED");a.settle("cancelled");a.retire();check(!s.drained,"drain during dispatch");});
 b.onCancel(()=>{calls.push("b");b.settle("cancelled");b.retire();check(!s.drained,"drain during dispatch");});
 check(s.requestCancel(),"request");check(!s.requestCancel(),"idempotent");check(calls.join(",")==="a,b","order");check(s.drained&&s.pending===0,"drain");check((await s.seal()).failures===0,"fault");n++;}
 {const s=createRequiredOperationScope(),a=s.admit();s.requestCancel();check(s.pending===1&&!s.drained,"unregistered remains pending");a.onCancel(()=>{a.settle("cancelled");a.retire();});check(s.drained,"late hook");rejects(()=>a.onCancel(()=>{}),"E_OPERATION_CANCEL_HOOK");await s.seal();n++;}
 {const s=createRequiredOperationScope(),a=s.admit(),b=s.admit(),err=Error("hook failed");a.onCancel(()=>{throw err});b.onCancel(()=>{b.settle("cancelled");b.retire()});s.requestCancel();check(s.pending===1&&!s.drained,"throw cannot retire");a.settle("fault",Error("later"));a.retire();const d=await s.seal();check(d.failures===2&&d.firstFailure===err,"error accounting");n++;}
 {const s=createRequiredOperationScope(),a=s.admit(),b=a.admitChild();s.seal();a.settle("ok");a.retire();let calls=0;b.onCancel(()=>calls++);s.requestCancel();check(calls===1&&!s.drained,"physical debt");b.settle("cancelled");b.retire();check((await s.seal()).failures===0,"sealed result");n++;}
 {const s=createRequiredOperationScope(),a=s.admit();a.onCancel(()=>{});rejects(()=>a.onCancel(()=>{}),"E_OPERATION_CANCEL_HOOK");a.settle("ok");a.retire();await s.seal();check(!s.requestCancel(),"already drained");n++;}
 {const s=createRequiredOperationScope(),a=s.admit(),err=Error("late hook throws after retirement");s.requestCancel();
 a.onCancel(()=>{a.settle("cancelled");a.retire();check(!s.drained,"late hook still running");throw err;});
 const d=await s.seal();check(d.failures===1&&d.firstFailure===err,"late hook failure lost");n++;}
 {const s=createRequiredOperationScope(1),a=s.admit();rejects(()=>s.admit(),"E_OPERATION_QUOTA");check(!a.retire(),"unsettled retire");check(a.settle("ok"),"settle");check(!a.settle("fault"),"double settle");check(a.retire(),"retire");check(!a.retire(),"double retire");const b=s.admit();s.seal();rejects(()=>s.admit(),"E_SCOPE_CLOSED");b.settle("ok");b.retire();check((await s.seal()).failures===0,"baseline compatibility");n++;}
 return n;
}
test('scope cancellation reentrancy, late hooks, errors and physical debt',async()=>{if(await checkScope()!==7)throw Error('missing group');});
