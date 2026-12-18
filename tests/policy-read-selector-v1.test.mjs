import {test} from 'node:test';
import assert from 'node:assert/strict';
import {PolicyReadSelector} from '../src/policy-read-selector-v1.mjs';
import {SelectableI64Channel} from '../src/selectable-i64-channel.mjs';
function verifyPolicyReadSelector(Selector,Channel,assert) {
  const cfg=(limit=0n,rate=0n,period=0n)=>({rate,period,burst:0n,cooldown:0n,limit});
  function host(arms){
    let now=0n;const callbacks=[];
    const selector=new Selector(arms,{clock:()=>now,schedule:(fn,ms)=>{const h={fn,ms};callbacks.push(h);return h;},clear:()=>{}});
    return {selector,callbacks,at:t=>{now=t;}};
  }
  const arm=(channel,config)=>({channel,config,capacity:4});
  // A losing/unready arm must not charge its one lifetime credit.
  {
    const a=new Channel(4),b=new Channel(4),h=host([arm(a,cfg(1n)),arm(b,cfg(1n))]),s=h.selector;
    assert(b.tryWrite(22n));assert(s.begin());assert(s.pump().value===22n);
    assert(a.tryWrite(11n));assert(s.begin());assert(s.pump().value===11n);
    assert(!s.begin()&&a.pendingReaders===0&&b.pendingReaders===0);
  }
  // Rate-blocked channel retains message; time alone never commits.
  {
    const a=new Channel(4),h=host([arm(a,cfg(0n,1n,10n))]),s=h.selector;
    assert(a.tryWrite(1n)&&a.tryWrite(2n));assert(s.begin());assert(s.pump().value===1n);
    assert(s.begin()&&s.pump()===null&&a.size===1&&h.callbacks[0].ms===10);
    h.at(5n);h.callbacks[0].fn();assert(!s.dirty&&a.size===1);
    h.at(10n);h.callbacks[1].fn();assert(s.dirty&&a.size===1);
    assert(s.pump().value===2n&&a.size===0&&a.pendingReaders===0);
  }
  // A cancelled round's physically delivered callbacks cannot wake a successor.
  {
    const a=new Channel(4),h=host([arm(a,cfg(0n,1n,10n))]),s=h.selector;
    a.tryWrite(1n);a.tryWrite(2n);s.begin();s.pump();s.begin();s.pump();
    assert(s.cancel()&&a.pendingReaders===0);assert(s.begin());assert(s.pump()===null);
    h.at(10n);h.callbacks[0].fn();assert(!s.dirty&&a.size===1);
    h.callbacks[1].fn();assert(s.dirty&&s.pump().value===2n);
  }
  // Two arms sharing equal config retain separate state and rotate on commits.
  {
    const a=new Channel(4),b=new Channel(4),h=host([arm(a,cfg(0n,1n,10n)),arm(b,cfg(0n,1n,10n))]),s=h.selector;
    a.tryWrite(1n);a.tryWrite(2n);b.tryWrite(3n);s.begin();assert(s.pump().index===0);
    s.begin();assert(s.pump().index===1);s.begin();assert(s.pump()===null&&a.size===1);
    assert(s.close()&&a.pendingReaders===0&&b.pendingReaders===0);
  }
  // EOF is a successful endpoint commit and retires this source in this profile.
  {
    const a=new Channel(2),h=host([arm(a,cfg())]),s=h.selector;a.close();
    assert(s.begin()&&s.pump().kind==='eof'&&!s.begin());
  }
  // Backward observation before any commit and out-of-range deadline fail closed.
  {
    const a=new Channel(2),h=host([arm(a,cfg())]),s=h.selector;h.at(10n);s.begin();s.pump();
    h.at(9n);let failed=false;try{s.pump();}catch(e){failed=e instanceof RangeError;}
    assert(failed&&!s.waiting&&a.pendingReaders===0);
  }
  {
    const a=new Channel(2),h=host([arm(a,cfg(0n,1n,2n))]),s=h.selector;
    h.at(9223372036854775806n);a.tryWrite(1n);a.tryWrite(2n);s.begin();s.pump();
    let failed=false;try{s.begin();}catch(e){failed=e instanceof RangeError;}
    assert(failed&&a.size===1&&a.pendingReaders===0);
  }
  // Bounded all six-action traces against an independent single-arm oracle.
  let traces=0,edges=0;
  for(let seq=0;seq<46656;seq++){
    const a=new Channel(3),h=host([arm(a,cfg(2n,1n,2n))]),s=h.selector;
    let now=0n,last=null,count=0,queue=[],waiting=false,digits=seq;
    for(let j=0;j<6;j++,digits=Math.floor(digits/6)){
      switch(digits%6){
        case 0: now++;h.at(now);break;
        case 1: {const v=BigInt(j+1);const ok=queue.length<3;assert(a.tryWrite(v)===ok);if(ok)queue.push(v);break;}
        case 2: if(!waiting){waiting=count<2;assert(s.begin()===waiting);}break;
        case 3: if(waiting){const eligible=last===null||now-last>=2n;const result=s.pump();
          if(eligible&&queue.length){assert(result?.kind==='value'&&result.value===queue.shift());last=now;count++;waiting=false;}
          else assert(result===null);}break;
        case 4: assert(s.cancel()===waiting);waiting=false;break;
        case 5: if(h.callbacks.length)h.callbacks[0].fn();break;
      }
      assert(a.size===queue.length&&s.waiting===waiting&&a.pendingReaders===(waiting?1:0));edges++;
    }
    s.close();assert(a.pendingReaders===0);traces++;
  }
  assert(traces===46656&&edges===279936);
  return {directed:7,traces,edges};
}
test('policy read selector directed and bounded replay',()=>console.log(JSON.stringify(verifyPolicyReadSelector(PolicyReadSelector,SelectableI64Channel,assert.ok))));

