import test from 'node:test';
import {compileProgramV2,compileToProgramIRV2,compileProgramIRV2} from '../src/program-v2.mjs';
const dir=new URL('./fixtures/time-index-segment-ranges-v1/',import.meta.url);
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
const parts=['kernels.atto','main-suffix.atto','vectors.json'].map(p=>readFileSync(new URL(p,dir)));
const pins=["ac42f42d1634beb4285401be496049d517d64285","dcd0675dff714755c487e1c3ef970014c69c8a92","3d1faa940a5dd869e105dae1cdea8e63271d2794"];
for(let i=0;i<3;i++)assert.equal(createHash('sha1').update('blob '+parts[i].length+'\0').update(parts[i]).digest('hex'),pins[i]);
const P=1n<<62n;
function oracle(b,n,l,r){
 let p=1n;while(p<b&&p<=P)p*=2n;
 const valid=b>=1n&&b<=P&&p===b&&n>=0n&&n<=b&&l>=0n&&l<=r&&r<=n;
 return {valid,first:valid&&l<r?String(b+l):null,last:valid&&l<r?String(b+r-1n):null};
}
test('compiled canonical segment endpoints and independent differential',async()=>{
 const src=Buffer.concat(parts.slice(0,2)).toString('utf8'),code=compileProgramIRV2(compileToProgramIRV2(src));
 assert.equal(code,compileProgramV2(src));
 const m=await import('data:text/javascript;base64,'+Buffer.from(code).toString('base64'));
 assert.equal(m.main(),100n);
 function check(b,n,l,r){
  const e=oracle(b,n,l,r);
  assert.equal(m.time_segment_range_valid(b,n,l,r),e.valid);
  for(const k of ['first','last']){
   const got=m['time_segment_range_'+k](b,n,l,r);
   assert.equal(got.kind,e[k]===null?'None':'Some');
   assert.equal(got.value,e[k]===null?null:BigInt(e[k]));
  }
 }
 let count=0;
 for(let b=1n;b<=16n;b++)for(let n=-1n;n<=b+1n;n++)for(let l=-1n;l<=n+1n;l++)for(let r=-1n;r<=n+1n;r++){check(b,n,l,r);count+=3;}
 for(const v of JSON.parse(parts[2]))check(...v.args.map(BigInt));
 console.log('ATTO_SEGMENT_RANGE_GUEST_PASS cases=63 backend=js differential='+count);
});
