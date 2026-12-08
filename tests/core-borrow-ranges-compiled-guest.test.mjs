import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {compileProgramV2,compileToProgramIRV2,compileProgramIRV2} from '../src/program-v2.mjs';

// Scalar policy functions, not typed loan issuance or compiler MIR proof.
const pin=async(path,sha)=>{
  const bytes=await readFile(new URL('../'+path,import.meta.url));
  assert.equal(createHash('sha1').update('blob '+bytes.length+'\0').update(bytes).digest('hex'),sha,path);
  return bytes.toString('utf8');
};
const source=await pin('stdlib/core/borrow_ranges.atto','03bbb4b57e0a8fde82a47843804c2413535d8634');
const contract=JSON.parse(await pin('contracts/atto-core-borrow-ranges-v1.json','a6e35b7605c758559c9bdc094aacde152be7f2c0'));
const load=async src=>{
  const code=compileProgramV2(src),ir=compileToProgramIRV2(src);
  assert.equal(compileProgramIRV2(JSON.parse(JSON.stringify(ir))),code);
  return import('data:text/javascript;base64,'+Buffer.from(code).toString('base64'));
};
test('unaltered core borrow range policy compiles and executes all shared vectors',async()=>{
  const guest=await load(source);
  assert.deepEqual(Object.keys(guest).sort(),Object.keys(contract.api).sort());
  assert.equal(contract.vectors.length,64);
  for(const v of contract.vectors){
    const types=contract.api[v.fn];
    const args=v.args.map((x,i)=>types[i]==='int'?BigInt(x):x);
    assert.equal(guest[v.fn](...args),v.expected,v.id);
  }
  console.log('BORROW_RANGE_COMPILED_GUEST_PASS vectors=64 scope=SCALAR_POLICY_ONLY');
});

test('real emitted guest agrees with unbounded-integer half-open interval oracle',async()=>{
  const g=await load(source);
  const MIN=-(1n<<63n),MAX=(1n<<63n)-1n;
  const values=[MIN,-1n,0n,1n,2n,3n,MAX-1n,MAX];
  const fits=(n,s,l)=>n>=0n&&s>=0n&&l>=0n&&s+l<=n;
  const overlaps=(n,a,x,b,y)=>!fits(n,a,x)||!fits(n,b,y)||
    (x>0n&&y>0n&&a<b+y&&b<a+x);
  let checks=0;
  for(const n of values)for(const a of values)for(const x of values){
    const va=fits(n,a,x);
    assert.equal(g.range_fits(n,a,x),va);checks++;
    for(const b of values)for(const y of values){
      const ov=overlaps(n,a,x,b,y);
      assert.equal(g.ranges_overlap(n,a,x,b,y),ov);checks++;
      assert.equal(g.mutable_split_admissible(n,a,x,b,y),va&&fits(n,b,y)&&!ov);checks++;
    }
  }
  const readers=[MIN,-1n,0n,1n,2n,1023n,1024n,1025n,MAX];
  for(const count of readers)for(const writer of [false,true]){
    assert.equal(g.write_loan_slot_admissible(count,writer),count===0n&&!writer);checks++;
    for(const live of [false,true]){
      assert.equal(g.owner_move_slot_admissible(live,count,writer),live&&count===0n&&!writer);checks++;
    }
    for(const cap of readers)for(const queued of [-1n,0n,1n]){
      const expected=cap>=1n&&cap<=1024n&&count>=0n&&count<cap&&!writer&&queued===0n;
      assert.equal(g.read_loan_slot_admissible(count,cap,writer,queued),expected);checks++;
    }
  }
  assert.equal(checks,66588);
  const old='return length_bytes <= region_bytes - start_bytes;';
  assert.equal(source.split(old).length,2);
  const mutant=await load(source.replace(old,'return length_bytes < region_bytes - start_bytes;'));
  assert.equal(g.range_fits(1n,0n,1n),true);
  assert.equal(mutant.range_fits(1n,0n,1n),false);
  console.log('BORROW_RANGE_COMPILED_ORACLE_PASS checks='+checks+' mutation_detected=1 scope=SCALAR_POLICY_ONLY');
});
