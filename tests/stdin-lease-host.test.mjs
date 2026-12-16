import test from 'node:test';
import {StdinLeaseHost} from '../src/stdin-lease-host.mjs';
async function verifyStdinHost(Host){
  const check=(p,m)=>{if(!p)throw Error(m);};
  const eq=(a,b,m)=>check(JSON.stringify(a)===JSON.stringify(b),m+":"+JSON.stringify(a));
  const flush=async()=>{for(let i=0;i<12;i++)await Promise.resolve();};
  const gate=()=>{let open,fail;const promise=new Promise((r,j)=>{open=r;fail=j;});return {promise,open,fail};};
  const results=[];
  {
    const calls=[];const q=new Host(()=>{const g=gate();calls.push(g);return g.promise;},8);
    const a=q.claim("stream").token;
    eq(q.claim("read"),{ok:false,code:"CONSUMER_BUSY"},"exclusive alias lease");
    const pending=q.read(a);eq(await q.read(a),{ok:false,code:"READ_BUSY"},"one demand");
    await flush();check(calls.length===1,"one physical read");
    check(q.cancel(a),"cancel");eq(await pending,{ok:false,code:"CANCELLED"},"cancel result");
    eq(q.accounting,{lease:0,pending:0,physical:1,stagedRecords:0,stagedBytes:0},"physical retained");
    const b=q.claim("read").token;const next=q.read(b);await flush();
    check(calls.length===1,"second physical read");
    eq(await q.read(a),{ok:false,code:"STALE_LEASE"},"stale token");
    check(!q.cancel(a),"stale cancel");
    calls[0].open("");eq(await next,{ok:true,value:""},"empty line preserved");
    const c=q.claim("stream").token;const tail=q.read(c);await flush();calls[1].open("é");eq(await tail,{ok:true,value:"é"},"final line");
    const eof=q.read(c);await flush();calls[2].open(null);eq(await eof,{ok:true,value:null},"EOF");
    const d=q.claim("read").token;eq(await q.read(d),{ok:true,value:null},"sticky EOF");check(calls.length===3,"EOF re-read");
    await q.revoke();results.push("exclusive lease, cancellation, successor, empty/final/EOF");
  }
  {
    const g=gate();const q=new Host(()=>g.promise,8);
    const a=q.claim("read").token,p=q.read(a);await flush();q.cancel(a);await p;
    g.open("😀");await flush();
    eq(q.accounting,{lease:0,pending:0,physical:0,stagedRecords:1,stagedBytes:4},"staged bytes");
    const b=q.claim("read").token;eq(await q.read(b),{ok:true,value:"😀"},"staged successor");await q.revoke();
    results.push("cancel without successor preserves one bounded record");
  }
  for(const value of ["\ud800","ééé","😀😀",42]){
    const q=new Host(()=>value,4);const a=q.claim("read").token;
    eq(await q.read(a),{ok:false,code:"INVALID_OR_OVERSIZE_RECORD"},"bad record");
    const b=q.claim("read").token;eq(await q.read(b),{ok:false,code:"INVALID_OR_OVERSIZE_RECORD"},"sticky malformed");
    await q.revoke();results.push("malformed or oversize denied");
  }
  {
    const g=gate();const q=new Host(()=>g.promise);const a=q.claim("stream").token,p=q.read(a);await flush();
    let retired=false;const r=q.revoke();void r.then(()=>retired=true);await flush();
    eq(await p,{ok:false,code:"REVOKED"},"revoked demand");check(!retired&&q.accounting.physical===1,"premature revoke retirement");
    eq(q.claim("read"),{ok:false,code:"REVOKED"},"no cross-grant reuse");
    g.open("secret");await r;check(retired&&q.accounting.physical===0&&q.accounting.stagedRecords===0,"late revoked bytes");
    results.push("revocation separates logical and physical retirement");
  }
  {
    let calls=0;const q=new Host(()=>{calls++;return "x";});const a=q.claim("read").token,p=q.read(a);
    await q.revoke();eq(await p,{ok:false,code:"REVOKED"},"prestart revocation");check(calls===0,"revoked provider invoked");
    results.push("revocation before provider dispatch");
  }
  {
    let calls=0;const q=new Host(()=>{calls++;throw Error("host private");});
    for(let i=0;i<2;i++){const a=q.claim("read").token;eq(await q.read(a),{ok:false,code:"SOURCE_FAILURE"},"checked failure");}
    check(calls===1,"failure re-read");await q.revoke();results.push("sticky source failure");
  }
  return results;
}
test('descriptor-local stdin lease and retirement', {timeout:5000}, async()=>{console.log(await verifyStdinHost(StdinLeaseHost));});
