import {SourceTextModule} from 'node:vm';
import {createHash} from 'node:crypto';
import {TextDecoder} from 'node:util';

// Trusted compiler code only. This is exact-byte linkage, NOT a JS sandbox.
export async function loadSealedModules(snapshots, manifest, roots) {
  if(!Array.isArray(roots)||roots.length===0||roots.length>32)
    throw Error('invalid sealed root inventory');
  const rootNames=Array.from(roots);
  if(rootNames.some(name=>typeof name!=='string'||!/^src\/[a-z0-9-]+\.mjs$/.test(name))||new Set(rootNames).size!==rootNames.length)
    throw Error('invalid sealed root inventory');
  const names=Object.keys(manifest).sort();
  if(names.length===0||names.length>32||Object.keys(snapshots).sort().join('\n')!==names.join('\n'))
    throw Error('sealed graph inventory mismatch');
  const modules=new Map(), edges=new Map();
  let total=0;
  for(const name of names){
    if(!/^src\/[a-z0-9-]+\.mjs$/.test(name))throw Error('invalid sealed module path');
    const rule=manifest[name],bytes=snapshots[name];
    if(!Buffer.isBuffer(bytes)||bytes.length>524288||(total+=bytes.length)>2097152)
      throw Error('sealed graph byte budget exceeded');
    const actual=createHash('sha1').update('blob '+bytes.length+'\0').update(bytes).digest('hex');
    if(actual!==rule.sha)throw Error('approved dependency graph blob mismatch: '+name);
    const src=new TextDecoder('utf-8',{fatal:true}).decode(bytes);
    const m=new SourceTextModule(src,{identifier:name,importModuleDynamically(){throw Error('dynamic import forbidden in sealed compiler graph')}});
    const expected=rule.imports.slice().sort(), observed=m.dependencySpecifiers.slice().sort();
    if(expected.length!==observed.length||expected.some((x,i)=>x!==observed[i])||new Set(expected).size!==expected.length)
      throw Error('approved dependency graph edge mismatch: '+name);
    edges.set(name,new Set(expected)); modules.set(name,m);
  }
  const visited=new Set(),active=new Set();
  function walk(name){
    if(active.has(name))throw Error('cycle in sealed compiler graph');
    if(visited.has(name))return;
    if(!modules.has(name))throw Error('missing sealed module '+name);
    active.add(name);
    for(const spec of edges.get(name)){
      if(!/^\.\/[a-z0-9-]+\.mjs$/.test(spec))throw Error('external sealed import denied');
      walk('src/'+spec.slice(2));
    }
    active.delete(name);visited.add(name);
  }
  for(const root of rootNames)walk(root);
  if(visited.size!==names.length)throw Error('unreachable sealed module');
  // All inventories, pins, edge sets, and graph budgets checked before evaluation.
  const linker=(specifier,requester)=>{
    if(!edges.get(requester.identifier)?.has(specifier))throw Error('unapproved sealed import');
    const m=modules.get('src/'+specifier.slice(2));
    if(!m)throw Error('missing sealed dependency');return m;
  };
  for(const root of rootNames){const m=modules.get(root);if(m.status==='unlinked')await m.link(linker);}
  for(const root of rootNames){const m=modules.get(root);if(m.status==='linked')await m.evaluate();}
  return Object.fromEntries(rootNames.map(root=>[root,modules.get(root).namespace]));
}
