// Experimental shared DeclId v1 byte encoder. Resolver inputs are already
// canonical; this is neither package resolution nor cache authorization.
const kinds=new Set(['function','method','constructor','type','field','actor','constant']);
const encoder=new TextEncoder();
const domain=encoder.encode('atto.incremental.decl-id.v1\0');
function text(value,maximum=4096){
 if(typeof value!=='string'||!value.length||value.length>maximum||
    !value.isWellFormed()||/[\x00-\x1f\x7f]/.test(value))
   throw new TypeError('invalid identity component');
 const bytes=encoder.encode(value);
 if(bytes.length>maximum)throw new TypeError('identity byte bound');
 return bytes;
}
export function canonicalDeclarationId({packageInstance,scopeKind,scope,enclosing,kind,name,overload}){
 text(packageInstance,512);text(scope);text(name,512);
 if(!kinds.has(kind))throw new TypeError('unsupported declaration kind');
 let tag;
 if(scopeKind==='namespace'){
   if(!/^[A-Za-z_][A-Za-z0-9_]*(?:\.[A-Za-z_][A-Za-z0-9_]*)*(?![\s\S])/.test(scope))
     throw new TypeError('invalid namespace');
   tag=78;
 }else if(scopeKind==='file'){
   if(!scope.endsWith('.atto')||scope.includes('\\')||scope.includes(':')||
      scope.split('/').some(p=>!p||p==='.'||p==='..'))throw new TypeError('invalid file scope');
   tag=70;
 }else throw new TypeError('invalid scope kind');
 const chunks=[];let size=0;
 function push(bytes){
   size+=bytes.length;if(size>65536)throw new TypeError('declaration identity exceeds bound');
   chunks.push(bytes);
 }
 function count(n){const bytes=new Uint8Array(4);new DataView(bytes.buffer).setUint32(0,n);push(bytes);}
 function field(value){const bytes=text(value);count(bytes.length);push(bytes);}
 function sequence(values){
   if(!Array.isArray(values))throw new TypeError('invalid identity sequence');
   const n=values.length;
   if(!Number.isInteger(n)||n<0||n>128)throw new TypeError('invalid identity sequence');
   // Frame exactly the own indexed data elements, never a caller-defined iterator.
   count(n);
   for(let i=0;i<n;i++){
     const item=Object.getOwnPropertyDescriptor(values,String(i));
     if(!item||!Object.hasOwn(item,'value'))throw new TypeError('invalid identity sequence element');
     field(item.value);
   }
 }
 push(domain);field(packageInstance);push(Uint8Array.of(tag));field(scope);
 sequence(enclosing);field(kind);field(name);sequence(overload);
 const result=new Uint8Array(size);let at=0;
 for(const bytes of chunks){result.set(bytes,at);at+=bytes.length;}
 return result;
}
