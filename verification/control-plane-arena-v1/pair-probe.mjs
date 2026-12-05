// Host reference only; not native guest allocation or shared-memory atomicity.
import assert from 'node:assert/strict';
import {ControlPlaneArena32 as Arena} from './control-plane-arena32.mjs';
const max=(1n<<64n)-1n,limbs=[0n,1n,1n<<63n,max];
for(const mode of ['array-buffer','wasm-linear']){
 const a=new Arena(2,mode),b=new Arena(1,mode);
 const parent=a.tryAllocate(),child=a.tryAllocate(),foreign=b.tryAllocate();
 a.writeRef32(parent,child);
 let pairs=0,negatives=0,cycles=0;
 for(const low of limbs)for(const high of limbs){
  a.writeI128(parent,low,high);
  assert.deepEqual(a.readI128(parent),{low,high});
  assert.equal(a.readI64(parent,0),BigInt.asIntN(64,low));
  assert.equal(a.readI64(parent,8),BigInt.asIntN(64,high));
  assert.equal(a.readRef32(parent),child);pairs++;
 }
 for(const [low,high] of [[-1n,0n],[0n,-1n],[max+1n,0n],[0n,max+1n],[1,0n],[0n,1]]){
  assert.throws(()=>a.writeI128(parent,low,high),/i128 limbs/);
  assert.deepEqual(a.readI128(parent),{low:max,high:max});
  assert.equal(a.readRef32(parent),child);negatives++;
 }
 assert.throws(()=>a.writeI128(foreign,1n,2n));
 assert.deepEqual(a.readI128(parent),{low:max,high:max});negatives++;
 a.drop(parent);
 const replacement=a.tryAllocate();assert.notEqual(replacement,parent);
 assert.deepEqual(a.readI128(replacement),{low:0n,high:0n});
 assert.equal(a.readRef32(replacement),0n);
 for(const stale of [parent,foreign]){
  assert.throws(()=>a.readI128(stale));assert.throws(()=>a.writeI128(stale,0n,0n));negatives+=2;
 }
 a.close();assert.throws(()=>a.readI128(replacement));negatives++;
 b.close();
 const ring=new Arena(1,mode);
 let previous=0n;
 for(let g=1;g<=4095;g++){
  const h=ring.tryAllocate();assert.notEqual(h,0n);assert.notEqual(h,previous);
  assert.equal(Number(h&0xffffffffn)>>>20,g);
  assert.deepEqual(ring.readI128(h),{low:0n,high:0n});
  if(previous)assert.throws(()=>ring.readI128(previous));
  const v=BigInt(g);ring.writeI128(h,v,max-v);
  assert.deepEqual(ring.readI128(h),{low:v,high:max-v});
  ring.drop(h);assert.throws(()=>ring.readI128(h));previous=h;cycles++;
 }
 assert.equal(ring.tryAllocate(),0n);ring.close();
 console.log(JSON.stringify({mode,pairs,negatives,cycles,physical_release:'NOT_PROVEN'}));
}
