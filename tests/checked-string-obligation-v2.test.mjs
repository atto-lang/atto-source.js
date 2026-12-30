import {test} from 'node:test';
import assert from 'node:assert/strict';
import {obligationKeyV2 as key,acceptsReceiptV2 as accepts} from '../src/checked-string-obligation-v2.node.mjs';
const fields=['literal','payload','metadata','schema','options','provider','engine','engine_version','policy'];
const levels=['parse','prepare','plan','execute'];
const base=Object.fromEntries(fields.map((k,i)=>[k,String(i).repeat(64)]));
test('v2 metadata binding and exact receipt checks',()=>{
  const sample={...base,level:'prepare'};
  assert.equal(key(sample),'6bf67b0995a6faf403702b3f5a9cbac7a580af8df381324d602546d1021d210f');
  const keys=new Set();let checks=0;
  for(let mask=0;mask<512;mask++)for(const level of levels){
    const value={...base,level};for(let i=0;i<9;i++)if(mask&(1<<i))value[fields[i]]='f'.repeat(64);
    const id=key(value);assert.equal(keys.has(id),false);keys.add(id);
    assert.equal(key(Object.fromEntries(Object.entries(value).reverse())),id);
    for(const status of ['passed','failed','not_verified'])for(const executed of [true,false,null,0,1]){
      assert.equal(accepts(value,{key:id,status,original_executed:executed}),status==='passed'&&executed===(level==='execute'));checks++;
    }
    for(const field of [...fields,'level']){
      const changed={...value,[field]:field==='level'?(level==='plan'?'parse':'plan'):'e'.repeat(64)};
      assert.equal(accepts(changed,{key:id,status:'passed',original_executed:level==='execute'}),false);checks++;
    }
  }
  const old={...sample};delete old.metadata;
  assert.equal(accepts(sample,{key:'11371b00f42d950faaf1c8a4546b166343a43aaf107be696950d68ff918a87bd',status:'passed',original_executed:false}),false);
  for(const value of [old,{...sample,metadata:'A'.repeat(64)},{...sample,metadata:'0'.repeat(64)+'\n'},{...sample,metadata:null},{...sample,level:'skip'},{...sample,extra:'x'}])assert.throws(()=>key(value),TypeError);
  assert.equal(keys.size,2048);assert.equal(checks,51200);console.log(`${keys.size} keys, ${checks} receipt comparisons, order parity, downgrade and six invalid controls`);
});
