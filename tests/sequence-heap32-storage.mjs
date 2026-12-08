// Qualification adapter over the existing independent JS control-plane arena.
// Each 32-byte record provides two i64 fields; the arena owns generation
// validation. The trusted wrapper retains issuer-qualified handle witnesses.
import {ControlPlaneArena32} from '../verification/control-plane-arena-v1/control-plane-arena32.mjs';
export function sequenceStorage(capacity,mode,{occupied=0}={}){
 if(!Number.isInteger(capacity)||capacity<1||capacity>16||!Number.isInteger(occupied)||occupied<0||occupied>capacity)throw RangeError('capacity');
 const arena=new ControlPlaneArena32(capacity,mode),reserved=[],handles=Array(8).fill(0n);
 for(let i=0;i<occupied;i++){
  const h=arena.tryAllocate();if(h===0n)throw Error('reservation');
  arena.writeI64(h,0,99n);arena.writeI64(h,8,-99n);reserved.push(h);
 }
 let extent=0,count=0,closed=false;
 function check(){if(closed)throw Error('closed');}
 function rollback(){
  while(count>0){const i=--count;arena.drop(handles[i]);handles[i]=0n;}
  extent=0;
 }
 function cell(i){check();if(!Number.isInteger(i)||i<0||i>=extent)throw RangeError('cell');return handles[i>>1];}
 return Object.freeze({
  acquire(n){
   check();if(extent||count)throw Error('active sequence');
   if(!Number.isInteger(n)||n<1||n>16)throw RangeError('extent');
   const needed=Math.ceil(n/2);
   // Capacity denial must not burn slot generations or alter FIFO order.
   if(!arena.canAllocateRecords(needed))return false;
   try{
    for(let i=0;i<needed;i++){
     const h=arena.tryAllocate();
     if(h===0n){rollback();return false;}
     handles[count++]=h;
     if(arena.readI64(h,0)!==0n||arena.readI64(h,8)!==0n)throw Error('scrub');
    }
    extent=n;return true;
   }catch(e){rollback();throw e;}
  },
  read(i){return arena.readI64(cell(i),(i&1)*8);},
  write(i,v){arena.writeI64(cell(i),(i&1)*8,v);},
  release(){check();if(!extent)throw Error('not active');rollback();},
  verifyIdle(){
   check();if(extent||count||handles.some(h=>h!==0n))throw Error('leak');
   for(const h of reserved)if(arena.readI64(h,0)!==99n||arena.readI64(h,8)!==-99n)throw Error('neighbor');
  },
  close(){check();this.verifyIdle();for(const h of reserved)arena.drop(h);arena.close();closed=true;}
 });
}
