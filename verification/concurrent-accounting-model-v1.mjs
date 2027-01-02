// Bounded, independent logical reference. Not a production runtime proof.
// Two owners, two heterogeneous pools, two incarnations per owner.
function checkAccounting(mode = "correct") {
  const charges = [[2,1],[1,2]];
  const capacities = [[3,3],[2,3],[3,2],[2,2]];
  let states = 0, edges = 0, denials = 0, stale = 0;
  const copy = s => JSON.parse(JSON.stringify(s));
  const key = s => JSON.stringify(s);
  for (const cap of capacities) {
    const initial = {closed:false,expired:false,used:[0,0],slots:[{gen:0,active:false,mask:0,cancelled:false},{gen:0,active:false,mask:0,cancelled:false}]};
    const seen = new Set([key(initial)]), queue = [initial];
    for (let cursor=0; cursor<queue.length; cursor++) {
      const s=queue[cursor]; states++;
      const events = [{kind:"close"},{kind:"timeout"}];
      for(let i=0;i<2;i++){
        events.push({kind:"admit",i},{kind:"cancel",i},{kind:"retire",i});
        for(let gen=0;gen<=2;gen++)for(let bit=1;bit<=2;bit++) events.push({kind:"release",i,gen,bit});
      }
      for(const e of events){
        edges++;
        const n=copy(s), a=e.i===undefined?null:n.slots[e.i];
        const c=e.i===undefined?null:charges[e.i];
        if(e.kind==="close")n.closed=true;
        if(e.kind==="timeout"&&s.closed)n.expired=true;
        if(e.kind==="admit"&&!s.closed&&!a.active&&a.gen<2){
          if(n.used[0]+c[0]<=cap[0]&&(mode==="omit-second-bound"||n.used[1]+c[1]<=cap[1])){
            a.gen++;a.active=true;a.mask=3;a.cancelled=false;
            n.used[0]+=c[0];n.used[1]+=c[1];
          }else denials++;
        }
        if(e.kind==="cancel"&&a.active)a.cancelled=true;
        if(e.kind==="release"&&a.active){
          if(e.gen!==a.gen)stale++;
          if((e.gen===a.gen||mode==="stale-release")&&(a.mask&e.bit)){
            a.mask &= ~e.bit;
            if(mode==="early-refund"&&a.mask!==0){n.used[0]-=c[0];n.used[1]-=c[1];}
          }
        }
        if(e.kind==="retire"&&a.active&&a.mask===0){
          a.active=false;a.cancelled=false;n.used[0]-=c[0];n.used[1]-=c[1];
        }
        if(e.kind==="retire"&&mode==="duplicate-refund"&&!s.slots[e.i].active&&a.gen>0){
          n.used[0]-=c[0];n.used[1]-=c[1];
        }
        const fail = reason => ({ok:false,mode,reason,cap,event:e,before:s,after:n,states,edges});
        if(n.closed===false&&s.closed)return fail("admission closure reversed");
        if(e.kind==="release"&&e.gen!==s.slots[e.i].gen&&key(s)!==key(n))return fail("stale completion mutated state");
        if((e.kind==="close"||e.kind==="cancel"||e.kind==="timeout"||e.kind==="release")&&key(n.used)!==key(s.used))return fail("non-retirement event changed accounting");
        for(let p=0;p<2;p++){
          const expected=n.slots.reduce((sum,slot,i)=>sum+(slot.active?charges[i][p]:0),0);
          if(n.used[p]!==expected||n.used[p]<0||n.used[p]>cap[p])return fail("pool conservation or capacity");
        }
        if(n.slots.some(x=>!x.active&&x.mask!==0))return fail("backing ownership without reservation");
        const k=key(n);if(!seen.has(k)){seen.add(k);queue.push(n);}
      }
    }
  }
  return {ok:true,mode,states,edges,denials,stale};
}
const modes = ["correct","early-refund","omit-second-bound","stale-release","duplicate-refund"];
const results = modes.map(checkAccounting);
if (!results[0].ok || results.slice(1).some(x => x.ok)) throw new Error(JSON.stringify(results));
console.log(JSON.stringify(results));
