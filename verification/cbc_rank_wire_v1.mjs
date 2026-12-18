// Host reference for CBCRANK1. Trusted plain typed-array inputs only.
// Parsing never confers proof authority; expected identities come from caller.
const HEADER=140, MAX_NODES=4097;
const MAGIC=Uint8Array.of(67,66,67,82,65,78,75,49);
export function encodeRankWire(identity,ranks){
  if(!(identity instanceof Uint8Array)||identity.length!==128||!(ranks instanceof Int32Array)||ranks.length>MAX_NODES)return null;
  const n=ranks.length, bytes=new Uint8Array(HEADER+4*n), view=new DataView(bytes.buffer);
  bytes.set(MAGIC);bytes.set(identity,8);view.setUint32(136,n,false);
  for(let i=0;i<n;i++){
    const r=ranks[i];if(r< -1||r>=n)return null;
    view.setInt32(HEADER+4*i,r,false);
  }
  return bytes;
}
export function decodeRankWire(expected,n,input){
  if(!(expected instanceof Uint8Array)||expected.length!==128||!Number.isInteger(n)||n<0||n>MAX_NODES||!(input instanceof Uint8Array)||input.length!==HEADER+4*n)return null;
  const bytes=new Uint8Array(input), view=new DataView(bytes.buffer);
  for(let i=0;i<8;i++)if(bytes[i]!==MAGIC[i])return null;
  for(let i=0;i<128;i++)if(bytes[8+i]!==expected[i])return null;
  if(view.getUint32(136,false)!==n)return null;
  const ranks=new Int32Array(n);
  for(let i=0;i<n;i++){
    const r=view.getInt32(HEADER+4*i,false);if(r< -1||r>=n)return null;
    ranks[i]=r;
  }
  return ranks;
}
