// Restricted compiler-owned checked-exit reference, not guest admission.
export function validateCheckedExitMirV1(wire){
  // Trusted compiler-produced JSON only. No proof of producer completeness,
  // nominal handler matching, physical destruction, or guest lowering.
  const fail=reason=>{throw Error('E_CBC_EXIT: '+reason)};
  const obj=(x,keys)=>x!==null&&typeof x==='object'&&!Array.isArray(x)&&Object.keys(x).length===keys.length&&keys.every(k=>Object.hasOwn(x,k));
  const int=(x,max)=>Number.isSafeInteger(x)&&x>=0&&x<=max;
  if(typeof wire!=='string'||wire.length>1048576)fail('wire budget');
  const g=JSON.parse(wire);
  if(!obj(g,['resources','entry','nodes'])||!int(g.resources,256)||!Array.isArray(g.nodes)||g.nodes.length<1||g.nodes.length>4097||!int(g.entry,g.nodes.length-1))fail('graph shape');
  const channels=['NORMAL','THROW','RAISE','CANCEL','PANIC'];
  const events=['KEEP','THROW','RAISE','CANCEL','PANIC','HANDLE_THROW','HANDLE_RAISE'];
  const exits=['NONE','RETURN','CANCELLED','PANICKED'];
  let ops=0,edges=0;
  for(const n of g.nodes){
    if(!obj(n,['channel','ops','edges','exit'])||!channels.includes(n.channel)||!exits.includes(n.exit)||!Array.isArray(n.ops)||!Array.isArray(n.edges))fail('node shape');
    ops+=n.ops.length;edges+=n.edges.length;if(ops>65536||edges>32768)fail('work budget');
    for(const op of n.ops)if(!Array.isArray(op)||op.length!==2||!['ACQUIRE','USE','CONSUME'].includes(op[0])||!int(op[1],g.resources-1))fail('operation');
    const seen=new Set();
    for(const e of n.edges){if(!Array.isArray(e)||e.length!==2||!int(e[0],g.nodes.length-1)||!events.includes(e[1])||seen.has(e[0]))fail('edge');seen.add(e[0]);}
  }
  if(g.nodes[g.entry].channel!=='NORMAL')fail('entry');
  function next(c,e){
    if(e==='KEEP')return c;
    if(c==='NORMAL'&&['THROW','RAISE','CANCEL','PANIC'].includes(e))return e;
    if(c==='THROW'&&e==='HANDLE_THROW'||c==='RAISE'&&e==='HANDLE_RAISE')return 'NORMAL';
    fail('channel transition');
  }
  const pending=g.nodes.map(n=>n.channel!=='NORMAL'),indeg=g.nodes.map(()=>0);
  for(let i=0;i<g.nodes.length;i++){
    const n=g.nodes[i];
    if(n.edges.length===0){
      if(({NORMAL:'RETURN',CANCEL:'CANCELLED',PANIC:'PANICKED'})[n.channel]!==n.exit)fail('terminal');
    }else if(n.exit!=='NONE')fail('nonterminal exit');
    for(const [j,e] of n.edges){
      if(next(n.channel,e)!==g.nodes[j].channel)fail('edge channel');
      if(pending[i]&&pending[j])indeg[j]++;
    }
  }
  const ready=[];for(let i=0;i<pending.length;i++)if(pending[i]&&indeg[i]===0)ready.push(i);
  for(let k=0;k<ready.length;k++)for(const [j] of g.nodes[ready[k]].edges)if(pending[j]&&--indeg[j]===0)ready.push(j);
  if(ready.length!==pending.filter(Boolean).length)fail('pending cycle');
  const incoming=new Map([[g.entry,0n]]),todo=[g.entry];
  for(let k=0;k<todo.length;k++){
    const i=todo[k],n=g.nodes[i];let live=incoming.get(i);
    for(const [op,slot] of n.ops){
      const bit=1n<<BigInt(slot),owned=(live&bit)!==0n;
      if(op==='ACQUIRE'){if(owned)fail('duplicate acquire');live|=bit;}
      else {if(!owned)fail('missing owner');if(op==='CONSUME')live&=~bit;}
    }
    if(!n.edges.length&&live!==0n)fail('live terminal');
    for(const [j] of n.edges){
      if(incoming.has(j)){if(incoming.get(j)!==live)fail('ownership join');}
      else{incoming.set(j,live);todo.push(j);}
    }
  }
  if(incoming.size!==g.nodes.length)fail('unreachable');
  for(const n of g.nodes){for(const a of n.ops)Object.freeze(a);for(const e of n.edges)Object.freeze(e);Object.freeze(n.ops);Object.freeze(n.edges);Object.freeze(n);}
  Object.freeze(g.nodes);return Object.freeze(g);
}
