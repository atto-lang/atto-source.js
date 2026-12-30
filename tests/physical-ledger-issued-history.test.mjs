import test from 'node:test';
import assert from 'node:assert/strict';
import {createPhysicalReservationLedger as create} from '../src/physical-reservation-ledger-v1.mjs';

// Independent issued-history oracle: an abstract live multiset, not a slot or ticket encoder.
test('bounded mixed receipt histories refine independent accounting oracle',()=>{
 let histories=0,steps=0,accepted=0,denied=0,refunds=0,rejected=0,foreign=0,stale=0;
 for(const slots of [1,2])for(let word=0;word<8**5;word++){
  const limits=[[3n,4n],[4n,5n]], ledgers=limits.map(([c,p])=>create(c,slots,p));
  const issued=[];let code=word;
  const expected=i=>issued.filter(x=>x.owner===i&&x.live).reduce((a,x)=>[a[0]+x.c,a[1]+x.p,a[2]+1],[0n,0n,0]);
  for(let depth=0;depth<5;depth++){
   const op=code%8;code=Math.floor(code/8);
   if(op<4){
    const i=op>>1,scalar=Boolean(op&1),c=scalar?2n:1n,p=c+1n;
    const [used,reserved,count]=expected(i);
    const ok=count<slots&&used+c<=limits[i][0]&&reserved+p<=limits[i][1];
    const v=scalar?ledgers[i].reserveToken(c,p):ledgers[i].reserve(c,p);
    assert.equal(v!==(scalar?0n:null),ok);
    if(ok){assert.ok(!issued.some(x=>x.v===v));issued.push({owner:i,scalar,c,p,v,live:true});accepted++;}
    else denied++;
   }else{
    const i=(op-4)>>1,r=issued[(op&1)?issued.length-1:0];
    const ok=Boolean(r&&r.live&&r.owner===i);
    const result=r?(r.scalar?ledgers[i].acknowledgeReclaimToken(r.v):ledgers[i].acknowledgeReclaim(r.v)):ledgers[i].acknowledgeReclaimToken(0n);
    assert.equal(result,ok);
    if(ok){r.live=false;refunds++;}else{rejected++;if(r&&r.owner!==i)foreign++;if(r&&!r.live)stale++;}
   }
   for(let i=0;i<2;i++){const [charged,reserved]=expected(i);assert.deepEqual(ledgers[i].usage(),{charged,reserved});}
   steps++;
  }
  histories++;
 }
 assert.equal(histories,65536);assert.equal(steps,327680);
 for(const n of [accepted,denied,refunds,rejected,foreign,stale])assert.ok(n>0,'nonvacuous history class');
 console.log('MIXED_ISSUED_HISTORY_PASS '+JSON.stringify({histories,steps,accepted,denied,refunds,rejected,foreign,stale}));
});
test('wrong representation and fabricated receipts never refund live entries',()=>{
 const a=create(8n,2,10n),b=create(8n,2,10n);
 const object=a.reserve(2n,3n),token=a.reserveToken(3n,4n),peer=b.reserveToken(1n,2n);
 assert.ok(object&&token&&peer);
 for(const invalid of [null,{},Object.create(null),token,peer])assert.equal(a.acknowledgeReclaim(invalid),false);
 for(const invalid of [0n,-1n,(1n<<64n)-1n,object,peer])assert.equal(a.acknowledgeReclaimToken(invalid),false);
 assert.deepEqual(a.usage(),{charged:5n,reserved:7n});assert.deepEqual(b.usage(),{charged:1n,reserved:2n});
 assert.equal(a.acknowledgeReclaim(object),true);assert.equal(a.acknowledgeReclaimToken(token),true);
 assert.equal(b.acknowledgeReclaimToken(peer),true);
 assert.deepEqual(a.usage(),{charged:0n,reserved:0n});
});
