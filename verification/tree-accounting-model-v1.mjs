// Independent bounded logical model. Not production runtime refinement.
function treeModel(mode="correct"){
  const parent=[0,0,0,1,2,4],cap=[[3,3],[2,2],[3,3],[2,2],[2,3],[3,3]],q=[[2,1],[1,2]];
  const start={used:parent.map(()=>[0,0]),slots:q.map(()=>({node:0,gen:0,active:false}))};
  const path=n=>{const a=[];for(;;){a.push(n);if(n===0)return a;n=parent[n];}};
  const key=JSON.stringify, seen=new Set([key(start)]),todo=[start];
  let edges=0,moves=0,denials=0;
  for(let k=0;k<todo.length;k++){
    const s=todo[k];
    for(let i=0;i<2;i++)for(let dst=0;dst<parent.length;dst++)for(let gen=0;gen<=3;gen++)for(const op of ["admit","transfer","retire"]){
      edges++;const n=JSON.parse(key(s)),a=n.slots[i],old=a.active?path(a.node):[];
      const valid=a.active&&(mode==="stale"||gen===a.gen);
      const dest=op==="retire"?[]:path(dst);
      const fits=dest.every(v=>old.includes(v)||(mode==="skip-ancestor"&&v===4)||q[i].every((c,p)=>n.used[v][p]+c<=cap[v][p]));
      const accepted=op==="admit"?!a.active&&a.gen<3&&fits:op==="transfer"?valid&&a.node!==dst&&a.gen<3&&fits:valid;
      if(accepted){
        for(const v of old)if(!dest.includes(v)||mode==="common")q[i].forEach((c,p)=>n.used[v][p]-=c);
        for(const v of dest)if(!old.includes(v))q[i].forEach((c,p)=>n.used[v][p]+=c);
        if(op==="retire")a.active=false;else{a.active=true;a.node=dst;a.gen++;if(op==="transfer")moves++;}
      }else denials++;
      const expected=parent.map(()=>[0,0]);
      n.slots.forEach((v,j)=>{if(v.active)for(const t of path(v.node))q[j].forEach((c,p)=>expected[t][p]+=c);});
      if(key(expected)!==key(n.used)||expected.some((v,j)=>v.some((c,p)=>c<0||c>cap[j][p]))||(!accepted&&key(n)!==key(s))||(op!=="admit"&&gen!==s.slots[i].gen&&key(n)!==key(s)))return {ok:false,mode,states:k+1,edges,op,i,dst,gen};
      const h=key(n);if(!seen.has(h)){seen.add(h);todo.push(n);}
    }
  }
  return {ok:true,mode,states:todo.length,edges,moves,denials};
}
const modes=["correct","stale","common","skip-ancestor"];
const results=modes.map(treeModel);
if(!results[0].ok||results.slice(1).some(x=>x.ok))throw new Error(JSON.stringify(results));
console.log(JSON.stringify(results));
