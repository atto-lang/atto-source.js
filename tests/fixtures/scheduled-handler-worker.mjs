import {parentPort,workerData} from 'node:worker_threads';
import * as runtime from '../../src/scheduled-unwind-runtime.mjs';
import {createWorkerControlLoop} from '../../src/worker-control-loop.mjs';
import {SelectableI64Future} from '../../src/selectable-i64-future.mjs';
const guest=await import('data:text/javascript,'+encodeURIComponent(workerData));
const futures=Array.from({length:4},()=>new SelectableI64Future());
const loop=createWorkerControlLoop({
  postTurn:fn=>setImmediate(()=>{
    fn();
    const pending=futures.findIndex(f=>f.pendingWaiters);
    if(pending>=0)parentPort.postMessage({pending});
  }),
  onTurnError:error=>{throw error;}
});
loop.attachOwner('worker',1);
parentPort.on('message',({index,value})=>{
  if(futures[index].pendingWaiters!==1||!futures[index].resolve(value))
    throw Error('unexpected Future completion');
});
if(!guest.start(runtime,loop,'worker',{tenant_id:'test',actor_id:1,generation:1},futures,
    result=>parentPort.postMessage({result})))throw Error('unexpected rejection');
