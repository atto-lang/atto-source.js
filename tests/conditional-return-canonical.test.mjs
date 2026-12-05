import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {compileProgramV2} from '../src/program-v2.mjs';

const raw=readFileSync(new URL('./fixtures/conditional-return-boundaries-v1.json',import.meta.url));
const blob=createHash('sha1').update(Buffer.from('blob '+raw.length+'\0','ascii')).update(raw).digest('hex');
assert.equal(blob,'9ddd5f69103409c0155b7fdaf0276c7c3eda0b08');
const {schemaVersion,feature,cases}=JSON.parse(raw.toString('utf8'));
assert.equal(schemaVersion,1);
assert.equal(feature,'conditional-return-v1-boundaries');
assert.equal(cases.length,20);
assert.equal(new Set(cases.map(x=>x.id)).size,20);
assert.equal(cases.filter(x=>x.expect==='accept').length,10);
assert.equal(cases.filter(x=>x.expect==='reject').length,10);
for(const item of cases){
  test('canonical conditional return: '+item.id,async()=>{
    if(item.expect==='reject'){
      assert.throws(()=>compileProgramV2(item.source),/error:/);
      return;
    }
    assert.equal(item.expect,'accept');
    assert.ok(Number.isSafeInteger(item.expectedReturn));
    const generated=compileProgramV2(item.source);
    assert.ok(generated.length>0);
    assert.equal(compileProgramV2(item.source),generated);
    const guest=await import('data:text/javascript;charset=utf-8,'+encodeURIComponent(generated));
    assert.equal(guest.main(),BigInt(item.expectedReturn));
  });
}
