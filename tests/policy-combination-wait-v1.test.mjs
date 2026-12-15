import {test} from 'node:test';
import assert from 'node:assert/strict';
import {PolicyCombinationWait} from '../src/policy-combination-wait-v1.mjs';
import {SelectableI64Channel} from '../src/selectable-i64-channel.mjs';
import {SelectContinuationFence} from '../src/select-continuation-fence.mjs';
function verifyCombinationWait(Wait,Channel,Fence,assert){
  const cfg=(limit=0n,rate=0n,period=0n)=>({rate,period,burst:0n,cooldown:0n,limit});
  function host(need=2,config=cfg()){
    let now=0n;
    const channels=[new Channel(2),new Channel(2)],timers=[],fence=new Fence({maxTickets:1});
    const w=new Wait(channels,need,config,2,{fence,clock:()=>now,
      schedule:(fn,ms)=>{const h={fn,ms};timers.push(h);return h;},clear:()=>{}});
    return {w,channels,timers,fence,at:t=>{now=t;}};
  }
  {
    const h=host(2,cfg(1n)),[a,b]=h.channels,w=h.w;
    w.begin();a.tryWrite(11n);assert(w.dirty);
    assert(w.pump().kind==='miss'&&a.size===1&&h.fence.pendingTickets===1);
    b.tryWrite(22n);assert(w.dirty&&a.size===1&&b.size===1);
    const r=w.pump();assert(r.kind==='value'&&r.values[0].value===11n&&r.values[1].value===22n);
    assert(h.fence.pendingTickets===0&&h.fence.executing===0);
    w.begin();assert(w.pump().kind==='exhausted');
  }
  {
    const h=host(2,cfg(0n,1n,10n)),[a,b]=h.channels,w=h.w;
    for(const c of [a,b]){c.tryWrite(1n);c.tryWrite(2n);}
    w.begin();w.pump();w.begin();assert(w.pump().nextTick===10n);
    assert(w.cancel());w.begin();w.pump();
    h.at(10n);h.timers[0].fn();assert(!w.dirty&&a.size===1&&b.size===1);
    h.timers[1].fn();assert(w.dirty&&a.size===1&&b.size===1);
    assert(w.pump().kind==='value'&&a.size===0&&b.size===0);
  }
  {
    const h=host(),[a,b]=h.channels,w=h.w;w.begin();w.pump();
    assert(h.fence.advance(1));a.tryWrite(1n);b.tryWrite(2n);
    assert(!w.dirty&&w.pump().kind==='cancelled'&&a.size===1&&b.size===1);
    assert(a.pendingReaders===0&&b.pendingReaders===0);
    let rejected=false;try{w.begin();}catch(e){rejected=true;}assert(rejected);
  }
  {
    const h=host(2,cfg(0n,1n,10n)),[a,b]=h.channels,w=h.w;
    a.tryWrite(1n);b.tryWrite(2n);w.begin();w.pump();w.begin();w.pump();
    b.close();assert(w.dirty&&w.pump().kind==='exhausted');
    h.at(10n);h.timers[0].fn();assert(!w.waiting&&a.pendingReaders===0);
  }
  {
    const h=host(),[a,b]=h.channels,w=h.w;w.begin();a.tryWrite(1n);b.tryWrite(2n);
    h.fence.close();assert(!w.dirty&&w.pump().kind==='cancelled');
    assert(a.size===1&&b.size===1&&h.fence.retirementReady);
  }
  {
    const h=host(),[a,b]=h.channels,w=h.w;for(const c of [a,b]){c.tryWrite(1n);c.tryWrite(2n);}
    let observed=false,advanceRejected=false;
    const sub=a.subscribeWritable(()=>{observed=a.size===1&&b.size===1;
      advanceRejected=!h.fence.advance(1);h.fence.close();});
    w.begin();assert(w.pump().kind==='value'&&observed&&advanceRejected);
    assert(h.fence.retirementReady&&h.fence.executing===0&&sub.close());
  }
  {
    const a=new Channel(2),b=new Channel(2,{maxWaiters:1}),fence=new Fence({maxTickets:1});
    const sub=b.subscribeReadable(()=>{});
    const w=new Wait([a,b],2,cfg(),2,{clock:()=>0n,fence});
    let failed=false;try{w.begin();}catch(e){failed=true;}
    assert(failed&&!w.waiting&&a.pendingReaders===0&&b.pendingReaders===1&&fence.pendingTickets===0);
    sub.close();
  }
  let traces=0,edges=0;
  // All five-step histories for both quorum sizes; independent FIFO oracle.
  for(let need=1;need<=2;need++)for(let seq=0;seq<32768;seq++){
    const h=host(need,cfg(2n,1n,2n)),cs=h.channels,w=h.w,q=[[],[]];
    let now=0n,last=null,count=0,waiting=false,digits=seq;
    for(let j=0;j<5;j++,digits=Math.floor(digits/8)){
      const action=digits%8;
      if(action===0){now++;h.at(now);}
      else if(action===1||action===2){const i=action-1,v=BigInt(j*2+i),ok=q[i].length<2;
        assert(cs[i].tryWrite(v)===ok);if(ok)q[i].push(v);}
      else if(action===3&&!waiting){w.begin();waiting=true;}
      else if(action===4&&waiting){
        const r=w.pump(),ready=q.flatMap((x,i)=>x.length?[i]:[]).slice(0,need);
        if(count===2){assert(r.kind==='exhausted');waiting=false;}
        else if(last!==null&&now-last<2n)assert(r.kind==='miss'&&r.nextTick===last+2n);
        else if(ready.length<need)assert(r.kind==='miss');
        else{
          assert(r.kind==='value'&&r.values.length===need);
          for(let k=0;k<need;k++){const i=ready[k];assert(r.values[k].index===i&&r.values[k].value===q[i].shift());}
          last=now;count++;waiting=false;
        }
      }else if(action===5){assert(w.cancel()===waiting);waiting=false;}
      else if(action===6&&h.timers.length)h.timers[0].fn();
      else if(action===7&&h.timers.length)h.timers.at(-1).fn();
      assert(w.waiting===waiting&&h.fence.pendingTickets===(waiting?1:0)&&h.fence.executing===0);
      for(let i=0;i<2;i++)assert(cs[i].size===q[i].length&&cs[i].pendingReaders===(waiting?1:0));
      edges++;
    }
    w.close();assert(cs.every(c=>c.pendingReaders===0)&&h.fence.pendingTickets===0);traces++;
  }
  assert(traces===65536&&edges===327680);
  return {directed:7,traces,edges};
}
test('suspended combination owner oracle and generation fence',()=>console.log(JSON.stringify(verifyCombinationWait(PolicyCombinationWait,SelectableI64Channel,SelectContinuationFence,assert.ok))));
