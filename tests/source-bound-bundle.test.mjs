import {test} from 'node:test';
import {createHash} from 'node:crypto';
import assert from 'node:assert/strict';
import {mkdtempSync,readFileSync,writeFileSync,rmSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {CheckedSourceOccurrence as Source} from '../src/checked-source-occurrence.node.mjs';
import {publishSourceBoundStrings as publish,matchesSourceBoundStrings as matches,publishDescribedStrings,matchesDescribedStrings} from '../src/checked-string-bundle.node.mjs';
test('v3 source provenance including empty inventory',()=>{
  const data=Buffer.from('é\n'),src=new Source('demo','unit.atto',data),id=src.snapshotIdentity();
  assert.equal(id,'b8746fd7a8040b978791e1ae98d743c3cc0d8f69ff96136d45f49aa2167cdaf3');
  const changed=new Source('demo','unit.atto',Buffer.from([32])).snapshotIdentity();
  assert.notEqual(id,changed);assert.notEqual(id,new Source('other','unit.atto',data).snapshotIdentity());
  assert.notEqual(id,new Source('demo','other.atto',data).snapshotIdentity());data[2]=32;assert.equal(id,src.snapshotIdentity());
  const root=mkdtempSync(join(tmpdir(),'atto-v3-'));
  const entry=['1'.repeat(64),'2'.repeat(64),'3'.repeat(64),'4'.repeat(64),Buffer.from([1]),Buffer.from([2])];
  try{
    const expected=process.env.ATTO_JAVA_V3?readFileSync(process.env.ATTO_JAVA_V3,'utf8').split('\n'):null;
    const hashes=['d595be5dd47dfa0b777501f5d3dc6709689e2755f7ba2e21810a0e90da7d4305', 'a34995727f34755aa1298e20a903efdf41e5174f727a8229a01a920de3540f37'];
    for(const census of [[],[entry]]){
      const a=join(root,'v3'+census.length),b=join(root,'v2'+census.length);
      publish(a,census,id);publishDescribedStrings(b,census);
      const manifest=readFileSync(join(a,'manifest.json'),'utf8');
      assert.equal(createHash('sha256').update(manifest).digest('hex'),hashes[census.length]);
      if(expected)assert.equal(manifest,expected[census.length]+'\n');
      assert.equal(matches(a,census,id),true);assert.equal(matches(a,census,changed),false);
      assert.equal(matchesDescribedStrings(a,census),false);assert.equal(matches(b,census,id),false);
      writeFileSync(join(a,'manifest.json'),'{}');assert.equal(matches(a,census,id),false);
    }
    assert.throws(()=>publish(join(root,'bad'),[],'bad'),TypeError);
  }finally{rmSync(root,{recursive:true,force:true});}
});
