import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,writeFileSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {lowerGuardedLayout} from '../src/rir2-branch.mjs';

const owned={mutable:true,ownership:'owned'};
const scalar=(value,mutable=true)=>({...owned,kind:'scalar',type:'mod8',value,mutable});
function layout() {
  return {...owned,kind:'record',fields:[
    {name:'tag',node:scalar(0n,false)},
    {name:'pair',node:{...owned,kind:'array',length:2,items:[scalar(0n),scalar(1n)]}}
  ]};
}
const add={op:'a',dst:'pair[0]',src:'pair[1]'};
const left=[{repeat:3,body:[add]}],right=[{...add,op:'w'}];
test('branch selection survives either direction for every byte pair',async t=>{
  const r=lowerGuardedLayout(layout(),'tag',left,right);
  const dir=mkdtempSync(join(tmpdir(),'branch-'));
  t.after(()=>rmSync(dir,{force:true,recursive:true}));
  const path=join(dir,'step.mjs');
  writeFileSync(path,r.module);
  const {forward,inverse}=await import(pathToFileURL(path));
  const v=r.initial;
  for(const tag of [0n,255n]) for(let a=0n;a<256n;a++) for(let b=0n;b<256n;b++) {
    v.set([tag,a,b]);
    forward(v);
    assert.equal(v[0],tag);
    assert.equal(v[1],tag?b:(a+3n*b)%256n);
    assert.equal(v[2],tag?a:b);
    inverse(v);
    assert.ok(v[0]===tag && v[1]===a && v[2]===b);
    inverse(v);
    forward(v);
    assert.ok(v[0]===tag && v[1]===a && v[2]===b);
  }
});
test('reject mutable predicates, aliases and invalid inactive arms',()=>{
  for(const path of ['missing','pair','pair[1]'])
    assert.throws(()=>lowerGuardedLayout(layout(),path,left,right));
  for(const row of [{...add,dst:'tag'},{...add,op:'w',src:'tag'},
      {...add,src:add.dst},{repeat:257,body:[add]},{op:'send'}])
    assert.throws(()=>lowerGuardedLayout(layout(),'tag',left,[row]));
});
