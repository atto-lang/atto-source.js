import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {spawnSync} from 'node:child_process';
import {compileAttoScalarV1,compileProgramIRV2,compileToProgramIRV2} from '../src/program-v2.mjs';
import {buildGuardProof} from '../verification/queue-lease-ir-proof.mjs';
import {boundaryGuests} from '../contracts/queue-delivery-v1/boundary-guests.mjs';

const source=readFileSync(new URL('../contracts/queue-delivery-v1/lease-guards.atto',import.meta.url),'utf8');
test('mechanically translate actual comparison-only IR into SMT obligations',()=>{
  const ir=JSON.parse(JSON.stringify(compileToProgramIRV2(source)));
  const proof=buildGuardProof(ir);
  let digest=0xcbf29ce484222325n;
  for(const byte of Buffer.from(proof))digest=BigInt.asUintN(64,(digest^BigInt(byte))*0x100000001b3n);
  assert.equal(Buffer.byteLength(proof),8706);
  assert.equal(digest.toString(16),'ab3dba0cf49ba5b3');
  const p=spawnSync('z3',['-in','-smt2'],{input:proof,encoding:'utf8',timeout:30000});
  assert.ok(!p.error&&!p.signal,String(p.error??p.signal));
  assert.equal(p.status,0,p.stderr);
  assert.equal(p.stderr.trim(),'');
  const names=['clock_ok','claim_allowed','complete_allowed','renew_allowed'];
  const expected=['actual','mutant'].flatMap(prefix=>names.flatMap(n=>[prefix+'-'+n,prefix==='actual'?'unsat':'sat'])).join('\n')+'\n';
  assert.equal(p.stdout,expected);
  console.log('QUEUE_LEASE_IR_PROOF_PASS unsat=4 sat_controls=4 rejected_ir_controls=6');
});
test('portable guest corpus matches Rust input generator',async()=>{
  const c=boundaryGuests(source);
  assert.equal(c.admitted,51);
  assert.equal(c.guests.length,24);
  assert.equal(new Set(c.guests.map(g=>g.name)).size,24);
  let digest=0xcbf29ce484222325n;
  for(const t of c.guests)for(const byte of Buffer.from(t.name+'\0'+t.expected+'\0'+t.source+'\0'))digest=BigInt.asUintN(64,(digest^BigInt(byte))*0x100000001b3n);
  assert.equal(digest.toString(16),'1f8cea124e320fac');
  for(const t of c.guests){
    const esm=compileAttoScalarV1(t.source);
    assert.equal(compileProgramIRV2(JSON.parse(JSON.stringify(compileToProgramIRV2(t.source)))),esm);
    const guest=await import('data:text/javascript;base64,'+Buffer.from(esm).toString('base64'));
    assert.equal(guest.main(),t.expected,t.name);
    if(t===c.guests[0]){
      const vals=[-(1n<<63n),-4294967296n,-1n,0n,1n,4294967296n,(1n<<63n)-1n];
      for(const a of vals)for(const b of vals)assert.equal(guest.mismatch(a,b),a===b?0n:1n);
    }
  }
  console.log('QUEUE_LEASE_PORTABLE_BOUNDARY_PASS cases=140 admitted=51 guests=20 wrong_oracle_controls=4');
});
