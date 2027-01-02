import test from 'node:test';
import assert from 'node:assert/strict';
import {compileLiveSelectV1,lowerLiveSelectV1} from '../src/live-select-compiler-v1.mjs';

const source=body=>'pub susp fnc main(): int { val Channel<int> a = Channel.new<int>(0); '+
  'val Channel<int> b = Channel.new<int>(1); val SelectPlan<int> p = SelectPlan.new<int>(); '+body+' }';
const lower=s=>lowerLiveSelectV1(s,{rendezvous:true});

test('zero storage is supported by JS and opt-in for native IR consumers',()=>{
  const s=source('p.put(1,a); await select from p; return 0;');
  assert.match(compileLiveSelectV1(s),/_Channel.rendezvous/);
  assert.throws(()=>lowerLiveSelectV1(s),/integer out of range/);
  assert.throws(()=>lowerLiveSelectV1(s,{rendezvous:1}),/integer out of range/);
  assert.deepEqual(lower(s).body[0][3],['channel','0','int']);
  for (const n of ['-1','257']) assert.throws(()=>lower(s.replace('(0)','('+n+')')),/integer out of range/);
});

test('native consumers must opt in to unbuffered and mixed groups separately',()=>{
  for (const mode of ['all','any','quorum=1']) {
    const s=source('const int v = await select<int> { when<'+mode+'>(b >> val x,a >> val y) -> 42; }; return v;');
    assert.throws(()=>lower(s),/unbuffered compound group/);
    assert.throws(()=>lowerLiveSelectV1(s,{rendezvous:true,groupRendezvous:true}),/mixed buffered/);
    assert.doesNotThrow(()=>compileLiveSelectV1(s));
  }
  for (const args of ['all(1,a,b)','any(1,b,a)','quorum(1,1,a,b)'])
    assert.throws(()=>lower(source('p.add_'+args+'; await select from p; return 0;')),/unbuffered compound group/);
});

test('mixed readiness parses both branches before emitting native projections',()=>{
  const options={rendezvous:true,groupRendezvous:true,mixedGroups:true};
  const program=source('const int v = await select<int> { '+
    'upon<any>(b >> val x,a >> val y) -> { if selected(y) then ^ y; else ^ 73; fi }, '+
    'when b >> val z -> z }; return v;');
  const unit=lowerLiveSelectV1(program,options);
  const init=unit.body.find(row=>row[0]==='let' && row[2]==='int')[3];
  assert.equal(init[0],'join');
  assert.equal(init[1][0],'static');
  assert.equal(init[1][1].length,2);
  assert.deepEqual(init[1][1][0][1],['if',['selected',1],['member',1,'i64'],'73']);
  for (const invalid of [program.replace(' fi }',' }'),program.replace('else ^ 73','else ^ y'),
    program.replace('b >>','b > >'),program.replace('}, when','} when')]) {
    for (const compile of [compileLiveSelectV1,s=>lowerLiveSelectV1(s,options)])
      assert.throws(()=>compile(invalid),/E_LIVE_SELECT_PROFILE/);
  }
});
