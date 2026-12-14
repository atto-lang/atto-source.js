import {test} from 'node:test';
import assert from 'node:assert/strict';
import {canonicalDependencyPlan} from '../src/scalar-dependency-plan.mjs';
import {resolveScalarClosure} from '../src/scalar-transitive-plan.mjs';
import {scalarInterface} from '../src/scalar-package-interface.mjs';
const api=[{name:'value',params:[],resultType:'int'}];
const abi=scalarInterface(api,'edge-js').sha256;
const edge=(packageId,alias='value')=>({packageId,interfaceSha256:abi,imports:[{alias,exportName:'value',params:[]}]});
const node=(packageId,dependencies=[],moduleSha256='b'.repeat(64))=>({packageId,dependencies,moduleSha256,manifestSha256:'a'.repeat(64),publicInterface:api});
const diamond=[node('app',[edge('left','left'),edge('right','right')]),node('left',[edge('shared')]),node('right',[edge('shared')]),node('shared')];
test('diamond closure orders dependencies once and is independent of input order',()=>{
 const p=resolveScalarClosure('app',diamond);assert.deepEqual(p.order,['shared','left','right','app']);
 assert.deepEqual(p,resolveScalarClosure('app',[...diamond].reverse()));
 assert.deepEqual(p,resolveScalarClosure('app',[{...diamond[0],dependencies:[...diamond[0].dependencies].reverse()},...diamond.slice(1)]));
});
test('body update changes lock but preserves ordering',()=>{
 const p=resolveScalarClosure('app',diamond),q=resolveScalarClosure('app',[...diamond.slice(0,3),node('shared',[],'c'.repeat(64))]);
 assert.deepEqual(p.order,q.order);assert.notEqual(p.lockSha256,q.lockSha256);
});
test('self and indirect cycles denied',()=>{
 assert.throws(()=>resolveScalarClosure('a',[node('a',[edge('a')])]),/cycle/);
 assert.throws(()=>resolveScalarClosure('a',[node('a',[edge('b')]),node('b',[edge('a')])]),/cycle/);
});
test('missing, duplicate and unreachable nodes denied',()=>{
 assert.throws(()=>resolveScalarClosure('app',diamond.slice(0,3)),/missing dependency/);
 assert.throws(()=>resolveScalarClosure('app',[...diamond,diamond[3]]),/duplicate/);
 assert.throws(()=>resolveScalarClosure('app',[...diamond,node('unused')]),/unreachable/);
 assert.throws(()=>resolveScalarClosure('absent',diamond),/missing root/);
});
test('incompatible transitive interface and forged signature denied',()=>{
 assert.throws(()=>resolveScalarClosure('app',[...diamond.slice(0,3),{...diamond[3],publicInterface:[{...api[0],params:['x']}]}]),/ABI mismatch/);
 const wrong={...edge('shared'),imports:[{alias:'value',exportName:'value',params:['x']}]};
 assert.throws(()=>resolveScalarClosure('app',[diamond[0],node('left',[wrong]),...diamond.slice(2)]),/signature mismatch/);
});
test('versioned identities remain distinct, no implicit fallback',()=>{
 const a=node('root',[edge('pkg@1','one'),edge('pkg@2','two')]);
 assert.deepEqual(resolveScalarClosure('root',[a,node('pkg@1'),node('pkg@2')]).order,['pkg@1','pkg@2','root']);
 assert.throws(()=>resolveScalarClosure('root',[a,node('pkg@1'),node('pkg@3')]),/missing dependency/);
});
test('inventory and edge budgets fail closed',()=>{
 assert.throws(()=>resolveScalarClosure('app',Array.from({length:65},(_,i)=>node('p'+i))),/inventory/);
 const inventory=Array.from({length:33},(_,i)=>node('p'+i));
 for(let i=0;i<17;i++)inventory[i].dependencies=Array.from({length:32},(_,j)=>edge('p'+(j+1),'x'+j));
 assert.throws(()=>resolveScalarClosure('p0',inventory),/edge budget/);
});

