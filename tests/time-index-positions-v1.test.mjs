import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {compileProgramV2,compileToProgramIRV2,compileProgramIRV2} from '../src/program-v2.mjs';
const raw=readFileSync(new URL('./fixtures/time-index-positions-v1.atto',import.meta.url));
const MAX=(1n<<63n)-1n,MIN=-(1n<<63n);
const values=[MIN,-1n,0n,1n,2n,3n,4n,MAX-1n,MAX];
test('exact canonical position kernels compile, validate IR and execute',async()=>{
  assert.equal(createHash('sha1').update('blob '+raw.length+'\0').update(raw).digest('hex'),'34af7e95f62fb5f8ccb8c764858e6e81b9980a1f');
  const src=raw.toString('utf8'), code=compileProgramIRV2(compileToProgramIRV2(src));
  assert.equal(code,compileProgramV2(src));
  const m=await import('data:text/javascript,'+encodeURIComponent(code));
  let checks=0;
  function opt(actual,want){
    assert.equal(actual.kind,want===null?'None':'Some');
    assert.equal(actual.value,want);checks++;
  }
  for(const n of values)for(const a of values){
    opt(m.time_floor_position(n,a),a>0n&&a<=n?a-1n:null);
    opt(m.time_ceil_position(n,a),a>=0n&&a<n?a:null);
    for(const b of values){
      opt(m.time_range_count(n,a,b),a>=0n&&a<=b&&b<=n?b-a:null);
      opt(m.time_delete_destination(n,a,b),a>=0n&&a<n&&b>=0n&&b<n&&a!==b?(b<a?b:b-1n):null);
      for(const c of values)
        opt(m.time_insert_destination(n,a,b,c),a>=0n&&a<n&&b>=0n&&b<=a&&c>=0n&&c<a?(c<b?c:c+1n):null);
    }
  }
  // Independent physical arrays; duplicate identity must retain original order.
  for(let n=0;n<=8;n++)for(let k=0;k<=n;k++){
    const old=Array.from({length:n},(_,i)=>i);
    const inserted=old.slice();inserted.splice(k,0,-1);
    for(let i=0;i<n;i++)opt(m.time_insert_destination(BigInt(n+1),BigInt(n),BigInt(k),BigInt(i)),BigInt(inserted.indexOf(i)));
    if(k===n)continue;
    const deleted=old.slice();deleted.splice(k,1);
    for(let i=0;i<n;i++){let at=deleted.indexOf(i);opt(m.time_delete_destination(BigInt(n),BigInt(k),BigInt(i)),at<0?null:BigInt(at));}
  }
  console.log('TEMPORAL_POSITION_GUEST_CHECKS='+checks);
});
