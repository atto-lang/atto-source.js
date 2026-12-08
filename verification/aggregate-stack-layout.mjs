// Logical layout reference only; not JS engine physical stack or compiler lowering.
import assert from "node:assert/strict";
const up=(n,a)=>Math.ceil(n/a)*a;
const live=(x,y)=>x.b<y.e&&y.b<x.e;
function plan(v,budget){
 if(!Number.isSafeInteger(budget)||budget<0||budget>65536||v.length>256)return null;
 if(v.some(x=>![x.b,x.e,x.n,x.a].every(Number.isSafeInteger)||x.b<0||x.e<=x.b||x.n<=0||x.n>65536||x.a<1||x.a>64||(x.a&(x.a-1))!==0))return null;
 const align=Math.max(1,...v.map(x=>x.a)),offsets=v.map(()=>-1),order=v.map((_,i)=>i).sort((i,j)=>v[i].b-v[j].b||i-j);
 let peak=0,active=[];
 for(const i of order){
  const x=v[i];active=active.filter(j=>v[j].e>x.b).sort((i,j)=>offsets[i]-offsets[j]);let p=0;
  for(const j of active){p=up(p,x.a);if(p<=offsets[j]&&x.n<=offsets[j]-p)break;p=Math.max(p,offsets[j]+v[j].n);}
  p=up(p,x.a);if(p>budget||x.n>budget-p)return null;
  peak=Math.max(peak,p+x.n);if(up(peak,align)>budget)return null;offsets[i]=p;active.push(i);
 }return {offsets,bytes:up(peak,align),align};
}
function oracle(v,budget){
 const offsets=v.map(()=>-1),align=Math.max(1,...v.map(x=>x.a));let peak=0;
 for(const i of v.map((_,i)=>i).sort((i,j)=>v[i].b-v[j].b||i-j)){
  const x=v[i];let found=-1;
  for(let p=0;p+x.n<=budget;p++){
   if(p%x.a)continue;
   if(v.every((y,j)=>offsets[j]<0||!live(x,y)||p+x.n<=offsets[j]||offsets[j]+y.n<=p)){found=p;break;}
  }
  if(found<0)return null;
  offsets[i]=found;peak=Math.max(peak,found+x.n);
  if(Math.ceil(peak/align)*align>budget)return null;
 }return {offsets,bytes:Math.ceil(peak/align)*align,align};
}
const L=(b,e,n,a)=>({b,e,n,a}),options=[];
for(let b=0;b<3;b++)for(let e=b+1;e<=3;e++)for(const n of [1,3,8])for(const a of [1,2,4])options.push(L(b,e,n,a));
let cases=0,accepted=0,rejected=0;
for(const a of options)for(const b of options)for(const c of options)for(const budget of [0,8,16,32]){
 const v=[a,b,c],p=plan(v,budget),o=oracle(v,budget);
 assert.deepEqual(p,o);cases++;
 if(!p){rejected++;continue;}accepted++;
 for(let i=0;i<3;i++){assert.equal(p.offsets[i]%v[i].a,0);assert(p.offsets[i]+v[i].n<=p.bytes);
 for(let j=0;j<i;j++)if(live(v[i],v[j]))assert(p.offsets[i]+v[i].n<=p.offsets[j]||p.offsets[j]+v[j].n<=p.offsets[i]);}
}
assert.equal(plan([L(0,1,65536,64)],65536).bytes,65536);
assert.equal(plan([L(0,1,32,16),L(1,2,32,16)],32).bytes,32);
assert.equal(plan([L(0,2,32,16),L(1,2,32,16)],32),null);
for(const x of [L(0,0,1,1),L(-1,1,1,1),L(0,1,0,1),L(0,1,1,3),L(0,1,Number.MAX_SAFE_INTEGER,1)])assert.equal(plan([x],65536),null);
assert.equal(plan([L(0,1,1,64)],63),null);assert.equal(plan([],65537),null);
assert.deepEqual([cases,accepted,rejected],[629856,340722,289134]);
console.log(`AGGREGATE_STACK_LAYOUT_PASS cases=${cases} accepted=${accepted} rejected=${rejected} negatives=8`);
