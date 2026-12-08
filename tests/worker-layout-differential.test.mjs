// Host storage differential, not generated Atto guest evidence.
import test from 'node:test';
import assert from 'node:assert/strict';
import {WorkerLayoutF64} from '../src/worker-layout-f64.mjs';
import {WorkerMixedLayout} from '../src/worker-mixed-layout.mjs';

const lanes = Array.from({length:11}, (_, i) => 2 ** i);
const schema = n => Array.from({length:n}, (_, i) => ({name:`f${i}`,type:'f64'}));
function create(rows,n,layout,width,groups,maxBytes) {
  const fields = schema(n);
  const f = {rows,fields:n,layout,maxBytes};
  const m = {rows,fields,layout,maxBytes};
  if (layout === 'aosoa') {f.lanes=width; m.tileWidth=width;}
  if (layout === 'soaos') {
    f.groupWidths=groups;
    let cursor=0;
    m.groups=groups.map(g=>fields.slice(cursor,cursor+=g).map(x=>x.name));
  }
  return [f,m];
}
// Independent enumeration in physical storage order; no offset formula reused.
function oracle(rows,n,layout,width,groups) {
  const offsets = Array.from({length:rows},()=>Array(n));
  let cursor=0;
  const emit=(r,f)=>{if(r<rows) offsets[r][f]=cursor; cursor+=8;};
  if(layout==='aos') for(let r=0;r<rows;r++) for(let f=0;f<n;f++) emit(r,f);
  else if(layout==='soa') for(let f=0;f<n;f++) for(let r=0;r<rows;r++) emit(r,f);
  else if(layout==='aosoa') {
    for(let start=0;start<rows;start+=width)
      for(let f=0;f<n;f++) for(let lane=0;lane<width;lane++) emit(start+lane,f);
  } else {
    let start=0;
    for(const g of groups){
      for(let r=0;r<rows;r++) for(let f=start;f<start+g;f++) emit(r,f);
      start+=g;
    }
  }
  return {offsets,bytes:cursor};
}
function partitions(n) {
  if(n===0)return [[]];
  return Array.from({length:n},(_,i)=>i+1).flatMap(g=>partitions(n-g).map(rest=>[g,...rest]));
}
test('canonical lane admission agrees with explicit power-of-two registry',()=>{
  let accepted=0, rejected=0;
  for(let w=0;w<=1025;w++) {
    const [f,m]=create(1,1,'aosoa',w,undefined,8192);
    if(lanes.includes(w)) {
      const a=new WorkerLayoutF64(f), b=new WorkerMixedLayout(m);
      assert.equal(a.byteLength,w*8);assert.equal(b.byteLength,w*8);
      a.retire();b.retire();accepted++;
    } else {
      assert.throws(()=>new WorkerLayoutF64(f),RangeError);
      assert.throws(()=>new WorkerMixedLayout(m),RangeError);rejected++;
    }
  }
  assert.equal(accepted,11);assert.equal(rejected,1015);
});
test('actual f64 and mixed stores agree with enumerated physical oracle',()=>{
  let layouts=0,cells=0;
  function run(rows,n,layout,width,groups) {
    const expected=oracle(rows,n,layout,width,groups);
    const [f,m]=create(rows,n,layout,width,groups,expected.bytes);
    const a=new WorkerLayoutF64(f), b=new WorkerMixedLayout(m);
    try {
      assert.equal(a.byteLength,expected.bytes);assert.equal(b.byteLength,expected.bytes);
      const value=(r,k)=>r===0&&k===0?-0:r===0&&k===1?NaN:r*8+k+0.25;
      for(let r=0;r<rows;r++) for(let k=0;k<n;k++) {
        assert.equal(a.getPhysicalByteOffset(r,k),expected.offsets[r][k]);
        assert.equal(b.address(r,`f${k}`).absoluteByteOffset,expected.offsets[r][k]);
        a.write(r,k,value(r,k));b.write(r,`f${k}`,value(r,k));cells++;
      }
      for(let r=0;r<rows;r++) for(let k=0;k<n;k++) {
        assert.ok(Object.is(a.read(r,k),value(r,k)));
        assert.ok(Object.is(b.read(r,`f${k}`),value(r,k)));
      }
      assert.throws(()=>a.write(rows,0,7),RangeError);
      assert.throws(()=>b.write(rows,'f0',7),RangeError);
      assert.ok(Object.is(a.read(0,0),-0));assert.ok(Object.is(b.read(0,'f0'),-0));
      assert.throws(()=>new WorkerLayoutF64({...f,maxBytes:expected.bytes-1}),RangeError);
      assert.throws(()=>new WorkerMixedLayout({...m,maxBytes:expected.bytes-1}),RangeError);
      layouts++;
    } finally {a.retire();b.retire();}
    assert.throws(()=>a.read(0,0),/retired/);assert.throws(()=>b.read(0,'f0'),/retired/);
  }
  for(const n of [1,2,3,5]) {
    for(const rows of [1,2,3,7,9]) {
      for(const layout of ['aos','soa']) run(rows,n,layout);
      for(const group of partitions(n)) run(rows,n,'soaos',undefined,group);
    }
    for(const w of lanes) for(const rows of new Set([1,Math.max(1,w-1),w,w+1,2*w-1,2*w,2*w+1]))
      run(rows,n,'aosoa',w);
  }
  console.log(`LAYOUT_DIFFERENTIAL_PASS layouts=${layouts} cells=${cells}`);
  assert.equal(layouts,439);assert.equal(cells,205304);
});
