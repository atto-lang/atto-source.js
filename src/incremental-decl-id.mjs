// Experimental codec matching incremental_decl_id.py. Resolver input only.
const kinds=new Set(['function','method','constructor','type','field','actor','constant']);
const encoder=new TextEncoder();
const domain=encoder.encode('atto.incremental.decl-id.v1\0');
function text(v,max=4096){
 if(typeof v!=='string'||!v.length||v.length>max||/[\x00-\x1f\x7f]/u.test(v)||!v.isWellFormed())throw Error('invalid identity component');
 const b=encoder.encode(v);
 if(b.length>max)throw Error('identity component exceeds byte bound');
 return b;
}
const u32=n=>[(n>>>24)&255,(n>>>16)&255,(n>>>8)&255,n&255];
function frame(v){const b=text(v);return [...u32(b.length),...b];}
function sequence(v){
 if(!Array.isArray(v)||v.length>128)throw Error('invalid identity sequence');
 const out=u32(v.length);
 for(const x of v)out.push(...frame(x));
 return out;
}
export function canonicalDeclId({package_instance:p,scope_kind:sk,scope:s,enclosing:e,kind:k,name:n,overload:o=[]}){
 text(p,512);text(s);text(n,512);
 let tag;
 if(sk==='namespace'){
   if(!/^[A-Za-z_][A-Za-z0-9_]*(?:\.[A-Za-z_][A-Za-z0-9_]*)*$/u.test(s))throw Error('invalid resolved namespace');
   tag=78;
 }else if(sk==='file'){
   if(!s.endsWith('.atto')||s.includes('\\')||s.includes(':')||s.split('/').some(x=>['','.','..'].includes(x)))throw Error('invalid logical file scope');
   tag=70;
 }else throw Error('invalid scope kind');
 if(!kinds.has(k))throw Error('unsupported declaration kind');
 const bytes=[...domain,...frame(p),tag,...frame(s),...sequence(e),...frame(k),...frame(n),...sequence(o)];
 if(bytes.length>65536)throw Error('declaration identity exceeds bound');
 return Uint8Array.from(bytes);
}
