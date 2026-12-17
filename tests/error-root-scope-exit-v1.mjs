import { ErrorRootArena } from '../runtime/error-root-arena-v1.mjs';
function verifyScopeExit(ErrorRootArena) {
  let cases=0,checks=0,accepted=0,rejected=0;
  const check=(ok,why)=>{checks++;if(!ok)throw new Error(why);};
  const attempt=fn=>{try{return {ok:true,value:fn()};}catch(e){return {ok:false,error:e.message};}};
  const lists=[[]];
  for(let len=1;len<=3;len++) {
    for(let n=0;n<6**len;n++) {
      let v=n,row=[];
      for(let j=0;j<len;j++){row.push(v%6);v=Math.floor(v/6);}
      lists.push(row);
    }
  }
  for(const mode of ["normal","exception"]) for(const dst of [0,3,4,5]) for(const list of lists) {
    const a=new ErrorRootArena(2,5),b=new ErrorRootArena(1,1);
    const x=a.allocate(0,9n),y=a.allocate(1,9n),p=a.pin(x,2),w=a.pin(x,3);
    const stale=a.pin(y,4);a.release(stale);const foreign=b.allocate(0,99n);
    const tokens=[x,y,p,w,stale,foreign],ids=[0,1,0,0,-1,-1];
    let want=null,seen=new Set();
    if(mode==="exception")want=dst===5?"Bounds":dst!==4?"Occupied":null;
    if(want===null)for(const idx of list){
      want=idx===4?"Stale":idx===5?"Foreign":mode==="exception"&&idx===2?"PreservedRoot":seen.has(idx)?"DuplicateRoot":null;
      if(want!==null)break;seen.add(idx);
    }
    const got=attempt(()=>mode==="normal"?a.releaseScope(...list.map(i=>tokens[i])):a.settleExit(p,dst,...list.map(i=>tokens[i])));
    cases++;check(want===null?got.ok:!got.ok&&got.error===want,`transition ${mode} ${dst} ${list} ${want} ${got.error}`);
    if(want===null)accepted++;else rejected++;
    const live=[];
    for(let i=0;i<4;i++) {
      const alive=want!==null||(!seen.has(i)&&!(mode==="exception"&&i===2));
      const observed=attempt(()=>a.message(tokens[i]));
      check(alive?observed.ok&&observed.value===9n:!observed.ok&&observed.error==="Stale","root lifetime");
      if(alive)live.push([tokens[i],ids[i]]);
    }
    if(want===null&&mode==="exception")live.push([got.value,0]);
    check(a.liveCells()===new Set(live.map(x=>x[1])).size,"cell conservation");
    for(const [l,lid] of live)for(const [r,rid] of live)check(a.sameIdentity(l,r)===(lid===rid),"identity");
    a.releaseScope(...live.map(x=>x[0]));check(a.liveCells()===0,"final reclamation");
  }
  return {cases,checks,accepted,rejected};
}
console.log(JSON.stringify(verifyScopeExit(ErrorRootArena)));
