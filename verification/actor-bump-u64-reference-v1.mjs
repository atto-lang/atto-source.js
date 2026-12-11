// HOST_ONLY: offset arithmetic, not allocation or compiler-generated guest execution.
import assert from 'node:assert/strict';
const MAX=(1n<<64n)-1n;
function reserve(cap,cur,size,align){
  if([cap,cur,size,align].some(x=>typeof x!=='bigint'||x<0n||x>MAX))return null;
  if(cur>cap||size===0n||align===0n||(align&(align-1n))!==0n)return null;
  const pad=(-cur)&(align-1n);
  if(pad>cap-cur||size>cap-cur-pad)return null;
  return [cur+pad,cur+pad+size];
}
let seed=0xd783297abc912efan;
function next(){seed=(seed^(seed<<13n))&MAX;seed^=seed>>7n;seed=(seed^(seed<<17n))&MAX;return seed;}
let cases=0,accepted=0;
function check(cap,cur,size,a){
  const actual=reserve(cap,cur,size,a);
  let expected=null;
  if(cur<=cap&&size>0n&&a>0n&&(a&(a-1n))===0n){const start=((cur+a-1n)/a)*a,end=start+size;if(end<=cap)expected=[start,end];}
  assert.deepEqual(actual,expected);cases++;if(actual)accepted++;
}
const v=[0n,1n,2n,3n,7n,8n,15n,16n,31n,32n,63n,64n,0xffffffffn,1n<<32n,1n<<63n,MAX-1n,MAX];
for(const cap of v)for(const cur of v)for(const size of v)for(const a of v)check(cap,cur,size,a);
for(let i=0;i<1000000;i++){const cap=next();let cur=next(),size=next();const a=1n<<(next()%64n);if(i%2===0)cur=cap?cur%cap:0n;if(i%3===0)size&=0xffffn;check(cap,cur,size,a);}
for(const bad of [-1n,MAX+1n,0,NaN,Infinity,'1',null,undefined])for(let i=0;i<4;i++){const args=[16n,0n,1n,1n];args[i]=bad;assert.equal(reserve(...args),null);}
console.log(JSON.stringify({cases,accepted,denied:cases-accepted,invalid:32}));
