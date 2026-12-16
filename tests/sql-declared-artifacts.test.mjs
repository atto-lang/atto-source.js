import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync,readFileSync,writeFileSync,readdirSync,existsSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createHash} from 'node:crypto';
import {collectDeclaredSqlLiteralUnit as collect} from '../src/sql-literal-unit.node.mjs';
import {assembleDeclaredSqlCensus as assemble} from '../src/sql-declared-descriptor-census.node.mjs';
import {publishDeclaredSqlArtifacts as publish,matchesDeclaredSqlArtifacts as matches,completeDeclaredSqlAdmission as complete} from '../src/sql-declared-artifacts.node.mjs';
import {obligationKeyV3} from '../src/checked-string-published-gate.node.mjs';
const hash=b=>createHash('sha256').update(b).digest('hex'),d=c=>c.repeat(64);
const prefix='define schema alpha as define table a as pub val int id; end end\n';
const meta=kind=>Buffer.from(['atto.sql.checked-metadata.v1','SELECT id FROM a','0','0','1','id',kind,'0'].map(s=>Buffer.byteLength(s)+':'+s).join(''));
test('source recomputation and v3 artifact/receipt gate composition',()=>{
  const parent=mkdtempSync(join(tmpdir(),'atto-declared-artifacts-'));let checks=0;
  try{
    for(const n of [0,2]){
      const source=Buffer.from(prefix+'sql<schema=alpha>"select id from a";\n'.repeat(n)),root=join(parent,'out'+n);
      const descriptors=collect('demo','unit.atto',source).literals.map(x=>[x.id,meta('INT')]);
      const census=assemble('demo','unit.atto',source,descriptors);
      publish(root,'demo','unit.atto',source,descriptors);
      const files=new Map(readdirSync(root).map(name=>[name,readFileSync(join(root,name))]));
      assert.equal(files.size,1+2*n);assert.equal(matches(root,'demo','unit.atto',source,descriptors),true);
      for(const level of ['parse','prepare','plan','execute']){
        const ctx={engine:d('6'),engine_version:d('7'),policy:d('8'),level};
        const receipts=census.entries.map(([literal,provider,schema,options,payload,metadata])=>({key:obligationKeyV3(census.source,{literal,provider,schema,options,payload:hash(payload),metadata:hash(metadata),...ctx}),status:'passed',original_executed:level==='execute'}));
        const check=(want,bytes=source,ds=descriptors,c=ctx,rr=receipts,p='unit.atto')=>{assert.equal(complete(root,'demo',p,bytes,ds,c,rr),want);checks++;};
        check(true);check(true,source,descriptors.toReversed(),ctx,receipts.toReversed());
        check(false,Buffer.concat([source,Buffer.from(' ')]));check(false,source,descriptors,ctx,receipts,'other.atto');
        check(false,Buffer.concat([source,Buffer.from(' broken')]));check(false,source,descriptors,{...ctx,extra:1});
        check(false,source,descriptors,ctx,[...receipts,{key:d('f'),status:'passed',original_executed:false}]);
        if(n){check(false,source,descriptors.map(([id])=>[id,meta('TEXT')]));check(false,source,descriptors,ctx,[receipts[0],receipts[0]]);}
        for(const [name,data] of files){writeFileSync(join(root,name),Buffer.concat([data,Buffer.from('!')]));check(false);assert.equal(matches(root,'demo','unit.atto',source,descriptors),false);assert.equal(readFileSync(join(root,name)).at(-1),33);writeFileSync(join(root,name),data);}
      }
      assert.deepEqual(new Map(readdirSync(root).map(name=>[name,readFileSync(join(root,name))])),files);
      const bad=join(parent,'bad'+n);assert.throws(()=>publish(bad,'demo','unit.atto',Buffer.concat([source,Buffer.from(' broken')]),descriptors),TypeError);assert.equal(existsSync(bad),false);
    }
    assert.equal(checks,88);console.log(checks+' combined source/artifact/receipt checks; synthetic receipts only');
  }finally{rmSync(parent,{recursive:true,force:true});}
});
