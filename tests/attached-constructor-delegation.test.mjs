import test from 'node:test';
import assert from 'node:assert/strict';
import {compileAttachedStruct} from '../src/attached-struct-v1.mjs';
const options={constructorDelegation:true};
const source=(ctors,body)=>'define struct Cell { int x; } with { '+ctors+' mtd read():int { return self.x; } } pub fnc main():int { '+body+' }';
const cases=[
 ['forward','constructor(){constructor(42);} constructor(int n){self.x=n;}','let p=Cell();return p.read();',42n],
 ['chain','constructor(){constructor(true);} constructor(bool b){constructor(40,2);} constructor(int a,int b){constructor(a+b);} constructor(int n){self.x=n;}','let p=make Cell();return p.read();',42n],
 ['backward','constructor(int n){self.x=n;} constructor(){constructor(42);}','let p=Cell();return p.read();',42n],
 ['parameter','constructor(bool flag,int n){constructor(n+2);} constructor(int n){self.x=n;}','let p=Cell(true,40);return p.read();',42n],
 ['replacement','constructor(){constructor(42);} constructor(int n){self.x=n;}','let p=Cell(1);p=make Cell();return p.read();',42n],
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
