import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {loadSealedModules} from '../scripts/sealed-module-graph.mjs';
const make=(sources,edges)=>{
 const snapshots=Object.fromEntries(Object.entries(sources).map(([k,v])=>[k,Buffer.from(v)]));
 const manifest=Object.fromEntries(Object.entries(snapshots).map(([k,b])=>[k,{sha:createHash('sha1').update('blob '+b.length+'\0').update(b).digest('hex'),imports:edges[k]??[]}]));
 return {snapshots,manifest};
};
const a='src/a.mjs',b='src/b.mjs',c='src/c.mjs';
const f=()=>make({[a]:"import {token} from './c.mjs'; export {token};",[b]:"import {token} from './c.mjs'; export {token};",[c]:'export const token=Object.freeze({});'},{[a]:['./c.mjs'],[b]:['./c.mjs']});
test('diamond shares exact module identity',async()=>{let {snapshots,manifest}=f();let n=await loadSealedModules(snapshots,manifest,[a,b]);assert.equal(n[a].token,n[b].token)});
test('mutated byte rejected before evaluation',async()=>{let {snapshots,manifest}=f();snapshots[c]=Buffer.from('throw Error("EVALUATED")');await assert.rejects(loadSealedModules(snapshots,manifest,[a,b]),/blob mismatch/)});
test('missing edge refused',async()=>{let {snapshots,manifest}=f();manifest[a].imports=[];await assert.rejects(loadSealedModules(snapshots,manifest,[a,b]),/edge mismatch/)});
test('external import refused',async()=>{let {snapshots,manifest}=make({[a]:"import 'node:fs';"},{[a]:['node:fs']});await assert.rejects(loadSealedModules(snapshots,manifest,[a]),/external sealed import/)});
test('missing dependency refused',async()=>{let {snapshots,manifest}=make({[a]:"import './b.mjs';"},{[a]:['./b.mjs']});await assert.rejects(loadSealedModules(snapshots,manifest,[a]),/missing sealed module/)});
test('unreachable module refused',async()=>{let {snapshots,manifest}=f();await assert.rejects(loadSealedModules(snapshots,manifest,[a]),/unreachable/)});
test('cycle refused',async()=>{let {snapshots,manifest}=make({[a]:"import './b.mjs';",[b]:"import './a.mjs';"},{[a]:['./b.mjs'],[b]:['./a.mjs']});await assert.rejects(loadSealedModules(snapshots,manifest,[a]),/cycle/)});
test('dynamic import refused',async()=>{let {snapshots,manifest}=make({[a]:"await import('node:fs');"},{});await assert.rejects(loadSealedModules(snapshots,manifest,[a]),/dynamic import forbidden/)});
test('individual byte limit',async()=>{let {snapshots,manifest}=make({[a]:'//'+ 'x'.repeat(524288)},{});await assert.rejects(loadSealedModules(snapshots,manifest,[a]),/byte budget/)});
test('aggregate byte limit',async()=>{let s={},e={};for(let i=0;i<5;i++)s[`src/m${i}.mjs`]='//'+ 'x'.repeat(450000);let {snapshots,manifest}=make(s,e);await assert.rejects(loadSealedModules(snapshots,manifest,Object.keys(s)),/byte budget/)});
test('unexpected snapshot rejected',async()=>{let {snapshots,manifest}=f();snapshots['src/extra.mjs']=Buffer.from('');await assert.rejects(loadSealedModules(snapshots,manifest,[a,b]),/inventory mismatch/)});
test('root inventory is captured before asynchronous linking',async()=>{
 const {snapshots,manifest}=f();const roots=[a,b];
 const pending=loadSealedModules(snapshots,manifest,roots);
 roots.splice(0,2,c);
 const n=await pending;
 assert.deepEqual(Object.keys(n),[a,b]);assert.equal(n[a].token,n[b].token);
});
test('duplicate and empty root inventories rejected',async()=>{
 const {snapshots,manifest}=f();
 for(const roots of [[a,b,a],[],new Set([a,b]),[a,b,null]])
   await assert.rejects(loadSealedModules(snapshots,manifest,roots),/invalid sealed root inventory/);
});
