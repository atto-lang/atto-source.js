import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {mkdtempSync,readFileSync,readdirSync,writeFileSync,unlinkSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {publishDescribedStrings} from '../src/checked-string-bundle.node.mjs';
import {obligationKeyV2} from '../src/checked-string-obligation-v2.node.mjs';
import {completePublishedV2 as complete} from '../src/checked-string-published-gate.node.mjs';
const d=c=>c.repeat(64),hash=b=>createHash('sha256').update(b).digest('hex');
const item=(id,m)=>[d(id),d('5'),d('3'),d('4'),Buffer.from([13,10,0]),Buffer.from([m])];
const ctx={engine:d('6'),engine_version:d('7'),policy:d('8'),level:'prepare'};
const receipt=([literal,provider,schema,options,payload,metadata],context=ctx)=>({key:obligationKeyV2({literal,provider,schema,options,payload:hash(payload),metadata:hash(metadata),...context}),status:'passed',original_executed:context.level==='execute'});
test('combined v2 gate, Java key parity and exact inventory',()=>{
  const census=[item('0',1),item('1',2)],r=census.map(e=>receipt(e));
  assert.equal(r[0].key,'ea13a03f2cddc6eec80a5d2fbb31d266e432af6ec2ee65cd3b1a10a52862f56d');
  const parent=mkdtempSync(join(tmpdir(),'atto-complete-')),root=join(parent,'out');
  try{
    publishDescribedStrings(root,census);
    const files=new Map(readdirSync(root).map(n=>[n,readFileSync(join(root,n))]));
    let checks=0;
    for(let mask=0;mask<243;mask++){
      for(const n of readdirSync(root))unlinkSync(join(root,n));
      let code=mask,valid=true;
      for(const [n,bytes] of files){const state=code%3;code=Math.floor(code/3);valid&&=state===1;if(state===1)writeFileSync(join(root,n),bytes);if(state===2){const wrong=Buffer.from(bytes);wrong[0]^=1;writeFileSync(join(root,n),wrong);}}
      for(const extra of [false,true]){
        if(extra)writeFileSync(join(root,'extra'),'');
        assert.equal(complete(root,census,ctx,r),valid&&!extra);
        assert.equal(complete(root,census,ctx,[r[0],r[0]]),false);
        assert.equal(complete(root,census,{...ctx,policy:d('9')},r),false);
        checks+=3;if(extra)unlinkSync(join(root,'extra'));
      }
    }
    for(const n of readdirSync(root))unlinkSync(join(root,n));
    for(const [n,b] of files)writeFileSync(join(root,n),b);
    for(const level of ['parse','prepare','plan','execute']){
      const c={...ctx,level},rr=census.map(e=>receipt(e,c));
      assert.equal(complete(root,census.toReversed(),c,rr),true);
      assert.equal(complete(root,census,c,[{...rr[0],original_executed:!rr[0].original_executed},rr[1]]),false);
    }
    assert.equal(complete(root,[item('0',9),census[1]],ctx,r),false);
    assert.equal(complete(root,[census[0],census[0]],ctx,r),false);
    assert.equal(complete(root,null,ctx,r),false);
    assert.equal(checks,1458);console.log('1458 combined checks, four levels, Java digest and stale census controls');
  }finally{rmSync(parent,{recursive:true,force:true});}
});
