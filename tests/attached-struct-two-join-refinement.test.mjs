// Bounded production-linked refinement over two sequential joins.
import test from 'node:test';
import assert from 'node:assert/strict';
import {compileAttachedStruct} from '../src/attached-struct-v1.mjs';
const fields=['x','y'];
const writes=(mask,delta)=>fields.filter((_,i)=>mask&(1<<i)).map(n=>'self.'+n+'='+n+'+'+delta+';').join('');
const src=(body,a,b)=>'define struct Pair { int x; int y; } with { constructor(int x,int y,bool a,bool b){'+body+'} mtd value():int{return self.x+100*self.y;} } pub fnc main():int { let p=Pair(1,2,'+a+','+b+'); return p.value(); }';
const extend=(map,mask,delta)=>{
 const out=new Map(map);
 for(const [i,n] of fields.entries())if(mask&(1<<i)){
  if(out.has(n))return null;
  out.set(n,i+1+delta);
 }
 return out;
};
const same=(a,b)=>a!==null&&b!==null&&a.size===b.size&&[...a.keys()].every(n=>b.has(n));
const execute=async source=>{
 const code=compileAttachedStruct(source);
 assert.equal(code,compileAttachedStruct(source));
 const guest=await import('data:text/javascript;base64,'+Buffer.from(code).toString('base64'));
 return guest.main();
};
test('two sequential joins preserve definite and unique initialization through all four predicate choices',async()=>{
 let accepted=0,rejected=0,executed=0;
 for(let l=0;l<4;l++)for(let r=0;r<4;r++)for(let u=0;u<4;u++)for(let v=0;v<4;v++)for(let tail=0;tail<4;tail++){
  const left=extend(new Map(),l,1),right=extend(new Map(),r,2);
  const body='if a {'+writes(l,1)+'} else {'+writes(r,2)+'} if b {'+writes(u,3)+'} else {'+writes(v,4)+'}'+writes(tail,0);
  let paths=[];
  if(same(left,right)){
   for(const entry of [left,right]){
    const yes=extend(entry,u,3),no=extend(entry,v,4);
    if(!same(yes,no)){paths=[];break;}
    paths.push(extend(yes,tail,0),extend(no,tail,0));
   }
  }
  if(paths.length===4&&paths.every(p=>p?.size===2)){
   accepted++;
   let i=0;
   for(const a of [true,false])for(const b of [true,false]){
    const p=paths[i++];
    assert.equal(await execute(src(body,a,b)),BigInt(p.get('x')+100*p.get('y')));
    executed++;
   }
  }else{
   assert.throws(()=>compileAttachedStruct(src(body,true,true)),/E_ATTACHED_STRUCT/,body);
   rejected++;
  }
 }
 assert.deepEqual({accepted,rejected,executed},{accepted:9,rejected:1015,executed:36});
});
test('second join reads exactly the fields established by the first join',async()=>{
 for(let first=0;first<4;first++)for(const [i,n] of fields.entries()){
  const body='if a {'+writes(first,1)+'} else {'+writes(first,2)+'} if self.'+n+'>0 {'+writes(3^first,3)+'} else {'+writes(3^first,4)+'}';
  if(first&(1<<i)){
   for(const a of [true,false]){
    const p=extend(extend(new Map(),first,a?1:2),3^first,3);
    assert.equal(await execute(src(body,a,false)),BigInt(p.get('x')+100*p.get('y')));
   }
  }else assert.throws(()=>compileAttachedStruct(src(body,true,true)),/E_ATTACHED_STRUCT/,body);
 }
});
