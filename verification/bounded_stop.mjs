// MODEL_ONLY: enumerate the existing STOP aggregate model; no runtime refinement claim.
import assert from 'node:assert/strict';
function* compositions(total,count){
    if(count===1){yield [total];return;}
    for(let first=0;first<=total;first++)for(const rest of compositions(total-first,count-1))yield [first,...rest];
}
function valid(s,accepted,capacity,carriers){
    const [q,r,d,o,done,retired,w,p,returned]=s;
    return s.slice(0,8).every(x=>Number.isSafeInteger(x)&&x>=0)&&q<=capacity&&w<=carriers&&r+p<=w&&q+r+d+o+done+retired===accepted&&(!returned||(q===0&&d===0));
}
function rank([q,r,d,o,,,w,p,returned]){return 2*q+r+d+o+w+p+Number(!returned);}
function physical([q,r,d,o,,,w,p]){return q+r+d+o+w+p===0;}
function* successors([q,r,d,o,done,retired,w,p,returned]){
    if(q&&p)yield ['claim',[q-1,r+1,d,o,done,retired,w,p-1,returned]];
    if(q&&!returned)yield ['remove-own',[q-1,r,d+1,o,done,retired,w,p,returned]];
    if(q)yield ['remove-other',[q-1,r,d,o+1,done,retired,w,p,returned]];
    if(d)yield ['settle-own',[q,r,d-1,o,done,retired+1,w,p,returned]];
    if(o)yield ['settle-other',[q,r,d,o-1,done,retired+1,w,p,returned]];
    if(r)yield ['finish',[q,r-1,d,o,done+1,retired,w,p,returned]];
    if(p)yield ['abandon',[q,r,d,o,done,retired,w,p-1,returned]];
    if(w>r+p)yield ['exit',[q,r,d,o,done,retired,w-1,p,returned]];
    if(!returned&&q===0&&d===0)yield ['return-own',[q,r,d,o,done,retired,w,p,true]];
}
let states=0,transitions=0,returnedNotPhysical=0;
const kinds=new Map();
for(let accepted=0;accepted<=8;accepted++)for(let capacity=1;capacity<=4;capacity++)for(let carriers=1;carriers<=4;carriers++){
    for(const tasks of compositions(accepted,6)){
        const [q,r,,,done,retired]=tasks;
        if(q>capacity)continue;
        for(let w=r;w<=carriers;w++)for(let p=0;p<=w-r;p++)for(const returned of [false,true]){
            const s=[...tasks,w,p,returned];
            if(!valid(s,accepted,capacity,carriers))continue;
            states++;
            const rs=rank(s),edges=[...successors(s)];
            assert(rs>=0);assert.equal(edges.length>0,rs>0);
            assert.equal(rs===0,physical(s)&&returned);
            assert(!physical(s)||done+retired===accepted);
            if(returned&&!physical(s))returnedNotPhysical++;
            for(const [name,t] of edges){
                transitions++;kinds.set(name,(kinds.get(name)??0)+1);
                assert(valid(t,accepted,capacity,carriers));assert(rank(t)<rs);
                assert(!physical(s)||physical(t));assert(!returned||t[8]);assert(t[0]<=q);
            }
        }
    }
}
assert.deepEqual([states,transitions,returnedNotPhysical],[255826,995310,35716]);
assert.deepEqual([...kinds.keys()].sort(),['abandon','claim','exit','finish','remove-other','remove-own','return-own','settle-other','settle-own']);
console.log(`STOP_BOUNDED_PASS states=${states} transitions=${transitions} returned_not_physical=${returnedNotPhysical} kinds=${kinds.size}`);
console.log(JSON.stringify(Object.fromEntries([...kinds.entries()].sort())));
