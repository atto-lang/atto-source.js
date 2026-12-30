import test from 'node:test';
import assert from 'node:assert/strict';
const MAX=(1n<<64n)-1n;
const u64=x=>typeof x==='bigint'&&x>=0n&&x<=MAX;
const scope=k=>Number.isInteger(k)&&k>=0&&k<4;
const key=(k,id)=>`${k}:${id}`;
const validTuple=a=>Array.isArray(a)&&a.length===4&&[0,1,2,3].every(i=>u64(a[i]));
// Trusted adapter supplies verified partition-local identities, complete snapshots and time.
class Cache {
  constructor(generation,cursor,capacity,entries,verified) {
    this.generation=generation;this.cursor=cursor;this.capacity=capacity;this.last=0n;this.floors=new Map();
    this.ready=verified===true&&u64(generation)&&u64(cursor)&&cursor!==MAX&&Number.isSafeInteger(capacity)&&capacity>=0&&Array.isArray(entries)&&entries.length<=capacity;
    if(this.ready)for(const e of entries){
      if(!Array.isArray(e)||e.length!==3||!scope(e[0])||!u64(e[1])||!u64(e[2])||this.floors.has(key(e[0],e[1]))){this.ready=false;break;}
      this.floors.set(key(e[0],e[1]),e[2]);
    }
  }
  apply(g,c,k,id,v,verified) {
    const p=scope(k)&&u64(id)?key(k,id):null;
    if(!this.ready||verified!==true||g!==this.generation||!u64(c)||c!==this.cursor+1n||p===null||!u64(v)||v<(this.floors.get(p)??0n)||(!this.floors.has(p)&&this.floors.size>=this.capacity)){this.ready=false;return false;}
    this.floors.set(p,v);this.cursor=c;if(c===MAX)this.ready=false;return true;
  }
  recover(g,c,entries,verified,clockTrusted,now) {
    if(this.ready||verified!==true||clockTrusted!==true||!u64(now)||now<this.last||!u64(g)||g<=this.generation)return false;
    const candidate=new Cache(g,c,this.capacity,entries,true);
    if(!candidate.ready||[...this.floors].some(([k,v])=>!candidate.floors.has(k)||candidate.floors.get(k)<v))return false;
    candidate.last=now;Object.assign(this,candidate);return true;
  }
  check(ids,versions,valid,strong,cert,now) {
    if(!u64(now)||now<this.last)this.ready=false;else this.last=now;
    if(valid!==true||!validTuple(ids)||!validTuple(versions))return 'INVALID';
    if(strong!==false||!this.ready||!cert||cert.authenticated!==true||cert.generation!==this.generation||cert.cursor!==this.cursor||!u64(cert.issued)||!u64(cert.expires)||now<cert.issued||now>=cert.expires)return 'CHECK_AUTHORITY';
    return [0,1,2,3].every(i=>versions[i]>=(this.floors.get(key(i,ids[i]))??0n))?'CLAIMS_ELIGIBLE':'CHECK_AUTHORITY';
  }
}
const ids=[7n,7n,7n,7n], zero=[0n,0n,0n,0n];
const cert=(generation,cursor)=>({generation,cursor,issued:10n,expires:20n,authenticated:true});
test('four-scope unsigned recovery vectors match native references',()=>{
  let checks=0;
  for(let mask=0;mask<16;mask++)for(let omitted=0;omitted<4;omitted++){
    const versions=ids.map((_,i)=>mask&(1<<i)?MAX:1n<<63n);
    const entries=ids.map((id,i)=>[i,id,versions[i]]);
    const c=new Cache(1n,0n,4,entries,true);
    assert.equal(c.apply(1n,2n,omitted,7n,MAX,true),false);
    assert.equal(c.recover(2n,0n,entries.filter((_,i)=>i!==omitted),true,true,10n),false);
    assert.equal(c.recover(2n,0n,entries.map(([k,id,v])=>[k,id,k===omitted?v-1n:v]),true,true,10n),false);
    assert.equal(c.recover(2n,0n,entries,true,true,10n),true);
    assert.equal(c.check(ids,versions.map((v,i)=>i===omitted?v-1n:v),true,false,cert(2n,0n),10n),'CHECK_AUTHORITY');
    assert.equal(c.check(ids,versions,true,false,cert(2n,0n),10n),'CLAIMS_ELIGIBLE');checks+=6;
  }
  assert.equal(checks,384);
});
test('expiry, scope validation and sequence exhaustion',()=>{
  for(let now=9n;now<=21n;now++){
    const c=new Cache(1n,0n,4,[],true);
    assert.equal(c.check(ids,zero,true,false,cert(1n,0n),now),now>=10n&&now<20n?'CLAIMS_ELIGIBLE':'CHECK_AUTHORITY');
  }
  const c=new Cache(1n,MAX-1n,4,[],true);
  assert.equal(c.apply(1n,MAX,0,7n,1n,true),true);
  assert.equal(c.check(ids,zero,true,false,cert(1n,MAX),10n),'CHECK_AUTHORITY');
  const fresh=new Cache(1n,0n,4,[],true);
  assert.equal(fresh.check(new Array(4),zero,true,false,cert(1n,0n),10n),'INVALID');
  assert.equal(fresh.check(ids,zero,true,true,cert(1n,0n),10n),'CHECK_AUTHORITY');
});
