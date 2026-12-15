// Candidate authenticated prepare receipt witness. Keys are trusted fixture
// enrollment; durable prepare before signing is an external obligation.
import {createPrivateKey,createPublicKey,sign,verify} from 'node:crypto';
import assert from 'node:assert/strict';
import {plan,complete} from './transaction-binding-v1.mjs';
const fill=(n,v)=>Buffer.alloc(n,v);
const parts=[1,2,3].map((i)=>({id:fill(16,i),epoch:i===1?1n:i===2?9007199254740993n:18446744073709551615n,intent:fill(32,i+10)}));
const digest=plan(fill(16,1),fill(16,2),fill(16,3),parts);
function message(h,p){
  const epoch=Buffer.alloc(8);epoch.writeBigUInt64BE(p.epoch);
  return Buffer.concat([Buffer.from('atto-tx-prepare-receipt-v1\0'),h,p.id,epoch,p.intent]);
}
function admit(h,expected,receipts,enrolled){
  if(!complete(h,expected,receipts))return false;
  try{return receipts.every(r=>{
    const key=enrolled.get(r.participant.id.toString('hex'));
    return key&&Buffer.isBuffer(r.signature)&&r.signature.length===64&&verify(null,message(h,r.participant),key,r.signature);
  });}catch{return false}
}
const vectors=[["8a88e3dd7409f195fd52db2d3cba5d72ca6709bf1d94121bf3748801b40f6f5c","7753074777750a67751bd2d8a70e20a3bf19a2ea2f8147e10387ffadc89952e1f7cdca373142445573a883b0e5093b15f583dbeb5899bfbf19383d5fc3d9fc05"],["8139770ea87d175f56a35466c34c7ecccb8d8a91b4ee37a25df60f5b8fc9b394","21d98602258ccc8f3c9b3ce16767d4f36bdf3473d5b233c69c4982b81cf44d5ad6df7adefdd48b87eea90ca9ea6daaccf280875d8e551d8eba84c52c60f8810d"],["ed4928c628d1c2c6eae90338905995612959273a5c63f93636c14614ac8737d1","a94184fcb3cda40355d35d8aab1c8f1d0b4d3a7afe2e460fcd7f2abbbb3c68ed52fbe8cc352d0258bd28746201651f68a987a1d9e3a60c0acac9dd306bf98e04"]];
const pkcs8=Buffer.from('302e020100300506032b657004220420','hex');
const spki=Buffer.from('302a300506032b6570032100','hex');
const enrollment=new Map();
const keys=parts.map((p,i)=>{
 const priv=createPrivateKey({key:Buffer.concat([pkcs8,fill(32,i+1)]),format:'der',type:'pkcs8'});
 const pub=createPublicKey({key:Buffer.concat([spki,Buffer.from(vectors[i][0],'hex')]),format:'der',type:'spki'});
 assert.deepEqual(createPublicKey(priv).export({format:'der',type:'spki'}),pub.export({format:'der',type:'spki'}));
 enrollment.set(p.id.toString('hex'),pub);return priv;
});
const rs=parts.map((p,i)=>({planDigest:digest,participant:p,signature:sign(null,message(digest,p),keys[i])}));
for(let i=0;i<3;i++)assert.equal(rs[i].signature.toString('hex'),vectors[i][1]);
for(let mask=0;mask<8;mask++)assert.equal(admit(digest,parts,rs.filter((_,i)=>mask&(1<<i)),enrollment),mask===7);
assert.equal(admit(digest,parts,rs.slice().reverse(),enrollment),true);
for(let i=0;i<512;i++){
 const bad=rs.slice(),signature=Buffer.from(rs[1].signature);signature[i>>3]^=1<<(i&7);
 bad[1]={...rs[1],signature};assert.equal(admit(digest,parts,bad,enrollment),false);
}
const foreign=plan(fill(16,1),fill(16,2),fill(16,4),parts);
assert.equal(admit(foreign,parts,rs.map(r=>({...r,planDigest:foreign})),enrollment),false);
const newer=parts.map((p,i)=>i===1?{...p,epoch:p.epoch+1n}:p);
const newerPlan=plan(fill(16,1),fill(16,2),fill(16,3),newer);
assert.equal(admit(newerPlan,newer,rs.map((r,i)=>({...r,planDigest:newerPlan,participant:newer[i]})),enrollment),false);
const wrong=rs.slice();wrong[1]={...wrong[1],signature:sign(null,message(digest,parts[1]),keys[0])};
assert.equal(admit(digest,parts,wrong,enrollment),false);
const missing=new Map(enrollment);missing.delete(parts[1].id.toString('hex'));assert.equal(admit(digest,parts,rs,missing),false);
assert.equal(admit(digest,parts,[rs[0],rs[0],rs[2]],enrollment),false);
const invalid=rs.slice();invalid[1]={...rs[1],signature:Buffer.alloc(63)};assert.equal(admit(digest,parts,invalid,enrollment),false);
console.log('JS_SIGNED_PREPARE_PASS goldens=3 subsets=8 bitflips=512 guest_atto=0');
