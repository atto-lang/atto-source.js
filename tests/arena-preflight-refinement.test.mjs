// Bounded implementation refinement: actual control-plane arena, independent FIFO model.
import assert from 'node:assert/strict';
import {ControlPlaneArena32} from '../verification/control-plane-arena-v1/control-plane-arena32.mjs';
const modes=['array-buffer','wasm-linear'];
const generation=h=>Number((h>>20n)&4095n), slot=h=>Number(h&0xfffffn)-1;
let histories=0,steps=0,probes=0,retirements=0;
for(const mode of modes)for(let capacity=1;capacity<=3;capacity++){
 for(let code=0;code<5**6;code++){
  const arena=new ControlPlaneArena32(capacity,mode);
  const free=Array.from({length:capacity},(_,i)=>i),live=[],old=[],gen=Array(capacity).fill(1);
  function allocate(){
   const h=arena.tryAllocate();
   if(!free.length){assert.equal(h,0n);return}
   const s=free.shift();assert.equal(slot(h),s);assert.equal(generation(h),gen[s]);
   assert.equal(arena.readI64(h,0),0n);assert.equal(arena.readI64(h,8),0n);
   arena.writeI64(h,0,BigInt(s+1));arena.writeI64(h,8,-BigInt(s+1));live.push(h);
  }
  function drop(index){
   if(!live.length){assert.throws(()=>arena.drop(0n));return}
   const [h]=live.splice(index,1),s=slot(h);
   arena.drop(h);old.push(h);gen[s]++;free.push(s);
   assert.throws(()=>arena.readI64(h,0));assert.throws(()=>arena.drop(h));
  }
  let x=code;
  for(let depth=0;depth<6;depth++,x=Math.floor(x/5)){
   const op=x%5;
   if(op===0||op===1)allocate();
   else if(op===2)drop(0);
   else if(op===3)drop(live.length-1);
   else assert.throws(()=>arena.drop(old.at(-1)??0n));
   for(let n=1;n<=8;n++){assert.equal(arena.canAllocateRecords(n),n<=free.length);probes++}
   for(const h of live){assert.equal(arena.readI64(h,0),BigInt(slot(h)+1));assert.equal(arena.readI64(h,8),-BigInt(slot(h)+1))}
   steps++;
  }
  // Observe exact remaining FIFO and generations, not merely probe result.
  while(free.length)allocate();
  assert.equal(arena.tryAllocate(),0n);
  for(const h of live)arena.drop(h);
  arena.close();assert.equal(arena.canAllocateRecords(1),false);
  histories++;
 }
 // Exhaust every slot, preserving FIFO even when the final generation retires.
 const arena=new ControlPlaneArena32(capacity,mode);
 for(let g=1;g<=4095;g++){
  const handles=[];
  for(let s=0;s<capacity;s++){
   for(let n=1;n<=8;n++){assert.equal(arena.canAllocateRecords(n),n<=capacity-s);probes++}
   const h=arena.tryAllocate();assert.equal(slot(h),s);assert.equal(generation(h),g);handles.push(h);
  }
  assert.equal(arena.canAllocateRecords(1),false);assert.equal(arena.tryAllocate(),0n);
  for(const h of handles){arena.drop(h);assert.throws(()=>arena.drop(h));}
 }
 for(let n=1;n<=8;n++){assert.equal(arena.canAllocateRecords(n),false);probes++}
 assert.equal(arena.tryAllocate(),0n);retirements+=capacity;arena.close();
}
assert.deepEqual({histories,steps,retirements},{histories:93750,steps:562500,retirements:12});
console.log(JSON.stringify({histories,steps,probes,retirements}));
