function checkSaturation() {
  // Abstract completed-call histories, not an implementation or concurrent observation proof.
  const stats={cases:0,checks:0,violations:0,mutants:{wrap:0,early:0,clear:0,rejected:0,wrongExit:0}};
  const variants=Object.keys(stats.mutants);
  const events=['normal','exceptional','rejected'];
  function transition(state,event,cap,variant) {
    const s={...state};
    if(variant==='clear')s.saturated=false;
    if(event==='rejected'&&variant!=='rejected')return s;
    const increment=k=>{
      if(s[k]===cap){if(variant==='wrap')s[k]=0;else s.saturated=true;}
      else {s[k]++;if(variant==='early'&&s[k]===cap)s.saturated=true;}
    };
    increment('entered');
    increment(event==='exceptional'&&variant!=='wrongExit'?'exceptional':'normal');
    return s;
  }
  const equal=(a,b)=>a.entered===b.entered&&a.normal===b.normal&&a.exceptional===b.exceptional&&a.saturated===b.saturated;
  for(let cap=1;cap<=4;cap++){
    const empty={entered:0,normal:0,exceptional:0,saturated:false};
    function walk(depth,normal,exceptional,states){
      if(!depth){stats.cases++;return;}
      for(const event of events){
        const n=normal+(event==='normal'?1:0),e=exceptional+(event==='exceptional'?1:0);
        const expected={entered:Math.min(cap,n+e),normal:Math.min(cap,n),exceptional:Math.min(cap,e),saturated:n+e>cap};
        const next=states.map((s,i)=>transition(s,event,cap,i===0?'':variants[i-1]));
        stats.checks++;
        if(!equal(next[0],expected))stats.violations++;
        variants.forEach((v,i)=>{if(!equal(next[i+1],expected))stats.mutants[v]++;});
        walk(depth-1,n,e,next);
      }
    }
    walk(8,0,0,[empty,...variants.map(()=>empty)]);
  }
  if(stats.violations!==0||stats.cases!==26244||Object.values(stats.mutants).some(x=>!x))throw Error('saturation reference mismatch');
  return stats;
}
console.log(JSON.stringify(checkSaturation()));
