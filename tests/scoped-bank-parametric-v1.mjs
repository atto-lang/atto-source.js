import assert from 'node:assert/strict';
import {createScopedBackingBank} from '../src/multi-pool-scoped-backing-v1.mjs';
for(const mode of ['array-buffer','linear-memory']){
 let shapes=0,cycles=0,reads=0;
 function exercise(caps,slots){
  const bank=createScopedBackingBank(caps,slots,mode);
  const extent=caps.reduce((a,b)=>a+b,0)*slots;
  assert.equal(bank.backingBytes(),mode==='linear-memory'?Math.ceil(extent/65536)*65536:extent);
  const req=Array.from({length:slots},(_,s)=>caps.map(c=>Math.floor(c/slots)+(s<c%slots?1:0)));
  const tokens=req.map(r=>bank.reserve(r));assert(tokens.every(Boolean));
  const tag=(s,p,i)=>1+s*32+p*8+i;
  const inspect=(s,zero=false)=>{
   for(let p=0;p<caps.length;p++){
    for(let i=0;i<req[s][p];i++){
     assert.equal(bank.read(tokens[s],p,i),zero?0:tag(s,p,i));reads++;
    }
    assert.throws(()=>bank.read(tokens[s],p,req[s][p]),RangeError);
   }
  };
  const paint=s=>{for(let p=0;p<caps.length;p++)for(let i=0;i<req[s][p];i++)bank.write(tokens[s],p,i,tag(s,p,i));};
  for(let s=0;s<slots;s++){inspect(s,true);paint(s);}
  assert.deepEqual(bank.snapshot(),caps.map(BigInt));
  assert.equal(bank.reserve(caps.map(()=>0)),null);
  for(let s=0;s<slots;s++){
   for(let t=0;t<slots;t++)inspect(t);
   const old=tokens[s];assert(bank.release(old));
   assert.deepEqual(bank.snapshot(),caps.map((c,p)=>BigInt(c-req[s][p])));
   tokens[s]=bank.reserve(req[s]);assert(tokens[s]);assert.notEqual(tokens[s],old);
   assert.equal(bank.release(old),false);inspect(s,true);paint(s);
   for(let t=0;t<slots;t++)inspect(t);
   assert.deepEqual(bank.snapshot(),caps.map(BigInt));cycles++;
  }
  for(const token of tokens)assert(bank.release(token));
  assert(bank.isDrained());assert.deepEqual(bank.snapshot(),caps.map(()=>0n));shapes++;
 }
 function visit(caps){
  if(caps.length)for(let slots=1;slots<=4;slots++)exercise(caps,slots);
  if(caps.length<4)for(const c of [0,1,2,7])visit([...caps,c]);
 }
 visit([]);
 assert.equal(shapes,1360);assert.equal(cycles,3400);
 console.log(`SCOPED_BANK_PARAMETRIC_PASS mode=${mode} shapes=${shapes} cycles=${cycles} reads=${reads}`);
}
