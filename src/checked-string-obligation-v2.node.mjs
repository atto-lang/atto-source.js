// Canonical v2 identity for independently established verification obligations.
// Does not authenticate receipt producers or authorize execution.
import {createHash} from 'node:crypto';
const fields=['literal','payload','metadata','schema','options','provider','engine','engine_version','policy','level'];
const levels=['parse','prepare','plan','execute'];
export function obligationKeyV2(value){
  if(value===null||typeof value!=='object'||Array.isArray(value)||Object.keys(value).length!==fields.length||!fields.every(k=>Object.hasOwn(value,k)))throw new TypeError('fields');
  const values=fields.map(k=>value[k]);
  if(!values.slice(0,9).every(v=>typeof v==='string'&&v.length===64&&!/[^0-9a-f]/.test(v))||!levels.includes(values[9]))throw new TypeError('value');
  return createHash('sha256').update('atto.checked-string.obligation.v2\n'+values.join('\n')+'\n','ascii').digest('hex');
}
export function acceptsReceiptV2(expected,receipt){
  const key=obligationKeyV2(expected);
  return receipt!==null&&typeof receipt==='object'&&!Array.isArray(receipt)&&Object.keys(receipt).length===3&&['key','status','original_executed'].every(k=>Object.hasOwn(receipt,k))&&receipt.key===key&&receipt.status==='passed'&&receipt.original_executed===(expected.level==='execute');
}
