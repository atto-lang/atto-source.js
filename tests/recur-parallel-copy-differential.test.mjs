import test from 'node:test';
import assert from 'node:assert/strict';
import {compileProgramV2,compileToProgramIRV2,compileProgramIRV2} from '../src/program-v2.mjs';
test('actual recur lowering preserves arbitrary small parallel assignments',async()=>{
  let cases=0,fanout=0,constants=0;
  for(let n=1;n<=4;n++)for(let x=0;x<(n+1)**n;x++){
    let q=x;const refs=Array.from({length:n},()=>{const r=q%(n+1);q=Math.floor(q/(n+1));return r});
    const names=Array.from({length:n},(_,i)=>'a'+i);
    const initial=Array.from({length:n},(_,i)=>i+1);
    const args=refs.map(r=>r===n?'7':names[r]);
    const packed=names.map((v,i)=>v+'*'+10**i).join('+');
    for(let rounds=1;rounds<=3;rounds++){
      const source='pub fnc main():int { return loop (val i:int=0,'+names.map((v,i)=>'val '+v+':int='+initial[i]).join(',')+') { if i >= '+rounds+' { break '+packed+'; } recur(i+1,'+args.join(',')+'); }; }';
      let values=initial.slice();
      for(let k=0;k<rounds;k++)values=refs.map(r=>r===n?7:values[r]);
      const expected=BigInt(values.reduce((s,v,i)=>s+v*10**i,0));
      const ir=compileToProgramIRV2(source);
      const esm=compileProgramV2(source);
      assert.equal(compileProgramIRV2(JSON.parse(JSON.stringify(ir))),esm);
      const guest=await import('data:text/javascript,'+encodeURIComponent(esm+'\n// case '+cases));
      assert.equal(guest.main(),expected,source);
      cases++;
      if(new Set(refs.filter(r=>r<n)).size<refs.filter(r=>r<n).length)fanout++;
      if(refs.includes(n))constants++;
    }
  }
  assert.equal(cases,2100);
  console.log('ACTUAL_RECUR_PARALLEL_COPY_PASS '+JSON.stringify({cases,fanout,constants}));
});
