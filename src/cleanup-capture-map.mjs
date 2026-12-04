// Compiler-side scalar ordinal arithmetic. BigInt is not a zero-GC guarantee.
const MAX_MASK=(1n<<64n)-1n;
export function capturePrefix(count){
  if(!Number.isSafeInteger(count)||count<0||count>64)throw new RangeError('E_CLEANUP_CAPTURE_COUNT');
  return (1n<<BigInt(count))-1n;
}
export function captureValid(capacity,mask){
  return Number.isSafeInteger(capacity)&&capacity>=0&&capacity<=64
    &&typeof mask==='bigint'&&mask>=0n&&mask<=MAX_MASK
    &&(mask&~capturePrefix(capacity))===0n&&(mask&(mask+1n))===0n;
}
function population(mask){
  let count=0;
  while(mask!==0n){mask&=mask-1n;count++;}
  return count;
}
export function captureNextInit(capacity,mask){
  if(!captureValid(capacity,mask))return -1;
  const count=population(mask);
  return count<capacity?count:-1;
}
export function captureNextDrop(capacity,mask){
  return captureValid(capacity,mask)?population(mask)-1:-1;
}
export function captureComplete(capacity,mask){
  return captureValid(capacity,mask)&&mask===capturePrefix(capacity);
}
