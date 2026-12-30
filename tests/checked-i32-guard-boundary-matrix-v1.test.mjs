import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {compileCheckedI32GuardedV1 as compile} from '../src/checked-i32-guarded-v1.mjs';
const raw=await readFile(new URL('./fixtures/checked-i32-guard-boundary-matrix-v1.json',import.meta.url));
assert.equal(createHash('sha1').update('blob '+raw.length+'\0').update(raw).digest('hex'),'55976da3e81412321747a07e8318585d3fa3c340');
const m=JSON.parse(raw);
test('shared extended guard matrix through generated ESM',async()=>{
  assert.equal(m.cases.length,12);assert.equal(m.vectors.length,15);
  let values=0,traps=0,denials=0;
  for(const c of m.cases){
    assert.equal(c.expected.length,m.vectors.length);
    for(const staticAdmission of [false,true]){
      if(staticAdmission&&c.staticAdmission==='E_CHECKED_I32_UNPROVEN'){
        assert.throws(()=>compile(c.source,{staticAdmission}),/E_CHECKED_I32_UNPROVEN/,c.id);
        denials++;continue;
      }
      const f=(await import('data:text/javascript,'+encodeURIComponent(compile(c.source,{staticAdmission})))).main;
      for(const [i,x] of m.vectors.entries()){
        const expected=c.expected[i],label=c.id+' '+x+' static='+staticAdmission;
        if(expected==='CHECKED_OVERFLOW'){
          assert.equal(staticAdmission,false,label);
          assert.throws(()=>f(BigInt(x)),/E_I32_OVERFLOW/,label);traps++;
        }else{assert.equal(f(BigInt(x)),BigInt(expected),label);values++;}
      }
    }
  }
  assert.deepEqual([values,traps,denials],[327,3,2]);
  console.log('JS_I32_GUARD_MATRIX_PASS values='+values+' traps='+traps+' static_denials='+denials);
});
