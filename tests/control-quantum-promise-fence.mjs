import {createWorkerControlLoop} from '../src/worker-control-loop.mjs';
async function regression(createWorkerControlLoop){
 const ok=(x,m)=>{if(!x)throw Error(m)};let histories=0,denials=0,completed=0,thenCalls=0;
 for(const lane of ["admitData","admitControl"])for(const variant of ["thenable","hidden-then","hidden-catch","native-rejected","hidden-rejected","getter"])for(const cap of [1,4]){
  const turns=[],errors=[],loop=createWorkerControlLoop({maxReady:cap,maxControl:cap,postTurn:f=>turns.push(f),onTurnError:e=>errors.push(e)});ok(loop.attachOwner("a",1),"attach");
  const marker=Error("getter");let ran=0;
  const bad=()=>{
   ran++;
   if(variant==="thenable")return {then(){thenCalls++}};
   if(variant==="getter")return {get then(){throw marker}};
   const p=variant.includes("rejected")?Promise.reject(Error("bad")):Promise.resolve(1);
   if(variant==="hidden-then"||variant==="hidden-rejected")Object.defineProperty(p,"then",{value:0});
   if(variant==="hidden-catch")Object.defineProperty(p,"catch",{value:0});
   return p;
  };
  ok(loop[lane]("a",1,bad),"admit");while(turns.length)turns.shift()();await Promise.resolve();
  ok(ran===1&&errors.length===1&&loop.stats.completed===0,"invalid quantum accepted");
  ok(variant==="getter"?errors[0]===marker:errors[0].message==="control-loop turns must be synchronous quanta","diagnostic");denials++;
  ok(thenCalls===0,"arbitrary then invoked");
  ok(loop.admitData("a",1,()=>{ran++}),"subsequent valid quantum");while(turns.length)turns.shift()();
  ok(ran===2&&loop.stats.completed===1&&loop.stats.errors===1&&loop.retireOwner("a",1),"healthy continuation");completed++;loop.close();histories++;
 }
 return {histories,denials,completed,thenCalls};
}
console.log(JSON.stringify(await regression(createWorkerControlLoop)));
