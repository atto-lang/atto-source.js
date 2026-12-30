import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {mkdtempSync,readFileSync,readdirSync,writeFileSync,unlinkSync,rmSync,symlinkSync,existsSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {publishDescribedStrings as publish,matchesDescribedStrings as matches,matchesCheckedStrings} from '../src/checked-string-bundle.node.mjs';
const entry=(n,p,m)=>[String(n).repeat(64),'a'.repeat(64),'b'.repeat(64),'c'.repeat(64),Buffer.from(p),Buffer.from(m)];
test('described bundle parity and independent inventory',()=>{
  const parent=mkdtempSync(join(tmpdir(),'atto-v2-'));
  try {
    const census=[entry(1,[13,10,0],[1,2,3]),entry(2,[4],[5])],root=join(parent,'bundle');
    publish(root,census);
    const original=new Map(readdirSync(root).map(n=>[n,readFileSync(join(root,n))]));
    assert.equal(original.size,5);
    assert.equal(createHash('sha256').update(original.get('manifest.json')).digest('hex'),'6ba67f5daa251de2ac4776ea802ed0c1ffc045e949710f0dff8dd1803c987cd7');
    const other=join(parent,'other');publish(other,census.toReversed());
    assert.deepEqual(readFileSync(join(other,'manifest.json')),original.get('manifest.json'));
    assert.equal(matchesCheckedStrings(root,census.map(e=>e.slice(0,5))),false);
    let count=0;
    for(let mask=0;mask<243;mask++) {
      for(const n of readdirSync(root))unlinkSync(join(root,n));
      let code=mask,exact=true;
      for(const [name,bytes] of original) {
        const state=code%3;code=Math.floor(code/3);exact&&=state===1;
        if(state===1)writeFileSync(join(root,name),bytes);
        if(state===2)writeFileSync(join(root,name),Buffer.concat([bytes,Buffer.from([0])]));
      }
      for(const extra of [false,true]) {
        if(extra)writeFileSync(join(root,'extra'),'');
        assert.equal(matches(root,census),exact&&!extra);count++;
        if(extra)unlinkSync(join(root,'extra'));
      }
    }
    assert.equal(count,486);
    for(const n of readdirSync(root))unlinkSync(join(root,n));
    for(const [name,bytes] of original)writeFileSync(join(root,name),bytes);
    const side=join(root,'1'.repeat(64)+'.metadata');unlinkSync(side);symlinkSync('/dev/null',side);
    assert.equal(matches(root,census),false);
    const bad=join(parent,'bad');
    for(const input of [[census[0],census[0]],[entry(3,[1],Buffer.alloc(1048577))],[entry(3,Buffer.alloc(16*1024*1024),[1])],[census[0].slice(0,5)]]) {
      assert.throws(()=>publish(bad,input),TypeError);assert.equal(existsSync(bad),false);
    }
    console.log('486 v2 inventory combinations, Java digest, symlink, downgrade and 4 invalid controls');
  }finally{rmSync(parent,{recursive:true,force:true});}
});
