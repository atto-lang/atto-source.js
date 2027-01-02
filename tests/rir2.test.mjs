import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,writeFileSync,rmSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {pathToFileURL} from 'node:url';
import {lowerRir2,lowerOwnedRegion} from '../src/rir2.mjs';

const build=text=>lowerRir2(Buffer.from(text));
const slots=[
  {name:'a',id:1,type:'mod8',ownership:'owned',mutable:true,value:255n},
  {name:'b',id:0,type:'mod8',ownership:'owned',mutable:false,value:2n}
];
const add={op:'a',dst:'a',src:'b'};
test('typed physical permutation, isolated copies and ownership rejection',()=>{
  const region=lowerOwnedRegion(slots,[add]);
  assert.equal(region.rir,'RIR2 08 02\na0100\n');
  assert.equal(region.certificate,'INV2 08 02\ns0100\n');
  assert.deepEqual([...region.initial],[2n,255n]);
  region.initial[1]=1n;
  assert.equal(lowerOwnedRegion(slots,[add]).initial[1],255n);
  for(const change of [{id:0},{id:2},{id:0.5},{name:'b'},{type:'mod16'},
      {type:'u8'},{ownership:'shared'},{ownership:'borrowed'},{mutable:false},
      {value:256n},{value:-1n},{value:3},{value:undefined}])
    assert.throws(()=>lowerOwnedRegion([{...slots[0],...change},slots[1]],[add]),TypeError);
  for(const change of [{op:'w'},{op:'send'},{src:'a'},{src:'missing'},{dst:'b',src:'a'}])
    assert.throws(()=>lowerOwnedRegion(slots,[{...add,...change}]),TypeError);
});

test('all widths and slot counts with boundaries and both composition orders',async t=>{
  const dir=mkdtempSync(join(tmpdir(),'rir2-'));
  t.after(()=>rmSync(dir,{recursive:true,force:true}));
  for(const w of ['08','16','32','64']) for(let count=2;count<=16;count++) {
    const n=String(count).padStart(2,'0'), last=String(count-1).padStart(2,'0');
    const result=build('RIR2 '+w+' '+n+'\na00'+last+'\ns'+last+'00\nx00'+last+'\nw00'+last+'\n');
    const file=join(dir,w+n+'.mjs');
    writeFileSync(file,result.module);
    const {forward,inverse}=await import(pathToFileURL(file));
    const max=(1n<<BigInt(w))-1n;
    const init=new BigUint64Array(count).fill(42n);
    init[0]=max; init[count-1]=2n;
    const r=init.slice();
    forward(r);
    const expected=init.slice();
    expected[0]=1n; expected[count-1]=0n;
    assert.deepEqual(r,expected);
    inverse(r);
    assert.deepEqual(r,init);
    inverse(r);forward(r);
    assert.deepEqual(r,init);
  }
});

test('strict wire grammar and budgets',()=>{
  const h='RIR2 08 02\n', row='a0001\n';
  assert.ok(build(h+row.repeat(256)));
  for(const prefix of ['RIR1 08 02\n','RIR2 8 02\n','RIR2 07 02\n','RIR2 08 01\n','RIR2 08 17\n'])
    assert.throws(()=>build(prefix+row),TypeError);
  for(const body of ['',row.repeat(257),'x0000\n','w0201\n','a0002\n','a0001','z0001\n',row+'\0'])
    assert.throws(()=>build(h+body),TypeError);
});
