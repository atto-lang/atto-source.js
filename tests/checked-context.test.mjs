import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createHash} from 'node:crypto';
import {publishDescribedStrings,publishSourceBoundStrings} from '../src/checked-string-bundle.node.mjs';
import {completePublishedV2,completePublishedV3,obligationKeyV3} from '../src/checked-string-published-gate.node.mjs';
import {obligationKeyV2} from '../src/checked-string-obligation-v2.node.mjs';
const d=c=>c.repeat(64),hash=b=>createHash('sha256').update(b).digest('hex');
test('exact context fields for both versions and empty/nonempty inventories',()=>{
  const parent=mkdtempSync(join(tmpdir(),'atto-context-'));
  const source=d('a');let checks=0;
  try{
    for(const census of [[],[[d('0'),d('1'),d('2'),d('3'),Buffer.from([4]),Buffer.from([5])]]]){
      const v2=join(parent,'v2'+census.length),v3=join(parent,'v3'+census.length);
      publishDescribedStrings(v2,census);publishSourceBoundStrings(v3,census,source);
      for(const level of ['parse','prepare','plan','execute']){
        const ctx={engine:d('6'),engine_version:d('7'),policy:d('8'),level};
        const receipts=key=>census.map(([literal,provider,schema,options,payload,metadata])=>({key:key({literal,provider,schema,options,payload:hash(payload),metadata:hash(metadata),...ctx}),status:'passed',original_executed:level==='execute'}));
        const r2=receipts(obligationKeyV2),r3=receipts(e=>obligationKeyV3(source,e));
        const check=(c,want)=>{assert.equal(completePublishedV2(v2,census,c,r2),want);assert.equal(completePublishedV3(v3,census,source,c,r3),want);checks+=2;};
        check(ctx,true);check(Object.fromEntries(Object.entries(ctx).reverse()),true);
        check({...ctx,extra:'ignored'},false);check(Object.create(ctx),false);check(Object.assign([],ctx),false);
        for(const k of Object.keys(ctx)){const c={...ctx};delete c[k];check(c,false);}
        check({...ctx,policy:d('9')},census.length===0);
      }
    }
    assert.equal(checks,160);console.log(checks+' context shape and value checks');
  }finally{rmSync(parent,{recursive:true,force:true});}
});
