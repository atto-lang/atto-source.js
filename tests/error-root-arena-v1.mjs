import { ErrorRootArena } from '../runtime/error-root-arena-v1.mjs';
function verifyErrorArena() {
  let checks=0,operations=0,rejections=0;
  const assert=(ok,why)=>{checks++;if(!ok)throw new Error(why);};
  const attempt=fn=>{try{return {ok:true,value:fn()};}catch(e){return {ok:false,error:e.message};}};
  const deny=(fn,code)=>{const r=attempt(fn);assert(!r.ok&&r.error===code,"expected "+code+" got "+JSON.stringify(r));rejections++;};
  const a=new ErrorRootArena(1,3);
  for(let i=0;i<10000;i++) {
    const x=a.allocate(0,BigInt(i)),p=a.pin(x,1);
    assert(a.sameIdentity(x,p),"pin identity");
    a.release(x);deny(()=>a.message(x),"Stale");deny(()=>a.allocate(0,7n),"Exhausted");
    const c=a.transfer(p,2);deny(()=>a.message(p),"Stale");
    assert(a.message(c)===BigInt(i),"message preservation");a.release(c);
    deny(()=>a.release(c),"Stale");assert(a.liveCells()===0,"reclamation");operations+=5;
  }
  const f=new ErrorRootArena(2,3),other=new ErrorRootArena(2,3);
  const x=f.allocate(0,9n),y=f.allocate(1,9n);
  assert(!f.sameIdentity(x,y),"equal message not identity");
  const p=f.pin(x,2);f.release(p);const q=f.pin(x,2);
  deny(()=>f.release(p),"Stale");deny(()=>other.release(q),"Foreign");deny(()=>f.release(Object.create(Object.getPrototypeOf(q))),"Foreign");
  deny(()=>f.transfer(x,1),"Occupied");deny(()=>f.pin(x,3),"Bounds");
  assert(f.sameIdentity(x,q)&&f.liveCells()===2,"failed operations preserve state");
  const e=new ErrorRootArena(1,2,2n);const r=e.allocate(0,1n);e.release(r);const s=e.allocate(0,2n);e.release(s);
  deny(()=>e.allocate(0,3n),"GenerationExhausted");deny(()=>e.allocate(1,3n),"Exhausted");assert(e.liveCells()===0,"retirement");
  // Independent logical-root oracle: model ownership by object identifiers,
  // not by physical slot addresses or generation encoding.
  for(let seed=1;seed<=4096;seed++) {
    let rand=seed,seq=0;
    const next=()=>{rand=(Math.imul(rand,1664525)+1013904223)>>>0;return rand;};
    const arena=new ErrorRootArena(2,3),roots=[null,null,null],history=[];
    for(let step=0;step<24;step++){
      const op=(next()>>>16)%4,src=(next()>>>16)%3,dst=(next()>>>16)%3;
      const old=roots[src],occupied=roots[dst]!==null,live=new Set(roots.filter(Boolean).map(r=>r.id)).size;
      const message=BigInt((next()>>>16)%3);
      const stale=history.length&&(next()>>>16)%4===0;
      const witness=stale?history[(next()>>>16)%history.length]:old;
      const valid=witness!==null&&witness!==undefined&&roots[witness.slot]===witness;
      let expected,actual;
      if(op===0){expected=occupied?"Occupied":live===2?"Exhausted":null;actual=attempt(()=>arena.allocate(dst,message));}
      else if(op===1){expected=!witness?"Foreign":!valid?"Stale":occupied?"Occupied":null;actual=attempt(()=>arena.transfer(witness?.token,dst));}
      else if(op===2){expected=!witness?"Foreign":!valid?"Stale":occupied?"Occupied":null;actual=attempt(()=>arena.pin(witness?.token,dst));}
      else{expected=!witness?"Foreign":!valid?"Stale":null;actual=attempt(()=>arena.release(witness?.token));}
      operations++;
      assert(expected===null?actual.ok:!actual.ok&&actual.error===expected,"oracle transition "+seed+":"+step+" "+expected+" "+actual.error);
      if(expected!==null)rejections++;
      else if(op===3)roots[witness.slot]=null;
      else {
        if(op===1)roots[witness.slot]=null;
        const record={id:op===0?++seq:witness.id,slot:dst,message:op===0?message:witness.message,token:actual.value};
        roots[dst]=record;history.push(record);
      }
      assert(arena.liveCells()===new Set(roots.filter(Boolean).map(r=>r.id)).size,"live cell conservation");
      for(const record of history) {
        const got=attempt(()=>arena.message(record.token)),isLive=roots[record.slot]===record;
        assert(isLive?got.ok&&got.value===record.message:!got.ok&&got.error==="Stale","token liveness or message");
      }
      for(const l of roots)for(const r of roots)if(l&&r)assert(arena.sameIdentity(l.token,r.token)===(l.id===r.id),"identity");
    }
  }
  return {checks,operations,rejections,histories:4096,reuseCycles:10000};
}
const receipt=verifyErrorArena();
console.log(JSON.stringify(receipt));
