import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {mkdtempSync, readFileSync, readdirSync, rmSync, statSync, symlinkSync, existsSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {publishCheckedStrings as publish} from '../src/checked-string-bundle.node.mjs';
const entry = (i,payload) => [String(i).repeat(64),'a'.repeat(64),'b'.repeat(64),'c'.repeat(64),payload];
const hash = file => createHash('sha256').update(readFileSync(file)).digest('hex');
test('disk parity, private directory, no overwrite', () => {
  const parent=mkdtempSync(join(tmpdir(),'atto-'));
  try {
    const data=Buffer.from('UPDATE x SET y=1');
    const entries=[entry(1,data),entry(2,Buffer.from([13,10,0])),entry(3,data)];
    let i=0;
    for (const p of [[0,1,2],[0,2,1],[1,0,2],[1,2,0],[2,0,1],[2,1,0]]) {
      const root=join(parent,String(i++));
      publish(root,p.map(n=>entries[n]));
      assert.equal(hash(join(root,'manifest.json')),'d5384ebf7e1680ad46c04cf95903b5557dd4f3fcc3b9585e13b4486b9cf7cf48');
      assert.equal(readdirSync(root).length,4);
      assert.equal(statSync(root).mode & 0o077,0);
      assert.deepEqual(readFileSync(join(root,'2'.repeat(64)+'.payload')),Buffer.from([13,10,0]));
      assert.throws(()=>publish(root,entries),{code:'EEXIST'});
    }
    const alias=join(parent,'alias'); symlinkSync(join(parent,'0'),alias);
    assert.throws(()=>publish(alias,entries),{code:'EEXIST'});
    const bad=join(parent,'bad');
    for (const input of [[entries[0],entries[0]], [['../x',...entries[0].slice(1)]], [entry(1,'x')], [entry(1,Buffer.alloc(16*1024*1024+1))], Array(4097).fill(entries[0])]) {
      assert.throws(()=>publish(bad,input),TypeError); assert.equal(existsSync(bad),false);
    }
    const empty=join(parent,'empty');publish(empty,[]);
    assert.equal(readFileSync(join(empty,'manifest.json'),'ascii'),'{"entries":[],"version":1}\n');
  } finally { rmSync(parent,{recursive:true,force:true}); }
});
