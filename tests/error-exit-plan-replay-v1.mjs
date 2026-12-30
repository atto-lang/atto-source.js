import { OwnedErrorArena } from '../runtime/error-root-arena-v1.mjs';
function verifyExitReplay(OwnedErrorArena) {
  const queue=[{events:[],used:0,active:[]}];
  let histories=0,exits=0,accepted=0,rejected=0,checks=0;
  const check=(ok,msg)=>{checks++;if(!ok)throw Error(msg);};
  const observe=(a,t)=>{try{return {ok:true,bytes:a.message(t)}}catch(e){return {ok:false,code:e.message}}};
  for(let q=0;q<queue.length;q++) {
    const {events,used,active}=queue[q];histories++;
    for(let outgoing=-1;outgoing<4;outgoing++){
      exits++;
      const a=new OwnedErrorArena(4,5,4),tokens=Array(4).fill(null),values=Array(4).fill(null),retired=[];
      for(let i=0;i<events.length;i++){
        const e=events[i];
        if(e.src===-1){
          // Every allocation has the same prefix, with its own scalar identity.
          const msg=new Uint8Array([0x61,0x30+i]);tokens[e.dst]=a.allocate(e.dst,msg);values[e.dst]=[...msg];msg.fill(0);
        }else{
          const old=tokens[e.src];tokens[e.dst]=a.transfer(old,e.dst);values[e.dst]=values[e.src];retired.push(old);tokens[e.src]=null;values[e.src]=null;
        }
      }
      check(a.liveCells()===active.length,"initial roots");
      for(const token of retired)check(observe(a,token).code==="Stale","retired move");
      for(const slot of active)check(JSON.stringify([...a.message(tokens[slot])])===JSON.stringify(values[slot]),"live bytes");
      const logical=active.includes(outgoing);
      if(outgoing>=0&&!logical){
        rejected++;
        // Missing source must fail without releasing any live root.
        let rejectedCode=null;
        try{a.settleExit(tokens[outgoing],4,...active.map(s=>tokens[s]));}catch(e){rejectedCode=e.message}
        check(rejectedCode==="Foreign","missing outgoing source");
        check(a.liveCells()===active.length,"rejection atomic");
        for(const slot of active)check(JSON.stringify([...a.message(tokens[slot])])===JSON.stringify(values[slot]),"rejected bytes");
        a.releaseScope(...active.map(s=>tokens[s]));
        check(a.liveCells()===0,"retire rejected fixture");
        continue;
      }
      accepted++;
      // Rust plan's release list is already in release order. The arena API
      // takes registration order and reverses internally; do not reverse twice.
      const releaseOrder=active.filter(s=>s!==outgoing).slice().reverse();
      const registrationOrder=releaseOrder.slice().reverse().map(s=>tokens[s]);
      if(outgoing===-1){
        a.releaseScope(...registrationOrder);
        check(a.liveCells()===0,"return retires all");
      }else{
        const source=tokens[outgoing],expected=values[outgoing];
        const result=a.settleExit(source,4,...registrationOrder);
        check(a.liveCells()===1,"only outgoing cell survives");
        check(JSON.stringify([...a.message(result)])===JSON.stringify(expected),"outgoing message");
        check(observe(a,source).code==="Stale","outgoing transfer invalidates old token");
        a.release(result);check(a.liveCells()===0,"outgoing final release");
      }
      for(const slot of active)check(observe(a,tokens[slot]).code==="Stale","old root stale");
    }
    if(events.length===4)continue;
    for(let dst=0;dst<4;dst++)if((used&(1<<dst))===0)for(const src of [-1,...active]){
      queue.push({events:[...events,{src,dst}],used:used|(1<<dst),active:[...active.filter(s=>s!==src),dst]});
    }
  }
  return {histories,exits,accepted,rejected,checks};
}
console.log(JSON.stringify(verifyExitReplay(OwnedErrorArena)));
