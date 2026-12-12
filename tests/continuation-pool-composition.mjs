// Actual host fence and pool, connected by a trusted test-only adapter.
import assert from 'node:assert/strict';
import {SelectContinuationFence} from '../src/select-continuation-fence.mjs';
import {createMultiPoolReservationLedger as make} from '../src/multi-pool-reservation-ledger-v1.mjs';
const MAX=(1n<<64n)-1n;
const COST=[[MAX-1n,2n],[1n,MAX-2n]];
const PLANS=[[0,1,2,2],[3,0,2,4,2,2],[3,0,4,5,2],[3,4,2,0,2],[3,0,2,4,5,2]];
const OUTCOMES=[[1,1,0],[2,1,0],[1,0,1],[1,1,0],[2,0,1]];
function* orders(a,b,prefix=[]){
  if(!a&&!b){yield prefix;return;}
  if(a)yield* orders(a-1,b,[...prefix,0]);
  if(b)yield* orders(a,b-1,[...prefix,1]);
}
let histories=0,steps=0,denied=0,refunds=0,quarantines=0;
for(let a=0;a<PLANS.length;a++)for(let b=0;b<PLANS.length;b++){
  const plans=[PLANS[a],PLANS[b]];
  const before=[histories,steps,denied,refunds,quarantines];
  for(const order of orders(plans[0].length,plans[1].length)){
    const pool=make([MAX,MAX],3);
    const fences=[0,1].map(()=>new SelectContinuationFence({generation:1,maxTickets:1}));
    const tickets=fences.map(f=>f.register(1)),leases=[null,null];
    const receipts=COST.map(v=>pool.reserve(v));
    assert(receipts.every(Boolean));assert.notEqual(receipts[0],receipts[1]);
    const m=[0,1].map(()=>({queued:true,running:false,closed:false,held:true,failed:false}));
    const held=[true,true],failed=[false,false],pos=[0,0];
    for(const i of order){
      const f=fences[i],s=m[i],op=plans[i][pos[i]++];
      switch(op){
        case 0:assert.equal(f.close(),!s.closed);s.closed=true;s.queued=false;break;
        case 1:assert.equal(f.retirementReady,s.closed&&!s.running);break;
        case 2:{
          const expected=s.closed&&!s.running&&s.held&&!s.failed;
          const actual=f.retirementReady&&held[i]&&!failed[i]&&pool.acknowledgeReclaim(receipts[i]);
          assert.equal(actual,expected,'refund gate');
          if(actual){held[i]=false;s.held=false;refunds++;assert.equal(pool.acknowledgeReclaim(receipts[i]),false);}
          else denied++;
          break;
        }
        case 3:leases[i]=f.tryClaim(tickets[i]);assert.equal(leases[i]!==null,s.queued&&!s.closed);s.queued=false;s.running=true;break;
        case 4:assert.equal(leases[i].close(),s.running);s.running=false;assert.equal(leases[i].close(),false);break;
        case 5:assert(f.retirementReady&&held[i]);failed[i]=true;s.failed=true;quarantines++;break;
        default:assert.fail('operation');
      }
      const expected=[0n,0n];
      for(let j=0;j<2;j++){
        assert.equal(fences[j].pendingTickets,Number(m[j].queued));
        assert.equal(fences[j].executing,Number(m[j].running));
        assert.equal(fences[j].retirementReady,m[j].closed&&!m[j].running);
        if(m[j].held)for(let k=0;k<2;k++)expected[k]+=COST[j][k];
      }
      assert.deepEqual(pool.snapshot(),expected,'vector conservation');
      for(let k=0;k<2;k++){
        const req=[null,null];req[k]=1n;const probe=pool.reserve(req);
        assert.equal(probe!==null,expected[k]!==MAX,'capacity');
        if(probe){assert(pool.acknowledgeReclaim(probe));assert(!pool.acknowledgeReclaim(probe));}
        assert.deepEqual(pool.snapshot(),expected);
      }
      steps++;
    }
    assert.deepEqual(pos,plans.map(p=>p.length));histories++;
  }
  let n=1;
  for(let k=1;k<=plans[0].length;k++)n=n*(plans[1].length+k)/k;
  assert.deepEqual([histories,steps,denied,refunds,quarantines].map((v,i)=>v-before[i]),
    [n,n*(plans[0].length+plans[1].length),...OUTCOMES[a].map((v,i)=>n*(v+OUTCOMES[b][i]))],'per-plan census');
}
assert.deepEqual([histories,steps,denied,refunds,quarantines],[9814,108584,31556,10556,9072]);
// Actual asynchronous invocation holds physical execution credit across a STOP.
const pool=make([MAX,MAX],2),f=new SelectContinuationFence({maxTickets:1});
const receipt=pool.reserve([MAX,MAX]),ticket=f.register();
let finish,entered;
const gate=new Promise(resolve=>{finish=resolve;});
const started=new Promise(resolve=>{entered=resolve;});
const running=f.tryInvoke(ticket,async()=>{entered();await gate;});
await started;
assert(f.close());assert(!f.retirementReady);assert.equal(f.executing,1);
assert.equal(pool.reserve([1n,1n]),null);
finish();assert(await running);assert(f.retirementReady);
assert(pool.acknowledgeReclaim(receipt));assert(!pool.acknowledgeReclaim(receipt));
assert.deepEqual(pool.snapshot(),[0n,0n]);
console.log('JS_POOL_COMPOSITION_PASS histories=9814 operations=108584 capacity_probes=217168 denied=31556 refunds=10556 quarantines=9072 async_release=1');
