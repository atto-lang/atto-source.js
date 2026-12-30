import test from 'node:test';
import assert from 'node:assert/strict';
import {selectTrapStatusProjection} from '../src/trap-status-projection-v2.mjs';
function candidate(resultSlot=2,optionSlot=1,name='is_ok') {
  return {kind:'trapLocal',slot:resultSlot,
    init:{kind:'trap',operandType:'option<int>',mode:'normalize',inner:{kind:'optionCapture',slot:optionSlot}},
    body:{kind:'if',condition:{kind:'trapMethod',name,receiver:{kind:'trapCapture',slot:resultSlot}},yes:{kind:'int',value:'42'},no:{kind:'int',value:'7'}}};
}
test('exact lexical capture and both status directions',()=>{
  let count=0;
  for(let r=0;r<64;r++)for(let o=0;o<64;o++)for(const name of ['is_ok','is_err']) {
    assert.equal(selectTrapStatusProjection(candidate(r,o,name)),r===o?null:name==='is_ok');
    count++;
  }
  assert.equal(count,8192);
});
test('all combined forbidden-shape mutations reject',()=>{
  const mutate=[x=>x.kind='local',x=>x.slot=-1,x=>x.init.kind='call',x=>x.init.mode='preserve',
    x=>x.init.operandType='trapOptionResult',x=>x.init.inner.kind='call',x=>x.init.inner.slot=-1,
    x=>x.body.kind='match',x=>x.body.yes.kind='trapCapture',x=>x.body.no.kind='call',
    x=>x.body.condition.kind='trapOptionMethod',x=>x.body.condition.name='unwrap',
    x=>x.body.condition.receiver.kind='optionCapture',x=>x.body.condition.receiver.slot=3];
  let count=0;
  for(let mask=0;mask<(1<<mutate.length);mask++) {
    const x=candidate();
    for(let i=0;i<mutate.length;i++)if(mask&(1<<i))mutate[i](x);
    assert.equal(selectTrapStatusProjection(x),mask===0?true:null);
    count++;
  }
  assert.equal(count,16384);
});
test('historical modes and malformed slots remain unfused',()=>{
  for(const slot of [NaN,Infinity,-1,1.5,Number.MAX_SAFE_INTEGER+1,'1',null]) {
    assert.equal(selectTrapStatusProjection(candidate(slot,2)),null);
    assert.equal(selectTrapStatusProjection(candidate(2,slot)),null);
  }
  const x=candidate();delete x.init.mode;
  assert.equal(selectTrapStatusProjection(x),null);
  assert.equal(selectTrapStatusProjection(null),null);
  assert.equal(selectTrapStatusProjection({}),null);
});
