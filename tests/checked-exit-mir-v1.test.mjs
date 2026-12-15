import {validateCheckedExitMirV1} from '../src/checked-exit-mir-v1.mjs';
function testCheckedExit(validate){
  const channels=['NORMAL','THROW','RAISE','CANCEL','PANIC'];
  const events=['KEEP','THROW','RAISE','CANCEL','PANIC','HANDLE_THROW','HANDLE_RAISE'];
  const exits=['NONE','RETURN','CANCELLED','PANICKED'];
  const operations=[[],[['ACQUIRE',0]],[['USE',0]],[['CONSUME',0]],[['ACQUIRE',0],['CONSUME',0]]];
  const accept=g=>{try{validate(JSON.stringify(g));return true}catch{return false}};
  // Independent tiny oracle: explicit transition table; enumerate reachable
  // (node,owned) states and reject divergent incoming ownership. Detect
  // pending loops by checking whether a pending path returns to its start.
  const transition={NORMAL:{KEEP:'NORMAL',THROW:'THROW',RAISE:'RAISE',CANCEL:'CANCEL',PANIC:'PANIC'},THROW:{KEEP:'THROW',HANDLE_THROW:'NORMAL'},RAISE:{KEEP:'RAISE',HANDLE_RAISE:'NORMAL'},CANCEL:{KEEP:'CANCEL'},PANIC:{KEEP:'PANIC'}};
  function oracle(g){
    const ns=g.nodes;if(ns[0].channel!=='NORMAL')return false;
    for(let i=0;i<ns.length;i++){
      const n=ns[i];
      if(n.edges.length? n.exit!=='NONE': ![['NORMAL','RETURN'],['CANCEL','CANCELLED'],['PANIC','PANICKED']].some(([c,x])=>c===n.channel&&x===n.exit))return false;
      for(const [j,e] of n.edges)if(transition[n.channel][e]!==ns[j].channel)return false;
      if(n.channel!=='NORMAL'){
        const seen=new Set(),q=n.edges.map(e=>e[0]).filter(j=>ns[j].channel!=='NORMAL');
        while(q.length){const j=q.pop();if(j===i)return false;if(seen.has(j))continue;seen.add(j);q.push(...ns[j].edges.map(e=>e[0]).filter(k=>ns[k].channel!=='NORMAL'));}
      }
    }
    const q=[[0,false]],seen=new Set(),owners=new Map();
    while(q.length){
      let [i,owned]=q.pop();const key=i+':'+owned;
      if(seen.has(key))continue;seen.add(key);
      if(owners.has(i)&&owners.get(i)!==owned)return false;
      owners.set(i,owned);
      for(const [op] of ns[i].ops){if(op==='ACQUIRE'){if(owned)return false;owned=true;}else{if(!owned)return false;if(op==='CONSUME')owned=false;}}
      if(!ns[i].edges.length&&owned)return false;
      for(const [j] of ns[i].edges)q.push([j,owned]);
    }
    return owners.size===ns.length;
  }
  let cases=0,pass=0,reject=0;
  for(const c of channels)for(const a of operations)for(const b of operations)for(const e of events)for(const x of exits)for(const back of [null,...events]) {
    const g={resources:1,entry:0,nodes:[{channel:'NORMAL',ops:a,edges:[[1,e]],exit:'NONE'},{channel:c,ops:b,edges:back===null?[]:[[0,back]],exit:x}]};
    const want=oracle(g),got=accept(g);if(want!==got)throw Error('oracle mismatch '+JSON.stringify(g));
    cases++;if(got)pass++;else reject++;
  }
  const node=(channel,ops,edges,exit='NONE')=>({channel,ops,edges,exit});
  const graph=nodes=>({resources:1,entry:0,nodes});
  const acq=operations[1],drop=operations[3];
  const valid=graph([node('NORMAL',acq,[[1,'THROW']]),node('THROW',drop,[[2,'HANDLE_THROW']]),node('NORMAL',[],[],'RETURN')]);
  if(!accept(valid))throw Error('valid throw rejected');
  const snapshot=validate(JSON.stringify(valid));if(!Object.isFrozen(snapshot.nodes[0].edges[0]))throw Error('mutable edge');
  const bad=[
    graph([node('NORMAL',acq,[[1,'THROW']]),node('THROW',drop,[],'RETURN')]),
    graph([node('NORMAL',acq,[[1,'CANCEL']]),node('CANCEL',[],[],'CANCELLED')]),
    graph([node('NORMAL',acq,[[1,'PANIC']]),node('PANIC',drop,[[2,'HANDLE_THROW']]),node('NORMAL',[],[],'RETURN')]),
    graph([node('NORMAL',acq,[[1,'RAISE']]),node('RAISE',[],[[1,'KEEP'],[2,'HANDLE_RAISE']]),node('NORMAL',drop,[],'RETURN')]),
    graph([node('NORMAL',acq,[[1,'THROW'],[2,'KEEP']]),node('THROW',drop,[[2,'HANDLE_THROW']]),node('NORMAL',drop,[],'RETURN')]),
    graph([node('NORMAL',[],[[1,'KEEP'],[1,'KEEP']]),node('NORMAL',[],[],'RETURN')]),
    graph([node('NORMAL',[['ACQUIRE',1]],[],'RETURN')]),
    {...valid,extra:true},
    {...valid,resources:257},
    {...valid,nodes:Array(4098).fill(valid.nodes[0])}
  ];
  for(const g of bad)if(accept(g))throw Error('negative control accepted');
  return {cases,pass,reject,positive:1,negative:bad.length,immutable:true};
}
console.log(JSON.stringify(testCheckedExit(validateCheckedExitMirV1)));
