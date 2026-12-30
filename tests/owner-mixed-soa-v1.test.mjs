import test from 'node:test';
import assert from 'node:assert/strict';
import {MixedOwnerV1} from '../src/owner-mixed-soa-v1.mjs';
const read=(o,h,f)=>{const l=o.acquire(h,f);try{return o.read(l);}finally{o.release(l);}};
test('mixed scalar typed publication and exact bits',()=>{
  const bits=[0n,1n,0x8000000000000000n,0x7ff0000000000000n,0x7ff0000000000042n,0x7ff8000000000042n,0xffffffffffffffffn];
  const o=new MixedOwnerV1('Particle',256);
  o.validateEmpty('Particle',256,1n);
  assert.throws(()=>o.validateEmpty('Other',256,1n));
  assert.throws(()=>o.validateEmpty('Particle',255,1n));
  let epoch=1n;
  for(let row=0;row<256;row++){
    for(const bad of [false, -1n, 1n<<64n, 1, '1']){
      assert.throws(()=>o.append(epoch,row,42n,true,bad));
      assert.equal(o.length,row);assert.equal(o.generation,epoch);
    }
    const value=bits[row%bits.length];
    const h=o.append(epoch,row,11n,row%2===0,value);epoch++;
    assert.equal(o.generation,epoch);assert.equal(read(o,h,0),11n);
    assert.equal(read(o,h,1),row%2===0);assert.equal(read(o,h,2),value);
    assert.throws(()=>o.acquire(h,1,true));
    const w=o.acquire(h,0,true);
    assert.throws(()=>o.write(w,42));assert.equal(o.read(w),11n);
    o.write(w,42n);o.release(w);
    assert.equal(read(o,h,0),42n);
  }
  assert.throws(()=>o.append(epoch,256,1n,true,0n));
  for(let row=0;row<256;row++){
    const h=o.row(row,epoch);assert.equal(read(o,h,0),42n);
    assert.equal(read(o,h,2),bits[row%bits.length]);
  }
  o.close();assert.throws(()=>o.row(0,epoch));
});
test('foreign, stale, forged, release and structural exclusion',()=>{
  const a=new MixedOwnerV1('Pair',2),b=new MixedOwnerV1('Pair',2);
  const h=a.append(1n,0,11n,true,12n);const other=b.append(1n,0,99n,false,100n);
  assert.throws(()=>a.acquire(other,0));assert.throws(()=>a.acquire({},0));
  const r1=a.acquire(h,0),r2=a.acquire(h,2);
  assert.throws(()=>a.acquire(h,0,true));assert.throws(()=>a.append(2n,1,1n,false,2n));
  assert.throws(()=>a.close());assert.throws(()=>b.release(r1));
  assert.throws(()=>a.write(r1,1n));a.release(r1);
  assert.throws(()=>a.release(r1));assert.throws(()=>a.read(r1));
  a.release(r2);const w=a.acquire(h,2,true);
  try{assert.throws(()=>a.acquire(h,0));throw new Error('recoverable');}
  catch(e){assert.equal(e.message,'recoverable');}finally{a.release(w);}
  a.append(2n,1,1n,false,2n);assert.throws(()=>a.acquire(h,0));
  assert.equal(read(a,a.row(0,3n),0),11n);assert.equal(read(b,other,0),99n);
  a.close();b.close();
});
test('bounded exhaustive lease admission matrix',()=>{
  let checks=0;
  // Independent history oracle: a reader count and writer bit.
  for(let history=0;history<1024;history++){
    const o=new MixedOwnerV1('Pair',2),h=o.append(1n,0,11n,true,12n);
    let live=[],readers=0,writer=false;
    for(let k=0;k<5;k++){
      const op=(history>>(2*k))&3;
      if(op===0||op===1){
        const want=op===1,admit=!writer&&(!want||readers===0);
        if(admit){const t=o.acquire(h,0,want);live.push([t,want]);if(want)writer=true;else readers++;}
        else assert.throws(()=>o.acquire(h,0,want));
      }else if(op===2){
        if(live.length){const [t,w]=live.pop();o.release(t);if(w)writer=false;else readers--;assert.throws(()=>o.read(t));}
      }else{
        if(live.length)assert.throws(()=>o.append(2n,1,1n,false,2n));
        else assert.throws(()=>o.append(2n,1,1n,false,-1n)); // kind failure, no epoch change
        assert.equal(o.generation,2n);assert.equal(o.length,1);
      }
      checks++;
    }
    for(const [t] of live)o.release(t);
    o.close();
  }
  assert.equal(checks,5120);
  console.log('JS_OWNER_HISTORY_PASS histories=1024 transitions=5120');
});
