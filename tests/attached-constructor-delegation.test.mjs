import test from 'node:test';
import assert from 'node:assert/strict';
import {compileAttachedStruct,validateDelegationRanks} from '../src/attached-struct-v1.mjs';
const options={constructorDelegation:true};
const source=(ctors,body)=>'define struct Cell { int x; } with { '+ctors+' mtd read():int { return self.x; } } pub fnc main():int { '+body+' }';
const cases=[
 ['forward','constructor(){constructor(42);} constructor(int n){self.x=n;}','let p=Cell();return p.read();',42n],
 ['chain','constructor(){constructor(true);} constructor(bool b){constructor(40,2);} constructor(int a,int b){constructor(a+b);} constructor(int n){self.x=n;}','let p=make Cell();return p.read();',42n],
 ['backward','constructor(int n){self.x=n;} constructor(){constructor(42);}','let p=Cell();return p.read();',42n],
 ['parameter','constructor(bool flag,int n){constructor(n+2);} constructor(int n){self.x=n;}','let p=Cell(true,40);return p.read();',42n],
 ['replacement','constructor(){constructor(42);} constructor(int n){self.x=n;}','let p=Cell(1);set p <- make Cell();return p.read();',42n],
 ['self-cycle','constructor(){constructor();}','let p=Cell();return p.read();','delegation cycle'],
 ['indirect-cycle','constructor(){constructor(1);} constructor(int n){constructor();}','let p=Cell();return p.read();','delegation cycle'],
 ['unresolved','constructor(){constructor(true);} constructor(int n){self.x=n;}','let p=Cell();return p.read();','unresolved constructor delegation'],
 ['self-read','constructor(){constructor(self.x);} constructor(int n){self.x=n;}','let p=Cell();return p.read();','self unavailable'],
 ['double-init','constructor(){constructor(1);self.x=42;} constructor(int n){self.x=n;}','let p=Cell();return p.read();','only executable'],
 ['late-delegate','constructor(bool b,int n){self.x=n;constructor(42);} constructor(int n){self.x=n;}','let p=Cell(true,40);return p.read();','delegation must be first'],
 ['brace-profile','constructor(int n){self.x=n;}','let p: Cell=make {x:42};return p.read();','contextual braces unavailable'],
 ['overflow','constructor(){constructor(9223372036854775807+1);} constructor(int n){self.x=n;}','let p=Cell();return p.read();','E_OVERFLOW'],
];
const load=async esm=>import('data:text/javascript;base64,'+Buffer.from(esm).toString('base64'));
for(const [name,ctors,body,expected] of cases)test('bounded delegation '+name,async()=>{
 const src=source(ctors,body);
 if(typeof expected==='string'&&expected!=='E_OVERFLOW'){
  assert.throws(()=>compileAttachedStruct(src,options),e=>String(e).includes('E_ATTACHED_STRUCT:')&&String(e).includes(expected));return;
 }
 const esm=compileAttachedStruct(src,options);assert.equal(esm,compileAttachedStruct(src,options));
 const guest=await load(esm);
 for(let i=0;i<2;i++){
  if(expected==='E_OVERFLOW')assert.throws(()=>guest.main(),/E_OVERFLOW/);
  else assert.equal(guest.main(),expected);
 }
});
test('delegation remains disabled in legacy profile',()=>assert.throws(()=>compileAttachedStruct(source(cases[0][1],cases[0][2])),/profile disabled/));
// Exhaust every functional sibling graph through four constructors. Independent
// bounded walk oracle, not a second recursive DFS. All unused cycles reject.
test('complete bounded delegation graphs in both declaration orders',async()=>{
 let accepted=0,rejected=0;
 for(let n=1;n<=4;n++)for(let mask=0;mask<(n+1)**n;mask++){
  let x=mask;const edges=Array.from({length:n},()=>{const e=x%(n+1)-1;x=Math.floor(x/(n+1));return e});
  let cyclic=false;
  for(let i=0;i<n;i++){let j=i,k=0;while(j!==-1&&k<n){j=edges[j];k++;}if(j!==-1)cyclic=true;}
  const args=i=>Array(i+1).fill('42').join(',');
  const ctors=edges.map((edge,i)=>'constructor('+Array.from({length:i+1},(_,k)=>'int p'+k).join(',')+'){'+(edge===-1?'self.x=p0;':'constructor('+args(edge)+');')+'}');
  for(const reversed of [false,true]){
   const src=source((reversed?[...ctors].reverse():ctors).join(' '),'let p=Cell(42);return p.read();');
   if(cyclic){assert.throws(()=>compileAttachedStruct(src,options),/constructor delegation cycle/);rejected++;}
   else {const esm=compileAttachedStruct(src,options);assert.equal(esm,compileAttachedStruct(src,options));const guest=await load(esm);assert.equal(guest.main(),42n);accepted++;}
  }
 }
 assert.equal(accepted,290);assert.equal(rejected,1110);
});

