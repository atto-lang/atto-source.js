// Independent serialized host reference. No external effects or durable storage.
const MAX=256, LIMIT=9007199254740991n, UINT64=(1n<<64n)-1n, GENMAX=(1n<<63n)-1n;
const validId=x=>typeof x==='bigint'&&x>=0n&&x<=UINT64;
const validScope=x=>x&&x.domain instanceof Uint8Array&&x.domain.length===16&&typeof x.generation==='bigint'&&x.generation>0n&&x.generation<=GENMAX;
export function createMutationFence(){
 let scope=null,owner=0n,ownerHigh=0n,next=0n,high=0n,phase=0,capacity=0,grants=0;
 const actor=new Map(),resources=new Map();
 const ret=(status,...words)=>[status,words];
 function bind(x){if(!validScope(x)||!x.domain.some(v=>v!==0))return -1;if(scope||high)return 0;scope={domain:x.domain.slice(),generation:x.generation};return 1;}
 function cancel(cap){const ids=[];for(const [t,q] of actor){if(cap!==5&&q.cap!==cap)continue;switch(q.state){case 'ready':actor.delete(t);break;case 'starting':q.state='stop-start';break;case 'early-ready':q.state='early-stop';break;case 'active':q.state='retiring';ids.push(t);break;}}return ids;}
 function settle(t,v){const q=actor.get(t);if(!q)return 0;switch(q.state){case 'starting':q.state='early-ready';q.value=v;return 1;case 'stop-start':q.state='early-stop';return 1;case 'retiring':actor.delete(t);return 1;case 'active':if(phase)return 0;q.state='ready';q.value=v;return 1;default:return 0;}}
 function call(x,op,args){
  if(!validScope(x))return ret(-1);if(!scope)return ret(-4);if(x.generation!==scope.generation||x.domain.some((v,i)=>v!==scope.domain[i]))return ret(-3);
  if(!Number.isInteger(op)||!Array.isArray(args)||args.length!==5||!args.slice(0,4).every(validId)||typeof args[4]!=='bigint'||args[4]<-(1n<<63n)||args[4]>GENMAX)return ret(-1);
  const [a,b,c,,value]=args,q=actor.get(b),r=resources.get(a),live=a!==0n&&a===owner;
  switch(op){
   case 0:if(!a||b<1n||b>256n||c>31n)return ret(-1);if(owner||a<=ownerHigh)return ret(0);owner=ownerHigh=a;next=0n;phase=0;capacity=Number(b);grants=Number(c);return ret(1);
   case 1:if(!a||b>=5n||c>2147483647n)return ret(-1);if(!live||phase||!(grants&(1<<Number(b)))||actor.size>=capacity||resources.size>=MAX||next>=LIMIT||high===UINT64)return ret(0);
    for(const z of resources.values())if((!z.closed&&z.fd===c)||(z.owner===a&&z.ticket===next))return ret(0);
    {const ticket=next++,epoch=++high;actor.set(ticket,{state:'starting',cap:Number(b),value:0n});resources.set(epoch,{owner:a,ticket,fd:c,value:0n});return ret(1,ticket,epoch);}
   case 2:if(!live||!q)return ret(0);if(q.state==='starting'){q.state='active';return ret(1);}if(q.state==='stop-start'){q.state='retiring';return ret(2);}if(q.state==='early-ready'){q.state='ready';return ret(1);}if(q.state==='early-stop'){actor.delete(b);return ret(1);}return ret(0);
   case 3:{const z=resources.get(c);if(!live||!q||!z||z.owner!==a||z.ticket!==b||!['starting','stop-start'].includes(q.state)||z.requested||z.claimed||z.done||z.terminal||z.closing||z.closed||z.applied||z.acked)return ret(0);actor.delete(b);resources.delete(c);return ret(1);}
   case 4:if(!r||r.terminal)return ret(0);if(r.requested)return ret(2);r.requested=true;return ret(1);
   case 5:if(!r||!r.requested||r.claimed||r.terminal)return ret(0);r.claimed=true;return ret(1,r.fd);
   case 6:if(!r||!r.claimed)return ret(0);if(r.done)return ret(2);r.done=true;return ret(1);
   case 7:if(value>LIMIT||value< -LIMIT)return ret(-1);if(!r)return ret(0);if(r.terminal)return ret(r.value===value?2:0);r.terminal=true;r.value=value;return ret(1);
   case 8:if(!r||!r.terminal||r.closing||(r.claimed&&!r.done))return ret(0);r.closing=true;return ret(1,r.fd);
   case 9:if(!r||!r.closing)return ret(0);if(r.closed)return ret(2);r.closed=true;return ret(1);
   case 10:if(!r||!r.closed||r.owner!==b||r.ticket!==c||r.value!==value)return ret(0);if(r.applied)return ret(2);if(owner!==b||!settle(c,value))return ret(0);r.applied=true;return ret(1);
   case 11:if(!r||!r.applied||r.owner!==b||r.ticket!==c)return ret(0);if(r.acked)return ret(2);r.acked=true;return ret(1);
   case 12:if(!r||!r.acked||r.owner!==b||r.ticket!==c)return ret(0);resources.delete(a);return ret(1);
   case 13:if(!live||phase||!q||q.state!=='ready')return ret(0);actor.delete(b);return ret(1,BigInt.asUintN(64,q.value));
   case 14:if(b>3n)return ret(-1);if(!live||(phase===3&&b!==3n))return ret(0);phase=Number(b);{const ids=phase?cancel(5):[];return ret(1,BigInt(ids.length),...ids);}
   case 15:if(b>4n)return ret(-1);if(!live)return ret(0);grants&=~(1<<Number(b));{const ids=cancel(Number(b));return ret(1,BigInt(ids.length),...ids);}
   case 16:if(!live||phase!==3||actor.size)return ret(0);owner=0n;return ret(1);
   case 17:if(!a)return ret(-1);if(a>high)return ret(0);return ret(!r?3:r.acked?2:1);
   case 18:return ret(1,BigInt(actor.size),BigInt(resources.size),next,high);
   case 19:if(!r||!r.closed||r.acked)return ret(0);return ret(1,a,r.owner,r.ticket,BigInt.asUintN(64,r.value));
   default:return ret(-1);
  }
 }
 return Object.freeze({bind,call});
}
