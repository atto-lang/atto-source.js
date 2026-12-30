import {test} from 'node:test';
import assert from 'node:assert/strict';
import {PolicyCombinationProbe} from '../src/policy-combination-probe-v1.mjs';
import {SelectableI64Channel} from '../src/selectable-i64-channel.mjs';
function verifyCombination(Probe,Channel,assert) {
  const cfg=(limit=0n,rate=0n,period=0n)=>({rate,period,burst:0n,cooldown:0n,limit});
  const make=()=>[new Channel(2),new Channel(2),new Channel(2)];
  {
    const [a,b,c]=make(),p=new Probe([a,b,c],'all',undefined,cfg(1n),3);
    a.tryWrite(11n);b.tryWrite(22n);
    assert(p.tryRead(0n).kind==='miss'&&a.size===1&&b.size===1);
    c.tryWrite(33n);const r=p.tryRead(0n);
    assert(r.kind==='value'&&r.values.length===3&&r.values[2].value===33n);
    assert([a,b,c].every(x=>x.size===0)&&p.tryRead(0n).kind==='exhausted');
  }
  {
    const [a,b,c]=make(),p=new Probe([a,b,c],'quorum',2,cfg(0n,1n,10n),3);
    for(const x of [a,b,c]){x.tryWrite(1n);x.tryWrite(2n);}
    let called=0,blocked=false,observed=false;
    const sub=a.subscribeWritable(()=>{called++; observed=a.size===1&&b.size===1&&c.size===2;
      try{p.tryRead(0n);}catch(e){blocked=/reentry/.test(e.message);}});
    const r=p.tryRead(0n);assert(r.values.map(x=>x.index).join(',')==='0,1');
    assert(called===1&&blocked&&observed&&sub.close());
    assert(p.tryRead(9n).nextTick===10n&&a.size===1&&b.size===1&&c.size===2);
    assert(p.tryRead(10n).values.length===2);
  }
  {
    const [a,b,c]=make(),p=new Probe([a,b,c],'any',undefined,cfg(),3);
    a.close();c.tryWrite(42n);assert(p.tryRead(0n).values[0].index===2);
    b.close();c.close();assert(p.tryRead(0n).kind==='exhausted');
    let bad=false;try{new Probe([a,a],'all',undefined,cfg(),3);}catch(e){bad=e instanceof TypeError;}
    assert(bad);
  }
  {
    const [a,b,c]=make();a.tryWrite(1n);b.tryWrite(2n);c.close();
    const p=new Probe([a,b,c],'all',undefined,cfg(),3);
    assert(p.tryRead(0n).kind==='exhausted'&&a.size===1&&b.size===1);
    const r=Channel.tryReadCombinationDeferred([a,b],2);
    assert(r.kind==='value'&&r.publish()&&!r.publish());
  }
  let traces=0,edges=0;
  // Enumerate 8 actions, five steps, three cardinalities. Independent queues
  // with closure and a one-operation credit shared across the whole group.
  for(let n=1;n<=3;n++)for(let seq=0;seq<32768;seq++){
    const cs=make(),q=[[],[],[]],closed=[false,false,false];
    const p=new Probe(cs,'quorum',n,cfg(2n,1n,2n),3);
    let now=0n,last=null,count=0,digits=seq;
    for(let j=0;j<5;j++,digits=Math.floor(digits/8)){
      const action=digits%8;
      if(action===0)now++;
      else if(action<=3){const i=action-1,v=BigInt(j*3+i),ok=!closed[i]&&q[i].length<2;
        assert(cs[i].tryWrite(v)===ok);if(ok)q[i].push(v);}
      else if(action<=6){const i=action-4;assert(cs[i].close()===!closed[i]);closed[i]=true;}
      else{
        const eligible=last===null||now-last>=2n;
        const ready=q.flatMap((x,i)=>x.length?[i]:[]).slice(0,n);
        const possible=q.filter((x,i)=>x.length||!closed[i]).length;
        const r=p.tryRead(now);
        if(count===2)assert(r.kind==='exhausted');
        else if(!eligible)assert(r.kind==='miss'&&r.nextTick===last+2n);
        else if(ready.length<n)assert(r.kind===(possible<n?'exhausted':'miss'));
        else{
          assert(r.kind==='value'&&r.values.length===n);
          for(let k=0;k<n;k++){const i=ready[k];assert(r.values[k].index===i&&r.values[k].value===q[i].shift());}
          last=now;count++;
        }
      }
      for(let i=0;i<3;i++)assert(cs[i].size===q[i].length&&cs[i].pendingReaders===0);
      edges++;
    }
    traces++;
  }
  assert(traces===98304&&edges===491520);
  return {directed:4,traces,edges};
}
test('transactional combination probe oracle',()=>console.log(JSON.stringify(verifyCombination(PolicyCombinationProbe,SelectableI64Channel,assert.ok))));
