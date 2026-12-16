import {test} from 'node:test';
import {ReadyPolicyState} from '../src/ready-policy-state-v1.mjs';
function verifyReadyPolicy(State){
  const assert=(x,m)=>{if(!x)throw Error(m)};
  let traces=0,edges=0,deadlines=0;
  for(let r=0;r<=3;r++)for(let p=r?1:0;p<=(r?4:0);p++)for(let b=0;b<=r;b++)for(let cd=0;cd<=2;cd++)for(let lim=0;lim<=2;lim++){
    const config={rate:BigInt(r),period:BigInt(p),burst:BigInt(b),cooldown:BigInt(cd),limit:BigInt(lim)};
    for(let seq=0;seq<729;seq++){
      const s=new State(config,3),times=[];let t=0,credit=b*p,digits=seq;
      function tick(){t++;if(b)credit=Math.min(b*p,credit+r)}
      function readyAt(u){return (!lim||times.length<lim)&&(!times.length||u-times.at(-1)>=cd)&&(!r||times.filter(v=>u-v<p).length<r)&&(!b||Math.min(b*p,credit+r*(u-t))>=p)}
      function verify(){
        assert((s.probe(BigInt(t))==="eligible")===readyAt(t),"eligibility");
        let expected=null;for(let u=t;u<=t+8;u++)if(readyAt(u)){expected=BigInt(u);break}
        const d=s.next_eligible(BigInt(t));
        assert(d.tick===expected&&d.kind===(expected===null?"exhausted":expected===BigInt(t)?"ready":"future"),"deadline");deadlines++;
      }
      for(let i=0;i<6;i++,digits=Math.floor(digits/3)){
        verify();
        if(digits%3===0)tick();
        else if(digits%3===1){const ok=readyAt(t);assert(s.try_commit(BigInt(t),true)===ok,"commit");if(ok){times.push(t);if(b)credit-=p}}
        else assert(!s.try_commit(BigInt(t),false),"loser");
        verify();edges++;
      }
      traces++;
    }
  }
  const M=9223372036854775807n;
  const s=new State({rate:100n,period:1000n,burst:20n,cooldown:0n,limit:0n},128);
  const sibling=new State({rate:100n,period:1000n,burst:20n,cooldown:0n,limit:0n},128);
  for(let i=0;i<20;i++)assert(s.try_commit(0n,true),"burst");
  assert(s.next_eligible(0n).tick===10n&&s.next_eligible(9n).tick===10n&&sibling.try_commit(0n,true),"burst deadline or independence");
  for(let t=10n;t<=800n;t+=10n)assert(s.try_commit(t,true),"refill");
  assert(s.next_eligible(999n).tick===1000n&&s.try_commit(1000n,true),"rolling deadline");
  assert(s.probe(999n)==="invalid"&&!s.try_commit(1000n,1),"clock/authority");
  const huge=new State({rate:3n,period:M/2n,burst:2n,cooldown:0n,limit:0n},3);
  assert(huge.try_commit(0n,true)&&huge.try_commit(0n,true)&&huge.try_commit(M,true),"saturating multiply");
  const late=new State({rate:1n,period:2n,burst:0n,cooldown:0n,limit:0n},1);
  assert(late.try_commit(M-1n,true)&&late.next_eligible(M).kind==="out_of_range","unrepresentable deadline");
  const once=new State({rate:0n,period:0n,burst:0n,cooldown:0n,limit:1n},1);
  assert(once.try_commit(0n,true)&&once.next_eligible(0n).kind==="exhausted","exhausted");
  assert(late.next_eligible(M-2n).kind==="invalid","backward deadline");
  const exact=new State({rate:1n,period:1n,burst:0n,cooldown:0n,limit:0n},1);
  assert(exact.try_commit(M-1n,true)&&exact.next_eligible(M-1n).tick===M&&exact.next_eligible(M).kind==="ready","exact max deadline");
  let negatives=0;
  for(const patch of [{rate:4n},{burst:4n},{period:0n},{rate:0n},{cooldown:-1n},{period:M,burst:2n},{rate:3}]){
    try{new State({rate:3n,period:4n,burst:2n,cooldown:0n,limit:0n,...patch},3)}catch(e){assert(e instanceof RangeError,"wrong error");negatives++}
  }
  assert(negatives===7,"invalid configuration accepted");
  return {traces,edges,deadlines,negatives};
}
test('bounded policy and earliest deadline differential',()=>console.log(JSON.stringify(verifyReadyPolicy(ReadyPolicyState))));
