// Actual JS host fence against independent capacity-two abstract model.
// Safe-integer generation bound, not unsigned 64-bit identity space.
import {SelectContinuationFence as Fence} from '../src/select-continuation-fence.mjs';
import assert from 'node:assert/strict';
const MAX=Number.MAX_SAFE_INTEGER;
function run(initial,profile){
  let steps=0,calls=0,two=0,partial=0,third=0,stale=0,exhaust=0;
  for(let code=0;code<50625;code++){
    const f=new Fence({generation:initial,maxTickets:2});
    let gen=initial,closed=false;
    const s=[0,0,0],tickets=[],leases=[];
    const count=v=>s.filter(x=>x===v).length;
    const check=()=>{
      assert.equal(f.generation,gen);assert.equal(f.closed,closed);
      assert.equal(f.pendingTickets,count(1));assert.equal(f.executing,count(2));
      assert.ok(count(1)+count(2)<=2);
      assert.equal(f.retirementReady,closed&&count(1)===0&&count(2)===0);
      for(let i=0;i<3;i++){
        assert.equal(tickets[i]?.active===true,s[i]===1);
        assert.equal(leases[i]?.active===true,s[i]===2);
        if(s[i]===2)assert.equal(leases[i].generation,gen);
      }
    };
    if(profile)for(let i=0;i<2;i++){
      tickets[i]=f.register(gen);s[i]=1;
      if(i===0||profile===2){leases[i]=f.tryClaim(tickets[i]);assert.ok(leases[i]);s[i]=2;}
    }
    check();let digits=code;
    for(let j=0;j<4;j++){
      const op=digits%15,i=op%3;digits=Math.floor(digits/15);
      if(op<3){
        if(s[i]===0){
          calls++;
          if(closed)assert.throws(()=>f.register(gen),{message:'continuation fence is closed'});
          else if(count(1)+count(2)===2)assert.throws(()=>f.register(gen),{message:'continuation physical capacity exhausted'});
          else{if(i===2&&s[0]&&s[1])third++;tickets[i]=f.register(gen);s[i]=1;}
        }
      }else if(op<6){
        calls++;const expected=s[i]===1,old=s[i]!==0;
        const lease=f.tryClaim(tickets[i]);assert.equal(lease!==null,expected);
        if(expected){s[i]=2;leases[i]=lease;}else if(old)stale++;
      }else if(op<9){
        calls++;const expected=s[i]===1;assert.equal(tickets[i]?.close()??false,expected);
        if(expected)s[i]=3;
      }else if(op<12){
        calls++;const expected=s[i]===2;if(expected&&count(2)===2)partial++;
        assert.equal(leases[i]?.close()??false,expected);if(expected)s[i]=3;
      }else if(op<14){
        calls++;const wanted=op===12?gen:gen-1;
        if(closed||count(2)||wanted!==gen)assert.equal(f.advance(wanted),false);
        else if(gen===MAX){assert.throws(()=>f.advance(wanted),{message:'actor generation exhausted'});exhaust++;}
        else{assert.equal(f.advance(wanted),true);gen++;for(let k=0;k<3;k++)if(s[k]===1)s[k]=3;}
      }else{
        calls++;assert.equal(f.close(),!closed);closed=true;for(let k=0;k<3;k++)if(s[k]===1)s[k]=3;
      }
      steps++;if(count(2)===2)two++;check();
    }
    f.close();for(const l of leases)l?.close();assert.ok(f.retirementReady);
  }
  console.log(`MULTI_LEASE_PASS initial=${initial===1?'one':'near_max'} profile=${profile} words=50625 steps=${steps} calls=${calls} two_held=${two} partial_release=${partial} third_admission=${third} stale_claims=${stale} exhausted=${exhaust}`);
}
for(const initial of [1,MAX-1])for(let p=0;p<3;p++)run(initial,p);