function verifyMultiArm(Selector,Channel,assert){
  let traces=0,edges=0;
  // 8 actions, 5 steps, same policy configuration but independent arm state.
  // Include both producer identities and the earliest retained timer delivery.
  for(let seq=0;seq<32768;seq++){
    let now=0n,waiting=false,cursor=0,digits=seq;
    const channels=[new Channel(2),new Channel(2)],queues=[[],[]],last=[null,null],count=[0,0],timers=[];
    const cfg={rate:1n,period:2n,burst:0n,cooldown:0n,limit:2n};
    const s=new Selector(channels.map(channel=>({channel,config:cfg,capacity:2})),{
      clock:()=>now,schedule:fn=>{const h={fn};timers.push(h);return h;},clear:()=>{}
    });
    for(let j=0;j<5;j++,digits=Math.floor(digits/8)){
      const action=digits%8;
      if(action===0)now++;
      else if(action===1||action===2){
        const i=action-1,v=BigInt(10*j+i),ok=queues[i].length<2;
        assert(channels[i].tryWrite(v)===ok);if(ok)queues[i].push(v);
      }else if(action===3&&!waiting){
        waiting=count.some(c=>c<2);assert(s.begin()===waiting);
      }else if(action===4&&waiting){
        let expected=-1;
        for(let k=0;k<2;k++){const i=(cursor+k)%2;if(count[i]<2&&queues[i].length&&(last[i]===null||now-last[i]>=2n)){expected=i;break;}}
        const actual=s.pump();
        if(expected<0)assert(actual===null);
        else{
          assert(actual?.kind==='value'&&actual.index===expected&&actual.value===queues[expected].shift());
          count[expected]++;last[expected]=now;cursor=(expected+1)%2;waiting=false;
        }
      }else if(action===5){assert(s.cancel()===waiting);waiting=false;}
      else if(action===6&&timers.length)timers[0].fn();
      else if(action===7&&timers.length)timers.at(-1).fn();
      for(let i=0;i<2;i++){
        assert(channels[i].size===queues[i].length);
        assert(channels[i].pendingReaders===(waiting&&count[i]<2?1:0));
      }
      assert(s.waiting===waiting);edges++;
    }
    s.close();assert(channels.every(c=>c.pendingReaders===0));traces++;
  }
  assert(traces===32768&&edges===163840);
  return {traces,edges};
}
test('two-arm fairness, independence and loser conservation',()=>console.log(JSON.stringify(verifyMultiArm(PolicyReadSelector,SelectableI64Channel,assert.ok))));
