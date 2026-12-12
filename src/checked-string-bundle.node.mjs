// Inert checked-census publisher. Trusted POSIX parent, fresh output only.
import {createHash} from 'node:crypto';
import {mkdirSync, writeFileSync, renameSync, lstatSync, readdirSync, openSync, fstatSync, readSync, closeSync, constants} from 'node:fs';
import {join} from 'node:path';
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const digest = v => typeof v === 'string' && v.length === 64 && /^[0-9a-f]+$/.test(v);
function build(census, described = false) {
  if (!Array.isArray(census) || census.length > 4096) throw new TypeError('census');
  const files = new Map(), records = [];
  let total = 0;
  for (const entry of census) {
    if (!Array.isArray(entry) || entry.length !== (described ? 6 : 5)) throw new TypeError('entry');
    const [literal, provider, schema, options, payload, metadata] = entry;
    if (described && (!Buffer.isBuffer(metadata) || metadata.length > 1048576)) throw new TypeError('metadata');
    if (![literal, provider, schema, options].every(digest) || !Buffer.isBuffer(payload)) throw new TypeError('value');
    const file = literal + '.payload';
    if (files.has(file) || (total += payload.length + (described ? metadata.length : 0)) > 16*1024*1024) throw new TypeError('duplicate or budget');
    const data = Buffer.from(payload);
    files.set(file,data);
    const extra = {};
    if (described) {
      const bytes=Buffer.from(metadata), name=literal+'.metadata';
      files.set(name,bytes);
      Object.assign(extra,{metadata:hash(bytes),metadata_file:name,metadata_size:bytes.length});
    }
    records.push({file,literal,...extra,options,payload:hash(data),provider,schema,size:data.length});
  }
  records.sort((a,b) => a.literal < b.literal ? -1 : a.literal > b.literal ? 1 : 0);
  const manifest = JSON.stringify({entries:records,version:described?2:1})+'\n';
  return {files,manifest};
}
export function publishCheckedStrings(destination, census) {
  publish(destination,build(census));
}
export function publishDescribedStrings(destination,census) {
  publish(destination,build(census,true));
}
function buildSourceBound(census,source) {
  if(!digest(source))throw new TypeError('source digest');
  const {files,manifest}=build(census,true);
  const value=JSON.parse(manifest);
  return {files,manifest:JSON.stringify({entries:value.entries,source,version:3})+'\n'};
}
export function publishSourceBoundStrings(destination,census,source) {
  publish(destination,buildSourceBound(census,source));
}
export function matchesSourceBoundStrings(destination,census,source) {
  return matches(destination,buildSourceBound(census,source));
}
function publish(destination,{files,manifest}) {
  mkdirSync(destination,{mode:0o700});
  for (const [file,data] of files) writeFileSync(join(destination,file),data,{flag:'wx',mode:0o600});
  const temp = join(destination,'.manifest.tmp');
  writeFileSync(temp,manifest,{flag:'wx',mode:0o600});
  renameSync(temp,join(destination,'manifest.json'));
}

// Compare to an independent checked census, never trust the bundle's manifest.
// Trusted parent and quiescent output required; Node lacks directory-relative open.
export function matchesCheckedStrings(destination,census) {
  return matches(destination,build(census));
}
export function matchesDescribedStrings(destination,census) {
  return matches(destination,build(census,true));
}
function matches(destination,{files,manifest}) {
  files.set('manifest.json',Buffer.from(manifest,'ascii'));
  const names=[...files.keys()].sort();
  const sameNames=() => {
    const actual=readdirSync(destination).sort();
    return actual.length===names.length && actual.every((n,i)=>n===names[i]);
  };
  try {
    if (!lstatSync(destination).isDirectory() || !sameNames()) return false;
    for (const [name,data] of files) {
      const fd=openSync(join(destination,name),constants.O_RDONLY|constants.O_NOFOLLOW|constants.O_NONBLOCK);
      try {
        const info=fstatSync(fd);
        if (!info.isFile() || info.size!==data.length) return false;
        const actual=Buffer.alloc(data.length+1);
        let read=0;
        while(read<actual.length) {
          const count=readSync(fd,actual,read,actual.length-read,null);
          if(count===0) break;
          read+=count;
        }
        if(read!==data.length || !actual.subarray(0,read).equals(data)) return false;
      } finally { closeSync(fd); }
    }
    return sameNames();
  } catch(error) {
    if (error && typeof error.code==='string') return false;
    throw error;
  }
}
