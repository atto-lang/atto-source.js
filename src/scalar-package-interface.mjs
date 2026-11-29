// Scalar-only ABI: the actual compiler IR integer model, not general Atto ABI.
import {createHash} from 'node:crypto';
import {HOST_ABI} from './host-bridge.mjs';
import {SCALAR_IR_INT_MODEL} from './scalar-ir.mjs';
import {isPackageEntrypoint} from './package-entrypoint.mjs';
import {snapshotIRData} from './ir-data-snapshot.mjs';
const PARAM=/^[A-Za-z_][A-Za-z0-9_]{0,127}$/;
const fail=()=>{throw Error('invalid scalar package interface');};
export function scalarInterface(input,target){
  if(!['browser','edge-js'].includes(target))fail();
  // Capture descriptor values before checking names, sorting or hashing.
  // At most 128 entries, each with an object, name, params array, result
  // and 128 parameter strings: 1+128*(4+128)=16897 visited values.
  // Reserve one additional unit for the snapshot array length-key check.
  const entries=snapshotIRData(input,fail,{maxNodes:16898,maxDepth:3,requireEnumerableArrayElements:true});
  if(!Array.isArray(entries)||entries.length>128)fail();
  const names=new Set();
  for(const entry of entries){
    if(!entry||typeof entry!=='object'||Array.isArray(entry)||
       Reflect.ownKeys(entry).length!==3||
       !['name','params','resultType'].every(k=>Object.hasOwn(entry,k))||
       !isPackageEntrypoint(entry.name)||names.has(entry.name)||
       entry.resultType!=='int'||!Array.isArray(entry.params)||entry.params.length>128||
       entry.params.some(p=>typeof p!=='string'||!PARAM.test(p))||
       new Set(entry.params).size!==entry.params.length)fail();
    names.add(entry.name);
  }
  const sorted=Object.freeze(entries.map(e=>Object.freeze({name:e.name,params:Object.freeze(e.params),resultType:'int'}))
    .sort((a,b)=>a.name<b.name?-1:a.name>b.name?1:0));
  const canonical=JSON.stringify({schema:'atto-js-scalar-interface-v2',target,hostABI:HOST_ABI,
    integerModel:SCALAR_IR_INT_MODEL,entries:sorted});
  return Object.freeze({entries:sorted,sha256:createHash('sha256').update(canonical).digest('hex')});
}
