// Production-linked bounded constructor refinement checks, not a general proof.
import test from 'node:test';
import assert from 'node:assert/strict';
import {compileAttachedStruct} from '../src/attached-struct-v1.mjs';
const names=['x','y','z'];
const writes=(mask,offset=0)=>names.filter((_,i)=>mask&(1<<i)).map(n=>'self.'+n+'='+n+(offset?'+'+offset:'')+';').join('');
const input=(body,flag)=>'define struct Point { int x; int y; int z; } with { constructor(int x,int y,int z,bool flag){'+body+'} mtd sum():int{return self.x+10*self.y+100*self.z;} } pub fnc main():int { let p=Point(1,2,3,'+flag+'); return p.sum(); }';
const apply=(set,mask)=>{
 const result=new Set(set);
 for(const [i,n] of names.entries())if(mask&(1<<i)){if(result.has(n))return null;result.add(n);}
 return result;
};
async function run(source){
 const code=compileAttachedStruct(source);
 assert.equal(compileAttachedStruct(source),code);
 const mod=await import('data:text/javascript;base64,'+Buffer.from(code).toString('base64'));
 return mod.main();
}
test('three-field constructor admission agrees with independent concrete-path oracle',async()=>{
 let admitted=0,rejected=0,executions=0;
 for(let p=0;p<8;p++)for(let a=0;a<8;a++)for(let b=0;b<8;b++)for(let t=0;t<8;t++){
  const entry=apply([],p),left=apply(entry,a),right=apply(entry,b);
  const equal=left&&right&&left.size===right.size&&[...left].every(n=>right.has(n));
  const final=equal?apply(left,t):null;
  const body=writes(p)+'if flag {'+writes(a,1)+'}else{'+writes(b,2)+'}'+writes(t);
  if(final?.size===3){
   admitted++;
   for(const flag of [true,false]){
    const mask=flag?a:b;
    const correction=names.reduce((s,_,i)=>s+((mask&(1<<i))?(flag?1:2)*10**i:0),0);
    assert.equal(await run(input(body,flag)),BigInt(321+correction));
    executions++;
   }
  }else{
   assert.throws(()=>compileAttachedStruct(input(body,true)),/E_ATTACHED_STRUCT/,body);
   rejected++;
  }
 }
 assert.deepEqual({admitted,rejected,executions},{admitted:27,rejected:4069,executions:54});
});
test('three-field read admission is independent of the selected predicate',async()=>{
 let positives=0,negatives=0;
 for(let p=0;p<8;p++)for(const [i,n] of names.entries()){
  const body=writes(p)+'if self.'+n+'>0 {} else {}'+writes(7^p);
  if(p&(1<<i)){
   assert.equal(await run(input(body,true)),321n);positives++;
  }else{
   assert.throws(()=>compileAttachedStruct(input(body,true)),/E_ATTACHED_STRUCT/,body);negatives++;
  }
 }
 assert.deepEqual({positives,negatives},{positives:12,negatives:12});
});
