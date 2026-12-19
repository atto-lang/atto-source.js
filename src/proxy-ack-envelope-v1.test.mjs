import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createHmac} from 'node:crypto';
import {ProxyAckEnvelopeVerifierV1 as Verifier} from './proxy-ack-envelope-v1.node.mjs';
const sid=Buffer.alloc(16);sid[0]=1;const key=Buffer.alloc(32);key[0]=2;
function env(s=sid,k=key,d=0,id=1n,inc=1n,off=3n){const b=Buffer.alloc(81);b.write('ATTOACK1');s.copy(b,8);b[24]=d;b.writeBigUInt64BE(id,25);b.writeBigUInt64BE(inc,33);b.writeBigUInt64BE(off,41);createHmac('sha256',k).update(b.subarray(0,49)).digest().copy(b,49);return b;}
test('fixed vector, all single-bit corruptions and bound controls',()=>{
 const expected='4154544f41434b3101000000000000000000000000000000000000000000000001000000000000000100000000000000037d70ca4409b849b21ed9faebb80c31e96c127c393b21d7e44d46c11271573afa';
 for(let i=0;i<100;i++){
  const a=Buffer.from(sid),b=Buffer.from(key),v=new Verifier(a,b);a.fill(0);b.fill(0);const g=env();assert.equal(g.toString('hex'),expected);const check=f=>v.verify(f,0,1n,1n,3n,0n);
  for(let j=0;j<g.length;j++)for(let k=0;k<8;k++){const m=Buffer.from(g);m[j]^=1<<k;assert.equal(check(m),null);}
  for(let n=0;n<g.length;n++)assert.equal(check(g.subarray(0,n)),null);assert.equal(check(Buffer.concat([g,Buffer.alloc(1)])),null);
  const wrongSid=Buffer.from(sid);wrongSid[0]=9;const wrongKey=Buffer.from(key);wrongKey[0]=9;
  for(const f of [env(wrongSid),env(sid,wrongKey),env(sid,key,1),env(sid,key,0,1n,2n),env(sid,key,0,2n),env(sid,key,0,1n,1n,4n),env(sid,key,0,1n,1n,(1n<<64n)-1n)])assert.equal(check(f),null);
  assert.equal(v.verify(g,0,1n,1n,2n,0n),null);assert.equal(v.verify(env(sid,key,0,1n,1n,2n),0,1n,1n,3n,3n),null);assert.equal(check(g),3n);assert.equal(v.verify(g,0,1n,1n,3n,3n),3n);
 }
 console.log('100 verifier cycles; 648 single-bit corruptions and 89 malformed/binding controls per cycle');
});
