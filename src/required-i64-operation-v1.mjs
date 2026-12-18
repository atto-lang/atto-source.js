import {SelectableI64Channel} from './selectable-i64-channel.mjs';

// Trusted single-isolate host operations, not compiler intrinsics. Discard
// allocates no result Promise; join keeps completion only; value keeps payload.
// A transient channel commit cell is still required by the existing substrate.
export function startRequiredI64Read(scope, channel, mode='discard', parent=undefined) {
  return start(scope,channel,mode,true,0n,parent);
}
export function startRequiredI64Write(scope, channel, value, mode='discard', parent=undefined) {
  if(typeof value!=='bigint'||value<-(1n<<63n)||value>(1n<<63n)-1n)
    throw new TypeError('signed i64 BigInt required');
  return start(scope,channel,mode,false,value,parent);
}
function start(scope,channel,mode,isRead,value,parent){
  if(!(channel instanceof SelectableI64Channel))throw new TypeError('signed i64 channel required');
  if(!['discard','join','value'].includes(mode))throw new RangeError('invalid disposition');
  const lease=scope.admit(parent);
  let resolve,completion;
  if(mode!=='discard')completion=new Promise(r=>{resolve=r;});
  let subscription=null,timer=null,running=false,terminal=false,retired=false,outcome=null,receipt;
  function retire(){
    if(terminal&&!running&&!retired){retired=true;lease.retire();if(resolve)resolve(receipt);}
  }
  function finish(kind,error,payload){
    if(terminal)return false;
    terminal=true;outcome=kind;
    if(timer!==null){clearTimeout(timer);timer=null;}
    if(subscription!==null){subscription.close();subscription=null;}
    if(resolve)receipt=Object.freeze({kind,...(kind==='fault'?{error}:{}),
      ...(kind==='ok'&&mode==='value'&&isRead?{value:payload}:{})});
    lease.settle(kind,error);retire();return true;
  }
  function request(){
    if(terminal||timer!==null)return;
    try{timer=setTimeout(turn,0);}catch(error){finish('fault',error);}
  }
  function turn(){
    timer=null;if(terminal)return;running=true;
    try{
      const cell=isRead?channel.createReadCell():channel.createWriteCell();
      const batch=channel.createNotificationBatch();
      const committed=isRead?channel.tryCommitRead(subscription,cell,batch):
        channel.tryCommitWrite(subscription,value,cell,batch);
      if(!committed){
        if(!subscription.active)finish('fault',new Error('E_CHANNEL_REGISTRATION_LOST'));
        return;
      }
      // Publish terminal settlement before any advisory callback may cancel.
      if(isRead?cell.eof:cell.closed)finish('fault',new Error(isRead?'E_CHANNEL_EOF':'E_CHANNEL_CLOSED'));
      else finish('ok',undefined,isRead?cell.value:undefined);
      batch.dispatch();
    }catch(error){finish('fault',error);}
    finally{running=false;retire();}
  }
  try{
    lease.onCancel(()=>finish('cancelled'));
    if(!terminal)subscription=isRead?channel.subscribeReadable(request):channel.subscribeWritable(request);
    if(terminal&&subscription!==null){subscription.close();subscription=null;}
  }catch(error){finish('fault',error);}
  return Object.freeze({cancel:()=>finish('cancelled'),get outcome(){return outcome;},
    get retired(){return retired;},...(completion?{completion}:{})});
}
