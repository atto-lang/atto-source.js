import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,readFileSync,readdirSync,writeFileSync,unlinkSync,rmSync,symlinkSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {publishCheckedStrings as publish,matchesCheckedStrings as matches} from '../src/checked-string-bundle.node.mjs';
const entry=(n)=>[String(n).repeat(64),'a'.repeat(64),'b'.repeat(64),'c'.repeat(64),Buffer.from('query')];
test('exact independent inventory',()=>{
  const parent=mkdtempSync(join(tmpdir(),'atto-gate-'));
  try {
    const census=[entry(1),entry(2)],root=join(parent,'bundle');
    publish(root,census);
    const original=new Map(readdirSync(root).map(n=>[n,readFileSync(join(root,n))]));
    let checks=0;
    for(let a=0;a<5;a++)for(let b=0;b<5;b++)for(let m=0;m<5;m++) {
      for(const n of readdirSync(root))unlinkSync(join(root,n));
      const states=[a,b,m];let i=0;
      for(const [name,bytes] of original) {
        const state=states[i++],p=join(root,name);
        if(state===1)writeFileSync(p,bytes);
        if(state===2){const wrong=Buffer.from(bytes);wrong[0]^=1;writeFileSync(p,wrong);}
        if(state===3)writeFileSync(p,Buffer.concat([bytes,Buffer.from('!')]));
        if(state===4)symlinkSync('/dev/null',p);
      }
      for(const extra of [false,true]) {
        if(extra)writeFileSync(join(root,'extra'),'');
        assert.equal(matches(root,census),states.every(x=>x===1)&&!extra);
        checks++;
        if(extra)unlinkSync(join(root,'extra'));
      }
    }
    assert.equal(checks,250);
    for(const n of readdirSync(root))unlinkSync(join(root,n));
    for(const [name,bytes] of original)writeFileSync(join(root,name),bytes);
    assert.equal(matches(root,census),true);
    assert.equal(matches(root,census.slice(0,1)),false);
    const alias=join(parent,'alias');symlinkSync(root,alias);
    assert.equal(matches(alias,census),false);
    assert.equal(matches(join(parent,'absent'),census),false);
    console.log('250 inventory combinations, stale census, symlink root and missing root controls');
  } finally {rmSync(parent,{recursive:true,force:true});}
});
