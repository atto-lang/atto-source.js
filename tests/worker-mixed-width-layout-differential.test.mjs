// Mixed-width worker layout differential. Host storage only; not guest compiler proof.
import test from 'node:test';
import assert from 'node:assert/strict';
import {WorkerMixedLayout} from '../src/worker-mixed-layout.mjs';

const INFO = Object.freeze({
  u32: Object.freeze({bytes:4, align:4}),
  ref32: Object.freeze({bytes:4, align:4}),
  bool: Object.freeze({bytes:1, align:1}),
  f64: Object.freeze({bytes:8, align:8})
});
const align = (n,a) => Math.ceil(n/a)*a;
function shape(fields) {
  let cursor=0, maxAlign=1;
  const offsets=[];
  for (const field of fields) {
    const {bytes,align:a}=INFO[field.type];
    cursor=align(cursor,a); offsets.push(cursor); cursor+=bytes;
    maxAlign=Math.max(maxAlign,a);
  }
  return {offsets, stride:align(cursor,maxAlign), align:maxAlign};
}
// Independent layout oracle: constructs segments in physical declaration order.
function expectedLayout(fields, rows, layout, tileWidth, groups) {
  const offsets=Array.from({length:rows},()=>Array(fields.length));
  let cursor=0;
  const segment=(bytes,a)=>{cursor=align(cursor,a);const base=cursor;cursor+=bytes;return base;};
  if(layout==='aos') {
    const s=shape(fields), base=segment(s.stride*rows,s.align);
    for(let r=0;r<rows;r++)for(let f=0;f<fields.length;f++)
      offsets[r][f]=base+r*s.stride+s.offsets[f];
  } else if(layout==='soa') {
    for(let f=0;f<fields.length;f++) {
      const info=INFO[fields[f].type], base=segment(info.bytes*rows,info.align);
      for(let r=0;r<rows;r++)offsets[r][f]=base+r*info.bytes;
    }
  } else if(layout==='aosoa') {
    const tileCount=Math.ceil(rows/tileWidth);
    const loc=[],maxAlign=Math.max(...fields.map(f=>INFO[f.type].align));
    let within=0;
    for(let f=0;f<fields.length;f++) {
      const info=INFO[fields[f].type];within=align(within,info.align);
      loc.push({offset:within,bytes:info.bytes});within+=info.bytes*tileWidth;
    }
    const tileStride=align(within,maxAlign),base=segment(tileStride*tileCount,maxAlign);
    for(let r=0;r<rows;r++)for(let f=0;f<fields.length;f++)
      offsets[r][f]=base+Math.floor(r/tileWidth)*tileStride+loc[f].offset+(r%tileWidth)*loc[f].bytes;
  } else {
    for(const group of groups) {
      const members=group.map(name=>fields.find(f=>f.name===name));
      const indexes=group.map(name=>fields.findIndex(f=>f.name===name));
      const s=shape(members),base=segment(s.stride*rows,s.align);
      for(let r=0;r<rows;r++)for(let i=0;i<indexes.length;i++)
        offsets[r][indexes[i]]=base+r*s.stride+s.offsets[i];
    }
  }
  return {offsets,bytes:cursor};
}
function partitions(n) {
  if(n===0)return [[]];
  const out=[];
  for(let first=1;first<=n;first++)
    for(const rest of partitions(n-first))out.push([first,...rest]);
  return out;
}
function makeGroups(fields,widths) {
  let cursor=0;
  return widths.map(width=>{
    const group=fields.slice(cursor,cursor+width).map(f=>f.name);
    cursor+=width;
    return group;
  });
}
function sample(type,row,field) {
  switch(type) {
    case 'u32': return row===0 ? 0xffffffff : (row*65537+field)>>>0;
    case 'ref32': return row===0 ? 0 : (row*31+field+1)>>>0;
    case 'bool': return ((row+field)&1)===0;
    case 'f64': return row===0 ? -0 : row===1 ? NaN : row===2 ? Infinity : row+field+0.125;
    default: throw new Error('oracle type missing');
  }
}
const schemas=[
  ['u32','f64','bool','ref32'],
  ['bool','f64','u32'],
  ['ref32','bool','u32','f64'],
  ['f64','u32']
];
test('mixed-width AoS, SoA, AoSoA and SoAoS agree with independent aligned byte oracle',()=>{
  let configurations=0,cells=0;
  for(let schemaIndex=0;schemaIndex<schemas.length;schemaIndex++) {
    const fields=schemas[schemaIndex].map((type,i)=>({name:'field_'+i,type}));
    const n=fields.length;
    const run=(rows,layout,tileWidth,groupWidths)=>{
      const groups=layout==='soaos'?makeGroups(fields,groupWidths):undefined;
      const expected=expectedLayout(fields,rows,layout,tileWidth,groups);
      const store=new WorkerMixedLayout({
        fields,rows,layout,
        ...(layout==='aosoa'?{tileWidth}:{}),
        ...(layout==='soaos'?{groups}:{}),
        maxBytes:expected.bytes
      });
      try {
        assert.equal(store.byteLength,expected.bytes);
        const occupied=new Set();
        for(let r=0;r<rows;r++)for(let f=0;f<n;f++) {
          const field=fields[f],at=store.address(r,field.name);
          assert.equal(at.absoluteByteOffset,expected.offsets[r][f],
            schemaIndex+':'+layout+':'+rows+':'+r+':'+f);
          assert.equal(at.absoluteByteOffset%INFO[field.type].align,0);
          for(let b=0;b<INFO[field.type].bytes;b++) {
            const byte=at.absoluteByteOffset+b;
            assert.equal(occupied.has(byte),false,'overlapping live fields');
            occupied.add(byte);
          }
          store.write(r,field.name,sample(field.type,r,f));cells++;
        }
        for(let r=0;r<rows;r++)for(let f=0;f<n;f++)
          assert.ok(Object.is(store.read(r,fields[f].name),sample(fields[f].type,r,f)));
        assert.throws(()=>store.address(rows,fields[0].name),RangeError);
        assert.throws(()=>store.address(0,'missing_field'),RangeError);
        assert.throws(()=>new WorkerMixedLayout({
          fields,rows,layout,
          ...(layout==='aosoa'?{tileWidth}:{}),
          ...(layout==='soaos'?{groups}:{}),
          maxBytes:expected.bytes-1
        }),RangeError,'one-byte-short allocation must be rejected');
        configurations++;
      } finally {store.retire();}
      assert.throws(()=>store.read(0,fields[0].name),/retired/);
    };
    for(const rows of [1,2,3,7,9]) {
      run(rows,'aos');run(rows,'soa');
      for(const widths of partitions(n))run(rows,'soaos',undefined,widths);
      for(const tile of [1,2,4,8,16])run(rows,'aosoa',tile);
    }
  }
  console.log('MIXED_WIDTH_LAYOUT_DIFFERENTIAL_PASS configurations='+configurations+' cells='+cells);
  assert.equal(configurations, schemas.reduce((sum,s)=>sum+5*(2+partitions(s.length).length+5),0));
});
test('hostile mixed layout shapes reject noncanonical widths and invalid partitions',()=>{
  const fields=[{name:'a',type:'u32'},{name:'b',type:'bool'}];
  for(const tileWidth of [0,3,5,7,1025,NaN,Infinity])
    assert.throws(()=>new WorkerMixedLayout({fields,rows:3,layout:'aosoa',tileWidth}));
  for(const groups of [[],[['a']], [['a','a'],['b']], [['a'],['missing']], [['a'],['b','a']]])
    assert.throws(()=>new WorkerMixedLayout({fields,rows:3,layout:'soaos',groups}));
});
