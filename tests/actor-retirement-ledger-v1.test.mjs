import test from 'node:test';
import assert from 'node:assert/strict';
import {RetirementLedger} from '../src/actor-retirement-ledger-v1.mjs';

test('physical completion transfers obligation; retirement waits for callback handler',()=>{
 const l=new RetirementLedger(3),foreign=new RetirementLedger(1);
 const h=l.beginHandler(),a=l.launchIo(h),b=l.launchIo(h),other=foreign.beginHandler();
 const before=l.stats();assert.throws(()=>l.launchIo(h),/full/);assert.throws(()=>l.finishHandler(other),/obligation/);assert.deepEqual(l.stats(),before);
 l.close();l.finishHandler(h);assert.equal(l.tryRetire(),false);
 l.completeIo(a);assert.throws(()=>l.completeIo(a),/obligation/);assert.equal(l.tryRetire(),false);
 l.startCallback(a);l.finishHandler(a);assert.throws(()=>l.startCallback(a),/obligation/);
 l.completeIo(b);l.startCallback(b);const child=l.launchIo(b);l.finishHandler(b);assert.equal(l.tryRetire(),false);
 l.completeIo(child);l.startCallback(child);l.finishHandler(child);
 assert.equal(l.tryRetire(),true);assert.equal(l.tryRetire(),true);assert.throws(()=>l.beginHandler(),/closing/);
 const next=new RetirementLedger(3);assert.throws(()=>next.completeIo(child),/obligation/);assert.deepEqual(next.stats(),{handlers:0,io:0,callbacks:0,closing:false,retired:false});
});

test('bounded identity histories match independent obligation oracle',()=>{
 for(let seed=1;seed<=2048;seed++){
  let rng=seed,closing=false,retired=false;const records=[],l=new RetirementLedger(3);
  const rand=n=>{rng^=rng<<13;rng^=rng>>>17;rng^=rng<<5;return (rng>>>0)%n;};
  for(let i=0;i<64;i++){
   const op=i===40?5:rand(7),r=records.length?records[rand(records.length)]:{token:{},stage:'dead'};
   const live=records.filter(x=>x.stage!=='dead').length,before=l.stats();
   const deny=(fn,re)=>{assert.throws(fn,re);assert.deepEqual(l.stats(),before);};
   if(op===0){if(closing)deny(()=>l.beginHandler(),/closing/);else if(live===3)deny(()=>l.beginHandler(),/full/);else records.push({token:l.beginHandler(),stage:'handler'});}
   else if(op===1){if(r.stage!=='handler')deny(()=>l.launchIo(r.token),/obligation/);else if(live===3)deny(()=>l.launchIo(r.token),/full/);else records.push({token:l.launchIo(r.token),stage:'io'});}
   else if(op===2){if(r.stage!=='io')deny(()=>l.completeIo(r.token),/obligation/);else{l.completeIo(r.token);r.stage='callback';}}
   else if(op===3){if(r.stage!=='callback')deny(()=>l.startCallback(r.token),/obligation/);else{l.startCallback(r.token);r.stage='handler';}}
   else if(op===4){if(r.stage!=='handler')deny(()=>l.finishHandler(r.token),/obligation/);else{l.finishHandler(r.token);r.stage='dead';}}
   else if(op===5){l.close();closing=true;}
   else{const expected=closing&&live===0;assert.equal(l.tryRetire(),expected);if(expected)retired=true;}
   const count=s=>records.filter(x=>x.stage===s).length;
   assert.deepEqual(l.stats(),{handlers:count('handler'),io:count('io'),callbacks:count('callback'),closing,retired});
  }
 }
 console.log('RETIREMENT_LEDGER_PASS|histories=2048|transitions=131072|guest=no');
});