test('rank certificate independently checks every bounded sibling graph',()=>{
 let accepted=0,rejected=0,mutations=0;
 for(let n=1;n<=4;n++)for(let mask=0;mask<(n+1)**n;mask++){
  let x=mask;const edges=Array.from({length:n},()=>{const e=x%(n+1)-1;x=Math.floor(x/(n+1));return e});
  const ranks=edges.map((_,i)=>{let k=0,j=i;while(j!==-1&&k<=n){j=edges[j];k++}return j===-1?k-1:-1});
  if(ranks.includes(-1)){
   assert.throws(()=>validateDelegationRanks(edges,ranks),/E_ATTACHED_STRUCT: invalid delegation/);rejected++;continue;
  }
  validateDelegationRanks(edges,ranks);accepted++;
  for(let i=0;i<n;i++){
   const bad=[...ranks];bad[i]=n===1?1:(bad[i]+1)%n;
   assert.throws(()=>validateDelegationRanks(edges,bad),/E_ATTACHED_STRUCT: invalid delegation/);mutations++;
  }
 }
 assert.equal(accepted,145);assert.equal(rejected,555);assert.equal(mutations,555);
});
test('rank certificate bounds and malformed metadata fail closed',()=>{
 for(let n=1;n<=64;n++){
  const edges=Array.from({length:n},(_,i)=>i-1),ranks=Array.from({length:n},(_,i)=>i);
  validateDelegationRanks(edges,ranks);
 }
 for(const [edges,ranks] of [
  [[],[]],[[ -1 ],[]],[Array(65).fill(-1),Array(65).fill(0)],
  [Array(1),[0]],[[-1],Array(1)],[[1],[0]],[[0],[0]],
  [[-1],[NaN]],[[-1],[Infinity]],[[-1],['0']],[[0.5],[0]],
  [[-1,0],[0,0]],[[-1,0],[0,2]],[[1,0],[1,0]]
 ])assert.throws(()=>validateDelegationRanks(edges,ranks),/E_ATTACHED_STRUCT: invalid delegation/);
});

test('all bounded rank vectors agree with independent terminal elimination',()=>{
 let checked=0,accepted=0;
 for(let n=1;n<=4;n++)for(let g=0;g<(n+1)**n;g++){
  let x=g;const edges=Array.from({length:n},()=>{const e=x%(n+1)-1;x=Math.floor(x/(n+1));return e});
  const expected=Array(n).fill(-1);
  for(let pass=0;pass<n;pass++)for(let i=0;i<n;i++){
   const e=edges[i];if(e===-1)expected[i]=0;else if(expected[e]>=0)expected[i]=expected[e]+1;
  }
  for(let k=0;k<n**n;k++){
   let y=k;const ranks=Array.from({length:n},()=>{const r=y%n;y=Math.floor(y/n);return r});
   const ok=expected.every((r,i)=>r===ranks[i]);
   if(ok){validateDelegationRanks(edges,ranks);accepted++;}
   else assert.throws(()=>validateDelegationRanks(edges,ranks),/invalid delegation/);
   checked++;
  }
 }
 assert.equal(checked,161766);assert.equal(accepted,145);
});

test('maximum family with a reader method executes both declaration orders and unused invalid constructors reject',async()=>{
 const signature=i=>Array.from({length:6},(_,j)=>(i&(1<<j)?'bool':'int')+' p'+j).join(',');
 const args=i=>Array.from({length:6},(_,j)=>i&(1<<j)?'true':'42').join(',');
 const family=Array.from({length:63},(_,i)=>'constructor('+signature(i)+'){'+(i===0?'self.x=p0;':'constructor('+args(i-1)+');')+'}');
 for(const reverse of [false,true]){
   const src=source((reverse?[...family].reverse():family).join(' '),'let p=Cell('+args(62)+');return p.read();');
   const esm=compileAttachedStruct(src,options);
   assert.equal(esm,compileAttachedStruct(src,options));
   const guest=await load(esm);
   for(let i=0;i<2;i++)assert.equal(guest.main(),42n);
 }
 assert.throws(()=>compileAttachedStruct(source(family.join(' ')+' constructor(){constructor('+args(63)+');}','let p=Cell('+args(0)+');return p.read();'),options),/E_ATTACHED_STRUCT/);
 for(const invalid of ['constructor(bool b){}','constructor(bool b){constructor(b);}','constructor(bool b){constructor(b,b);}']){
   const src=source('constructor(int n){self.x=n;} '+invalid,'let p=Cell(42);return p.read();');
   assert.throws(()=>compileAttachedStruct(src,options),/E_ATTACHED_STRUCT/);
 }
});

test('maximum delegation family validates interior entry and rejects the complete cycle',async()=>{
 const signature=i=>Array.from({length:6},(_,j)=>(i&(1<<j)?'bool':'int')+' p'+j).join(',');
 const args=i=>Array.from({length:6},(_,j)=>i&(1<<j)?'true':'42').join(',');
 const members=Array.from({length:63},(_,i)=>'constructor('+signature(i)+'){'+(i===0?'self.x=p0;':'constructor('+args(i-1)+');')+'}');
 const reverse=[...members].reverse().join(' ');
 const guest=await load(compileAttachedStruct(source(reverse,'let p=make Cell('+args(31)+');return p.read();'),options));
 assert.equal(guest.main(),42n);
 const cycle=[...members];cycle[0]='constructor('+signature(0)+'){constructor('+args(62)+');}';
 for(const order of [cycle,[...cycle].reverse()]){
  assert.throws(()=>compileAttachedStruct(source(order.join(' '),'let p=Cell('+args(0)+');return p.read();'),options),/constructor delegation cycle/);
 }
 // All 63 nodes, not just the selected constructor, must be certified.
 const unused=[...members];unused[62]='constructor('+signature(62)+'){constructor('+args(62)+');}';
 assert.throws(()=>compileAttachedStruct(source(unused.join(' '),'let p=Cell('+args(0)+');return p.read();'),options),/constructor delegation cycle/);
});
