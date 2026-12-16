import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {compileProgramV2} from '../src/program-v2.mjs';

// Shared atto-platform-conformance electrical-dimensions-v1 fixture.
// Exercise actual generated ESM, not a host arithmetic reference.
const rows=readFileSync(new URL('./fixtures/electrical-dimensions-v1.tsv',import.meta.url),'utf8').trim().split('\n').filter(x=>!x.startsWith('#')).map(x=>x.split('\t'));
assert.equal(rows.length,27);
assert.equal(new Set(rows.map(x=>x[0])).size,27);
for(const row of rows){
  assert.equal(row.length,4);
  const [id,kind,expected,source]=row;
  test('electrical '+id,async()=>{
    if(kind==='diagnostic'){
      assert.throws(()=>compileProgramV2(source),new RegExp(expected+':'));
      return;
    }
    const code=compileProgramV2(source);
    const guest=await import('data:text/javascript;base64,'+Buffer.from(code).toString('base64'));
    if(kind==='arithmeticFailure'){
      const codes={divisionByZero:'division_by_zero',integerOverflow:'integer_overflow'};
      assert.ok(codes[expected]);
      assert.throws(()=>guest.main(),e=>e.code===codes[expected]);
    }else{
      assert.equal(kind,'value');
      assert.equal(guest.main(),BigInt(expected));
    }
  });
}
