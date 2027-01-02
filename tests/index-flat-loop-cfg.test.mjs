import test from 'node:test';
import assert from 'node:assert/strict';
import {indexCfgV1} from '../src/index-facts-v1.node.mjs';
import {compileProgramV2} from '../src/program-v2.mjs';
import {createHash} from 'node:crypto';
test('flat swap loop receipt and emitted guest agree on exact trip count',async()=>{
 let cases=0;
 for(const n of [0,1,2,3,7,16])for(const [a,bValue] of [[7,9],[9,7],[0,42],[42,42]]){
  const src='pub fnc main():int { let int i='+n+'; let int a='+a+'; let int b='+bValue+'; while i neq 0 do const old=a; set a <- b; set b <- old; set i <- i-1; done return a; }';
  const raw=indexCfgV1(src,'logical/loop'),doc=JSON.parse(raw),f=doc.functions[0];
  assert.equal(doc.source_sha256,createHash('sha256').update(src).digest('hex'));
  assert.equal(raw,indexCfgV1(src,'logical/loop'));
  const blocks=new Map(f.blocks.map(b=>[b.id,b])),v=new Map();
  let id=f.entry,incoming=[],fuel=2000,back=0;
  while(true){
   assert.ok(fuel-->0);
   const b=blocks.get(id);b.params.forEach((p,i)=>v.set(p.id,incoming[i]));
   for(const o of b.ops){
    let x;switch(o.op){
     case 'ConstantI64':x=BigInt(o.integer);break;
     case 'NotEqualI64':x=v.get(o.left)!==v.get(o.right);break;
     case 'CheckedSubtract':x=v.get(o.left)-v.get(o.right);break;
     default:throw Error(o.op);
    }v.set(o.id,x);
   }
   const t=b.term;if(t.op==='return'){assert.equal(v.get(t.value),BigInt(n%2?bValue:a));break;}
   const e=t.op==='jump'?t.edge:v.get(t.condition)?t.yes:t.no;
   if(t.op==='jump'&&blocks.get(e.target).params.length&&id!==f.entry)back++;
   incoming=e.args.map(x=>v.get(x));id=e.target;
  }
  assert.equal(back,n);
  const guest=await import('data:text/javascript;base64,'+Buffer.from(compileProgramV2(src)).toString('base64'));
  assert.equal(guest.main(),BigInt(n%2?bValue:a));cases++;
 }
 assert.equal(cases,24);console.log('JS_FLAT_LOOP_CFG_PASS cases=24 guest_calls=24');
});
