import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {mkdtempSync,rmSync,readFileSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {publishSourceBoundStrings,publishDescribedStrings} from '../src/checked-string-bundle.node.mjs';
import {completePublishedV3 as complete,obligationKeyV3 as key} from '../src/checked-string-published-gate.node.mjs';
import {obligationKeyV2} from '../src/checked-string-obligation-v2.node.mjs';
const d=c=>c.repeat(64),hash=b=>createHash('sha256').update(b).digest('hex');
const item=(id,m)=>[d(id),d('5'),d('3'),d('4'),Buffer.from([13,10,0]),Buffer.from([m])];
const expected=([literal,provider,schema,options,payload,metadata],ctx)=>({literal,provider,schema,options,payload:hash(payload),metadata:hash(metadata),...ctx});
const receipt=(e,s,ctx)=>({key:key(s,expected(e,ctx)),status:'passed',original_executed:ctx.level==='execute'});
test('v3 source-bound receipt parity',()=>{
  const a=item('0',1),b=item('1',2),census=[a,b],source=d('a'),other=d('b');
  const parent=mkdtempSync(join(tmpdir(),'atto-v3-admit-'));
  const root=join(parent,'v3'),stale=join(parent,'stale'),legacy=join(parent,'v2'),empty=join(parent,'empty');
  try{
    publishSourceBoundStrings(root,census,source);publishSourceBoundStrings(stale,census,other);publishDescribedStrings(legacy,census);publishSourceBoundStrings(empty,[],source);
    const keys=[];let checks=0;
    for(const level of ['parse','prepare','plan','execute']){
      const ctx={engine:d('6'),engine_version:d('7'),policy:d('8'),level};
      const r=census.map(e=>receipt(e,source,ctx)),o=census.map(e=>receipt(e,other,ctx));keys.push(level.toUpperCase()+' '+r[0].key);
      const pool=[...r,...o,{...r[0],key:obligationKeyV2(expected(a,ctx))},{...r[0],status:'failed'},{...r[0],original_executed:!r[0].original_executed}];
      for(const x of pool)for(const y of pool)for(const dir of [root,stale,legacy])for(const s of [source,other]){
        const rr=[x,y],want=(dir===root&&s===source&&r.every(v=>rr.includes(v)))||(dir===stale&&s===other&&o.every(v=>rr.includes(v)));
        assert.equal(complete(dir,census,s,ctx,rr),want);checks++;
      }
      assert.equal(complete(empty,[],source,ctx,[]),true);assert.equal(complete(empty,[],other,ctx,[]),false);
      assert.equal(complete(root,[a,a],source,ctx,[r[0],r[0]]),false);
      assert.equal(complete(root,census,'bad',ctx,r),false);
      assert.equal(complete(root,census,source,{...ctx,policy:d('9')},r),false);
    }
    assert.equal(checks,1176);
    if(process.env.ATTO_JAVA_V3_KEYS)assert.deepEqual(keys,readFileSync(process.env.ATTO_JAVA_V3_KEYS,'utf8').split('\n').slice(0,4));
    console.log(checks+' v3 combinations, four levels and Java key parity');
  }finally{rmSync(parent,{recursive:true,force:true});}
});
