// Both bundle bytes and trusted receipts must match one independent census.
// Trusted quiescent directory and caller-owned inputs; not receipt authentication.
import {createHash} from 'node:crypto';
import {matchesDescribedStrings,matchesSourceBoundStrings} from './checked-string-bundle.node.mjs';
import {obligationKeyV2,acceptsReceiptV2} from './checked-string-obligation-v2.node.mjs';
const hash=bytes=>createHash('sha256').update(bytes).digest('hex');
const digest=s=>typeof s==='string'&&s.length===64&&!/[^0-9a-f]/.test(s);
export function obligationKeyV3(source,expected){
  if(!digest(source))throw new TypeError('source digest');
  return hash(Buffer.from('atto.checked-string.obligation.v3\n'+source+'\n'+obligationKeyV2(expected)+'\n','ascii'));
}
export function completePublishedV2(root,census,context,receipts){
  return complete(root,census,context,receipts,null);
}
// Source-bound v3 admission; empty inventory makes no engine claim.
export function completePublishedV3(root,census,source,context,receipts){
  if(!digest(source))return false;
  return complete(root,census,context,receipts,source);
}
function complete(root,census,context,receipts,source){
  if(!Array.isArray(census)||census.length>4096||!Array.isArray(receipts)||receipts.length!==census.length)return false;
  if(context===null||typeof context!=='object'||Array.isArray(context)||Reflect.ownKeys(context).length!==4||!['engine','engine_version','policy','level'].every(k=>Object.prototype.propertyIsEnumerable.call(context,k)))return false;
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
    const key=source===null?obligationKeyV2(expected):obligationKeyV3(source,expected);
    if(remaining.has(key))return false;
    remaining.set(key,expected);
  }
  for(const r of receipts){
    if(!r||!remaining.has(r.key))return false;
    const expected=remaining.get(r.key);
    if(source===null){if(!acceptsReceiptV2(expected,r))return false;}
    else if(typeof r!=='object'||Array.isArray(r)||Object.keys(r).length!==3||!['key','status','original_executed'].every(k=>Object.hasOwn(r,k))||r.status!=='passed'||r.original_executed!==(level==='execute'))return false;
    remaining.delete(r.key);
  }
  return remaining.size===0&&(source===null?matchesDescribedStrings(root,snapshot):matchesSourceBoundStrings(root,snapshot,source));
}
