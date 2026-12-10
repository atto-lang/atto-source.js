// Independent bounded accounting abstraction, not native refinement.
function explore(mode="correct"){
  const cap=[3,3], limits=[[3,2],[2,3]], charge=[[2,1],[1,2]];
  const start={root:[0,0],child:[[0,0],[0,0]],slots:[{active:false,child:0,gen:0},{active:false,child:0,gen:0}]};
  const key=JSON.stringify,seen=new Set([key(start)]),queue=[start];
  let edges=0,transfers=0,denials=0;
  const fits=(u,c,b)=>c.every((x,p)=>u[p]+x<=b[p]);
  const adjust=(v,c,sign)=>c.forEach((x,p)=>v[p]+=sign*x);
  for(let i=0;i<queue.length;i++){
    const s=queue[i];
    for(let j=0;j<2;j++)for(let dst=0;dst<2;dst++)for(let token=0;token<=4;token++)for(const op of ["admit","move","retire"]){
      edges++;
      const n=JSON.parse(key(s)),a=n.slots[j],c=charge[j];
      const valid=a.active&&(mode==="stale"||token===a.gen);
      let accepted=false;
      if(op==="admit"&&!a.active&&a.gen<4&&fits(n.root,c,cap)&&fits(n.child[dst],c,limits[dst])){
        a.active=true;a.child=dst;a.gen++;adjust(n.root,c,1);adjust(n.child[dst],c,1);accepted=true;
      }
      if(op==="move"&&valid&&a.gen<4&&a.child!==dst&&(mode==="destination"||fits(n.child[dst],c,limits[dst]))){
        adjust(n.child[a.child],c,-1);adjust(n.child[dst],c,1);
        if(mode==="root-transfer")adjust(n.root,c,-1);
        a.child=dst;a.gen++;accepted=true;transfers++;
      }
      if(op==="retire"&&valid){
        adjust(n.root,c,-1);adjust(n.child[a.child],c,-1);a.active=false;accepted=true;
      }
      if(!accepted)denials++;
      const expected=[[0,0],[0,0]];
      n.slots.forEach((v,k)=>{if(v.active)adjust(expected[v.child],charge[k],1)});
      const root=expected[0].map((x,p)=>x+expected[1][p]);
      const safe=key(expected)===key(n.child)&&key(root)===key(n.root)&&fits([0,0],root,cap)&&expected.every((v,k)=>fits([0,0],v,limits[k]));
      if(!safe||(op==="move"&&key(n.root)!==key(s.root))||(op!=="admit"&&token!==s.slots[j].gen&&key(n)!==key(s))||(!accepted&&key(n)!==key(s)))return {ok:false,mode,states:i+1,edges,op,token,dst,j};
      const k=key(n);if(!seen.has(k)){seen.add(k);queue.push(n);}
    }
  }
  return {ok:true,mode,states:queue.length,edges,transfers,denials};
}
const results=["correct","stale","destination","root-transfer"].map(explore);
if(!results[0].ok||results.slice(1).some(x=>x.ok)) throw new Error(JSON.stringify(results));
console.log(JSON.stringify(results));