test('descriptor snapshots prevent post-validation identity substitution',()=>{
 let reads=0;
 const proxy=new Proxy(diamond[0],{get(t,k,r){
   reads++;return k==='packageId'?'forged':Reflect.get(t,k,r);
 }});
 assert.deepEqual(resolveScalarClosure('app',[proxy,...diamond.slice(1)]),resolveScalarClosure('app',diamond));
 assert.equal(reads,0);
});
test('dependency plans commit to ordered formal parameters and freeze all admitted data',()=>{
 const input=[edge('pkg')],p=canonicalDependencyPlan(input);
 assert.ok(Object.isFrozen(p)&&Object.isFrozen(p.dependencies)&&Object.isFrozen(p.dependencies[0].imports));
 assert.ok(Object.isFrozen(p.dependencies[0].imports[0])&&Object.isFrozen(p.dependencies[0].imports[0].params));
 input[0].imports[0].alias='changed';
 assert.equal(p.dependencies[0].imports[0].alias,'value');
 assert.notEqual(canonicalDependencyPlan(input).sha256,p.sha256);
 assert.ok(Object.isFrozen(resolveScalarClosure('app',diamond).order));
});
test('malformed inventory and dependency descriptors reject without getter execution',()=>{
 let reads=0;
 const bad=node('app');Object.defineProperty(bad,'moduleSha256',{get(){reads++;return 'b'.repeat(64);}});
 assert.throws(()=>resolveScalarClosure('app',[bad]),/E_SCALAR_CLOSURE/);
 const d=edge('pkg');Object.defineProperty(d,'packageId',{get(){reads++;return 'pkg';}});
 assert.throws(()=>canonicalDependencyPlan([d]),/E_SCALAR_DEPENDENCY/);
 for(const x of [Array(1),Object.assign([edge('pkg')],{extra:1}),[edge('a','same'),edge('b','same')],[edge('../pkg')]])
   assert.throws(()=>canonicalDependencyPlan(x),/E_SCALAR_DEPENDENCY/);
 assert.equal(reads,0);
});
test('exhaustive small directed graph oracle verifies reachability and topological order',()=>{
 const names=['a','b','c','d'];
 const edges=names.flatMap(from=>names.filter(to=>to!==from).map(to=>[from,to]));
 let accepted=0,rejected=0;
 for(let mask=0;mask<2**edges.length;mask++){
   const ds=Object.fromEntries(names.map(n=>[n,[]]));
   edges.forEach(([from,to],i)=>{if(mask&(1<<i))ds[from].push(to);});
   const reached=new Set(['a']);
   for(let step=0;step<4;step++)for(const n of [...reached])for(const to of ds[n])reached.add(to);
   const left=new Set(names),order=[];
   while(left.size){
     const ready=[...left].filter(n=>ds[n].every(d=>!left.has(d)));
     if(!ready.length)break;
     for(const n of ready){left.delete(n);order.push(n);}
   }
   const valid=reached.size===4&&order.length===4;
   const inventory=names.map(n=>node(n,ds[n].map(to=>edge(to,to))));
   if(valid){
     const result=resolveScalarClosure('a',inventory);
     assert.equal(result.order.length,4);
     for(const n of names)for(const to of ds[n])assert.ok(result.order.indexOf(to)<result.order.indexOf(n));
     assert.deepEqual(result,resolveScalarClosure('a',[...inventory].reverse()));
     accepted++;
   }else{
     assert.throws(()=>resolveScalarClosure('a',inventory),/E_SCALAR_CLOSURE/);
     rejected++;
   }
 }
 assert.equal(accepted+rejected,4096);
 assert.equal(accepted,79);
 assert.equal(rejected,4017);
});

test('ordered formal names are bound to the direct dependency digest',()=>{
 const sig=[{name:'value',params:['x','y'],resultType:'int'}];
 const pin=scalarInterface(sig,'edge-js').sha256;
 const input=[{packageId:'pkg',interfaceSha256:pin,imports:[{alias:'call',exportName:'value',params:['x','y']}]}];
 const first=canonicalDependencyPlan(input);
 const second=canonicalDependencyPlan([{...input[0],imports:[{...input[0].imports[0],params:['y','x']}]}]);
 assert.notEqual(first.sha256,second.sha256);
});
