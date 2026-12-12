// Inert checked-census publisher. Trusted POSIX parent, fresh output only.
import {createHash} from 'node:crypto';
import {mkdirSync, writeFileSync, renameSync} from 'node:fs';
import {join} from 'node:path';
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const digest = v => typeof v === 'string' && v.length === 64 && /^[0-9a-f]+$/.test(v);
export function publishCheckedStrings(destination, census) {
  if (!Array.isArray(census) || census.length > 4096) throw new TypeError('census');
  const files = new Map(), records = [];
  let total = 0;
  for (const entry of census) {
    if (!Array.isArray(entry) || entry.length !== 5) throw new TypeError('entry');
    const [literal, provider, schema, options, payload] = entry;
    if (![literal, provider, schema, options].every(digest) || !Buffer.isBuffer(payload)) throw new TypeError('value');
    const file = literal + '.payload';
    if (files.has(file) || (total += payload.length) > 16*1024*1024) throw new TypeError('duplicate or budget');
    const data = Buffer.from(payload);
    files.set(file,data);
    records.push({file,literal,options,payload:hash(data),provider,schema,size:data.length});
  }
  records.sort((a,b) => a.literal < b.literal ? -1 : a.literal > b.literal ? 1 : 0);
  const manifest = JSON.stringify({entries:records,version:1})+'\n';
  mkdirSync(destination,{mode:0o700});
  for (const [file,data] of files) writeFileSync(join(destination,file),data,{flag:'wx',mode:0o600});
  const temp = join(destination,'.manifest.tmp');
  writeFileSync(temp,manifest,{flag:'wx',mode:0o600});
  renameSync(temp,join(destination,'manifest.json'));
}
