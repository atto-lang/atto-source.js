// Both bundle bytes and trusted receipts must match one independent census.
// Trusted quiescent directory and caller-owned inputs; not receipt authentication.
import {createHash} from 'node:crypto';
import {matchesDescribedStrings} from './checked-string-bundle.node.mjs';
import {obligationKeyV2,acceptsReceiptV2} from './checked-string-obligation-v2.node.mjs';
const hash=bytes=>createHash('sha256').update(bytes).digest('hex');
const digest=s=>typeof s==='string'&&s.length===64&&!/[^0-9a-f]/.test(s);
export function completePublishedV2(root,census,context,receipts){
  if(!Array.isArray(census)||census.length>4096||!Array.isArray(receipts)||receipts.length!==census.length||!context)return false;
  const {engine,engine_version,policy,level}=context;
  if(![engine,engine_version,policy].every(digest)||!['parse','prepare','plan','execute'].includes(level))return false;
  const snapshot=[],remaining=new Map(),ids=new Set();let total=0;
  for(const item of census){
    if(!Array.isArray(item)||item.length!==6)return false;
    const [literal,provider,schema,options,payload,metadata]=item;
    if(![literal,provider,schema,options].every(digest)||ids.has(literal)||!Buffer.isBuffer(payload)||!Buffer.isBuffer(metadata)||metadata.length>1048576||(total+=payload.length+metadata.length)>16777216)return false;
    ids.add(literal);
    const p=Buffer.from(payload),m=Buffer.from(metadata);
    snapshot.push([literal,provider,schema,options,p,m]);
    const expected={literal,provider,schema,options,payload:hash(p),metadata:hash(m),engine,engine_version,policy,level};
    const key=obligationKeyV2(expected);
    if(remaining.has(key))return false;
    remaining.set(key,expected);
  }
  for(const r of receipts){
    if(!r||!remaining.has(r.key)||!acceptsReceiptV2(remaining.get(r.key),r))return false;
    remaining.delete(r.key);
  }
  return remaining.size===0&&matchesDescribedStrings(root,snapshot);
}
