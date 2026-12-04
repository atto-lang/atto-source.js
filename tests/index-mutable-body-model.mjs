import {projectBody} from '../src/index-scalar-body-v1.mjs';
import assert from 'node:assert/strict';
// Bounded correspondence for actual projector on constructed checked-domain
// straight-line IR. Not a parser, guest-runtime, or SSA proof.
const key=n=>'main/0#'+n+'@0', ret='main/0#return';
const lit={kind:'int',value:'1'},cap=slot=>({kind:'capture',slot});
const ops=[];for(const d of ['x','y'])for(const r of [['x'],['y'],['x','y'],[d,d]])ops.push({d,r});
let worlds=0,rows=0,negative=0;
const shape=r=>r.kind==='binding'?['binding',r.id,r.mutable]:r.kind==='ref'?['ref',r.binding,r.access]:['flow',r.dst,r.src,r.rel];
function run(seq){
  const versions={x:0,y:1};const slots=[{slot:0,init:lit},{slot:1,init:lit}];
  const metadata=new Map([[0,{name:'x',mutable:true}],[1,{name:'y',mutable:true}]]);
  const expected=[['binding',key('x'),true],['ref',key('x'),'write'],['binding',key('y'),true],['ref',key('y'),'write']];
  const stale=[];
  for(const {d,r} of seq){
    const prev=versions[d],slot=slots.length;
    const expr=r.length===1?cap(versions[r[0]]):{kind:'binary',op:'+',left:cap(versions[r[0]]),right:cap(versions[r[1]])};
    slots.push({slot,init:expr});metadata.set(slot,{name:d,mutable:true,previousSlot:prev});
    for(const n of r)expected.push(['ref',key(n),'read']);
    for(const n of new Set(r))expected.push(['flow',key(d),key(n),r.length===1?'COPIED_FROM':'DERIVED_FROM']);
    expected.push(['ref',key(d),'write']);stale.push(prev);versions[d]=slot;
  }
  const build=(end,items=slots)=>({name:'main',params:[],body:items.reduceRight((body,{slot,init})=>({kind:'local',slot,init,body}),end)});
  expected.push(['ref',key('x'),'read'],['flow',ret,key('x'),'COPIED_FROM']);
  const result=projectBody(build(cap(versions.x)),[],metadata);
  assert.ok(result);assert.deepEqual(result.map(shape),expected);worlds++;rows+=result.length;
  for(const old of stale){assert.equal(projectBody(build(cap(old)),[],metadata),null);negative++}
  for(let i=2;i<slots.length;i++){
    const corrupt=new Map(metadata);corrupt.set(i,{...corrupt.get(i),previousSlot:i});
    assert.equal(projectBody(build(cap(versions.x)),[],corrupt),null);negative++;
    const items=slots.map(x=>({...x}));items[i].init=cap(i);
    assert.equal(projectBody(build(cap(versions.x),items),[],metadata),null);negative++;
  }
}
function walk(seq,remaining){run(seq);if(remaining)for(const o of ops)walk([...seq,o],remaining-1)}
walk([],4);
console.log(JSON.stringify({worlds,rows,negative}));
