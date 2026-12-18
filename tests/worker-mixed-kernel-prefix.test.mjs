import test from 'node:test';
import {WorkerMixedLayout} from '../src/worker-mixed-layout.mjs';
function checks(S){
 const require=v=>{if(!v)throw Error("mixed owner kernel mismatch")};
 const reject=(f,kind)=>{let ok=false;try{f()}catch(e){ok=e instanceof kind}require(ok)};
 let cases=0,updates=0,invalid=0;
 const fields=[{name:"p",type:"f64"},{name:"flag",type:"bool"},{name:"v",type:"f64"},{name:"id",type:"u32"}];
 for(const layout of ["aos","soa","aosoa","soaos"]){
 const shapes=layout==="aosoa"?Array.from({length:11},(_,i)=>({tileWidth:2**i})):layout==="soaos"?[{groups:[["v","p"],["id","flag"]]},{groups:[["flag"],["p","id","v"]]}]:[{}];
 for(const shape of shapes)for(const capacity of [1,3,7,9,17,33]){
 const s=new S({fields,layout,rows:capacity,initialLength:0,...shape});
 for(const f of ["missing",null,1]){reject(()=>s.snapshot(f),RangeError);invalid++;}
 require(s.snapshot("p").length===0);
 reject(()=>s.integrate("p","p",1),RangeError);invalid++;
 reject(()=>s.integrate("p","flag",1),RangeError);invalid++;
 reject(()=>s.integrate("p","v",Infinity),RangeError);invalid++;
 const p=[],v=[];
 for(let i=0;i<capacity;i++){
 require(s.appendZeroedRow()===i);
 require(Object.is(s.read(i,"p"),0)&&s.read(i,"flag")===false&&s.read(i,"id")===0);
 p.push(i%3===0?-0:i*0.25);v.push(i%2===0?-0:i*0.5-3);
 s.write(i,"p",p[i]);s.write(i,"v",v[i]);s.write(i,"flag",i%2===0);s.write(i,"id",0xffffffff-i);
 if(i+1<capacity){reject(()=>s.read(i+1,"p"),RangeError);invalid++;}
 for(const dt of [0,-0,0.25,-2]){
 s.integrate("p","v",dt);
 for(let row=0;row<=i;row++){p[row]=p[row]+v[row]*dt;require(Object.is(s.read(row,"p"),p[row])&&Object.is(s.read(row,"v"),v[row])&&s.read(row,"flag")===(row%2===0)&&s.read(row,"id")===0xffffffff-row);updates++;}
 const snapshot=s.snapshot("p");require(snapshot.length===p.length&&snapshot.every((x,j)=>Object.is(x,p[j])));
 snapshot[0]=999;require(Object.is(s.read(0,"p"),p[0]));
 }
 }
 reject(()=>s.appendZeroedRow(),RangeError);invalid++;
 s.retire();s.retire();reject(()=>s.snapshot("p"),Error);invalid++;
 cases++;
 }}
 return {cases,updates,invalid};
}
test('mixed owner validates empty snapshots and integrates only live rows',()=>console.log(JSON.stringify(checks(WorkerMixedLayout))));
