import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {compileProgramV2,compileToProgramIRV2,compileProgramIRV2} from '../src/program-v2.mjs';
const parts=['kernels.atto','main-suffix.atto'].map(p=>readFileSync(new URL('./fixtures/time-index-rank4-v1/'+p,import.meta.url)));
const pins=['ac647b29a84f60d2214ee0a51124b74013bb5f96','771d38c64ac3d959065bcb5b353d516371c51940'];
test('actual bounded temporal rank portable guest and exhaustive active-prefix differential',async()=>{
 for(let i=0;i<2;i++)assert.equal(createHash('sha1').update('blob '+parts[i].length+'\0').update(parts[i]).digest('hex'),pins[i]);
 const src=Buffer.concat(parts).toString('utf8'),code=compileProgramIRV2(compileToProgramIRV2(src));assert.equal(code,compileProgramV2(src));
 const m=await import('data:text/javascript;base64,'+Buffer.from(code).toString('base64'));assert.equal(m.main(),100n);
 const vals=[-(1n<<63n),-1n,0n,1n,(1n<<63n)-1n];let count=0,rejected=0;
 for(const a of vals)for(const b of vals)for(const c of vals)for(const d of vals)for(let n=-1;n<=5;n++)for(const q of vals)for(const upper of [false,true]){
  const slots=[a,b,c,d],prefix=slots.slice(0,Math.max(0,n));
  const valid=n>=0&&n<=4&&prefix.every((x,i)=>i===0||prefix[i-1]<=x);
  const expected=valid?BigInt(prefix.filter(x=>upper?x<=q:x<q).length):null;
  const got=m.time_rank4(BigInt(n),a,b,c,d,q,upper);
  assert.equal(got.kind,valid?'Some':'None');assert.equal(got.value,expected);
  count++;if(!valid)rejected++;
 }
 assert.equal(count,43750);assert.ok(rejected>0);
 console.log('TEMPORAL_RANK4_ACTUAL '+JSON.stringify({count,rejected,portable:66}));
});
