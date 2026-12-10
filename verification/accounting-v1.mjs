import assert from 'node:assert/strict';
let cases=0;
for(let x=1;x<=4;x++)for(let block=1;block<=2;block++)for(let cancel=0;cancel<4;cancel++){
  const a=[2*x,3*x],b=[5*x,7*x],peer=[11,13];
  const sum=(...v)=>v.reduce((p,q)=>[p[0]+q[0],p[1]+q[1]],[0,0]);
  const cap=sum(a,b,peer);
  console.log([x,block,cancel,cap,cap,sum(a,peer),cap,sum(b,peer),[0,0]].join('\t'));cases++;
}
assert.equal(cases,32);
