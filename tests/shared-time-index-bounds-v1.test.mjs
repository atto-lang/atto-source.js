import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {compileProgramV2,compileToProgramIRV2,compileProgramIRV2} from '../src/program-v2.mjs';

// Exact source candidate from atto-common-source#394, not a shipped stdlib API.
const raw=await readFile(new URL('./fixtures/shared-time-index-bounds-v1.atto',import.meta.url));
const MAX=(1n<<63n)-1n,MIN=-(1n<<63n);
const x=[MIN,MIN+1n,-3n,-2n,-1n,0n,1n,2n,3n,MAX-1n,MAX];
function opt(got,want){
  assert.equal(got.kind,want===null?'None':'Some');
  assert.equal(got.value,want);
}
test('compile exact shared source, validate IR, execute generated ESM',async()=>{
  assert.equal(createHash('sha1').update('blob '+raw.length+'\0').update(raw).digest('hex'),'252442b40a925136d0332354d08944de6c4d96ec');
  const source=new TextDecoder('utf-8',{fatal:true}).decode(raw);
  const ir=compileToProgramIRV2(source);
  const code=compileProgramIRV2(ir);
  assert.equal(code,compileProgramV2(source));
  const m=await import('data:text/javascript;charset=utf-8,'+encodeURIComponent(code));
  for(const a of x)for(const b of x)for(const c of x){
    assert.equal(m.regular_extent_valid(a,b,c),a>=0n&&b>0n&&c>=0n&&(c===0n||a+(c-1n)*b<=MAX));
    assert.equal(m.window_contains(a,b,c),a>=0n&&a<b&&a<=c&&c<b);
    const ring=a>0n&&0n<=b&&b<a&&0n<=c&&c<a?(b+c)%a:null;
    opt(m.ring_index(a,b,c),ring);
    opt(m.time_nearest_prefers_left(a,b,c),a<=b&&b<=c?b-a<=c-b:null);
  }
  for(const a of x)for(const b of x){
    opt(m.time_index_midpoint(a,b),a>=0n&&a<b?a+(b-a)/2n:null);
    for(const c of x)for(const d of x){
      assert.equal(m.time_intervals_overlap(a,b,c,d),a<b&&c<d&&(a>c?a:c)<(b<d?b:d));
    }
  }
});
