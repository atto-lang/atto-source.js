import test from 'node:test';
import assert from 'node:assert/strict';
import {scalarInterface} from '../src/scalar-package-interface.mjs';
const sig=(name,params=[])=>({name,params,resultType:'int'});
test('maximal scalar ABI shape stays within the exact descriptor traversal budget',()=>{
 const params=Array.from({length:128},(_,i)=>'p'+i);
 const entries=Array.from({length:128},(_,i)=>({name:'f'+i,resultType:'int',params:[...params]}));
 const first=scalarInterface(entries,'edge-js');
 assert.equal(first.entries.length,128);
 assert.equal(first.entries[127].params.length,128);
 assert.equal(scalarInterface([...entries].reverse(),'edge-js').sha256,first.sha256);
 assert.throws(()=>scalarInterface([...entries,sig('extra')],'edge-js'),/invalid scalar package interface/);
 assert.throws(()=>scalarInterface([sig('f',[...params,'extra'])],'edge-js'),/invalid scalar package interface/);
});
test('malformed signature arrays and nested objects reject before deep descriptor reads',()=>{
 const params=['x'];Object.defineProperty(params,'0',{enumerable:false});
 assert.throws(()=>scalarInterface([sig('f',params)],'edge-js'),/invalid scalar package interface/);
 let traps=0;
 const deep=new Proxy({},{ownKeys(){traps++;return [];}});
 assert.throws(()=>scalarInterface([sig('f',[{extra:deep}])],'edge-js'),/invalid scalar package interface/);
 assert.equal(traps,0);
});
