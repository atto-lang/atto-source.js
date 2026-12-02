// Actual emitted ESM relational conformance; no host I/O inside the guest.
import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {compileAttoScalarV1,compileScalarEntryCountsV1,compileScalarCallCountsV1} from '../src/program-v2.mjs';
import {encodeFrame} from './call-count-frame.mjs';
const source="fnc left(int a, int b): int { return a / b; }\nfnc right(int c, int d): int { return c + d; }\npub fnc combine(int a, int b, int c, int d): int { return left(a,b) + right(c,d); }";
function reference(a,b,c,d) {
  const lo=-(1n<<63n),hi=(1n<<63n)-1n;
  const calls={left:[1,0,0],right:[0,0,0],combine:[1,0,0]};
  const fail=(site,kind)=>{calls[site][2]++;if(site!=="combine")calls.combine[2]++;return {kind,calls};};
  if(b===0n)return fail("left","division");
  if(a===lo&&b===-1n)return fail("left","overflow");
  const l=a/b;calls.left[1]++;
  calls.right[0]++;
  const r=c+d;
  if(r<lo||r>hi)return fail("right","overflow");
  calls.right[1]++;
  const sum=l+r;
  if(sum<lo||sum>hi)return fail("combine","overflow");
  calls.combine[1]++;
  return {kind:"value",value:sum,calls};
}

const values=[-(1n<<63n),-(1n<<63n)+1n,-2n,-1n,0n,1n,2n,(1n<<63n)-1n];
const load=(code,tag)=>import('data:text/javascript,'+encodeURIComponent(code)+'#'+tag);
const sha=x=>createHash('sha256').update(x).digest('hex');
const snapshotName='@atto/profile-call-counts-v1';
const entryName='@atto/profile-entry-counts-v1';
function outcome(g,args){
  try{return {ok:true,value:g.combine(...args)};}
  catch(e){return {ok:false,name:e.name,code:e.code,abiCode:e.abiCode,message:e.message};}
}
test('4096 checked scalar traces preserve outcomes, evaluation order and exact counters',async()=>{
  const off=compileAttoScalarV1(source),entry=compileScalarEntryCountsV1(source),on=compileScalarCallCountsV1(source);
  assert.equal(compileAttoScalarV1(source),off);
  const [plain,only,guest]=await Promise.all([load(off,'rel-off'),load(entry.code,'rel-entry'),load(on.code,'rel-call')]);
  assert.equal(plain[snapshotName],undefined);
  const sites=Object.fromEntries(on.sites.map(r=>[r.name,r.site]));
  const entrySites=Object.fromEntries(entry.sites.map(r=>[r.name,r.site]));
  assert.deepEqual(sites,entrySites);
  assert.equal(Object.keys(sites).length,3);
  const total={left:[0,0,0],right:[0,0,0],combine:[0,0,0]};
  const rows=()=>Object.fromEntries(guest[snapshotName]().map(r=>[r.site,r]));
  const entries=()=>Object.fromEntries(only[entryName]().map(r=>[r.site,r]));
  // Calibrate distinct typed errors from independently selected plain cases;
  // the oracle predicts the class and ordering, not implementation text.
  const div=outcome(plain,[1n,0n,0n,0n]);
  const over=outcome(plain,[-(1n<<63n),-1n,0n,0n]);
  assert.equal(div.ok,false);assert.equal(over.ok,false);
  assert.notDeepEqual(div,over);
  let executed=0;
  const classes={value:0,division:0,overflow:0,leftFailed:0,rightFailed:0,combineFailedAfterBoth:0};
  for(const a of values)for(const b of values)for(const c of values)for(const d of values){
    const args=[a,b,c,d],want=reference(...args),label=args.join(',');
    const baseline=outcome(plain,args),observed=outcome(guest,args),entryObserved=outcome(only,args);
    assert.deepEqual(observed,baseline,label);
    assert.deepEqual(entryObserved,baseline,label);
    assert.deepEqual(baseline,want.kind==='value'?{ok:true,value:want.value}:want.kind==='division'?div:over,label);
    classes[want.kind]++;
    if(want.calls.left[2])classes.leftFailed++;
    else if(want.calls.right[2])classes.rightFailed++;
    else if(want.calls.combine[2])classes.combineFailedAfterBoth++;
    const current=rows(),currentEntries=entries();
    for(const name of Object.keys(total)){
      for(let i=0;i<3;i++)total[name][i]+=want.calls[name][i];
      const [entered,normal,exceptional]=total[name];
      assert.deepEqual(current[sites[name]],{site:sites[name],entered,normal,exceptional,saturated:false},name+' '+label);
      assert.deepEqual(currentEntries[sites[name]],{site:sites[name],count:entered,saturated:false},name+' '+label);
    }
    executed++;
  }
  assert.equal(executed,4096);
  assert.ok(Object.values(classes).every(n=>n>0),'all outcome and failure locations exercised');
  const saved=guest[snapshotName](),savedEntry=only[entryName]();
  for(const invalid of [[1,1n,0n,0n],[1n,1n,0n],[1n,1n,0n,0n,0n],[1n<<63n,1n,0n,0n]]){
    const expected=outcome(plain,invalid);
    assert.equal(expected.ok,false);
    assert.deepEqual(outcome(only,invalid),expected);
    assert.deepEqual(outcome(guest,invalid),expected);
    assert.deepEqual(guest[snapshotName](),saved);
    assert.deepEqual(only[entryName](),savedEntry);
  }
  const frame=encodeFrame(saved,1n);
  assert.equal(frame.length,84);
  const view=new DataView(frame.buffer,frame.byteOffset,frame.byteLength);
  assert.equal(view.getUint32(8,true),3);
  for(const [i,row] of saved.entries()){
    const j=24+20*i;
    assert.deepEqual([0,4,8,12].map(k=>view.getUint32(j+k,true)),[row.site,row.entered,row.normal,row.exceptional]);
    assert.equal(view.getUint32(j+16,true),0);
  }
  console.log(JSON.stringify({kind:'scalar_profile_relational_v1',executed,classes,total,source_sha256:sha(source),off_sha256:sha(off),entry_sha256:sha(entry.code),on_sha256:sha(on.code),frame_sha256:sha(frame)}));
});
