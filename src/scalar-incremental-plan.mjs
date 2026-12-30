// Restricted closed scalar-v1 dependency explanation. No cached data can
// bypass source/IR validation. Module-local declaration names are semantic
// identities in this no-overload profile, NOT general Atto stable IDs.
import {compileToIR} from './compiler.mjs';
import {validateScalarIR} from './scalar-ir.mjs';
import {canonicalDeclarationId} from './incremental-declaration-id.mjs';
const equal=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
const sorted=s=>[...s].sort();
function describe(source){
 return describeIR(compileToIR(source));
}
function describeIR({functions}){
 const reverse=new Map(functions.map(f=>[f.name,new Set()]));
 const byName=new Map();
 for(const [slot,f] of functions.entries()){
   const calls=new Set();
   function body(e){
     switch(e.kind){
       case 'int': return ['int',e.value];
       case 'param': return ['param',e.index];
       case 'neg': return ['neg',body(e.inner)];
       case 'binary': return ['binary',e.op,body(e.left),body(e.right)];
       case 'entryProjection': return ['entryProjection',e.field,body(e.first),body(e.second)];
       case 'call': {
         const target=functions[e.target].name;
         calls.add(target);
         return ['call',target,e.args.map(body)];
       }
       default: throw Error('E_INCREMENTAL_PLAN: unknown validated expression');
     }
   }
   const semanticBody=body(f.body);
   for(const target of calls)reverse.get(target).add(f.name);
   byName.set(f.name,{slot,signature:[f.params,f.resultType,f.pub],semanticBody,
     numericBody:f.body,arity:f.params.length,calls});
 }
 return {byName,reverse};
}
function closure(seeds,...graphs){
 const seen=new Set(seeds),queue=[...seeds];
 for(let i=0;i<queue.length;i++){
   for(const graph of graphs)for(const dependent of graph.get(queue[i])??[]){
     if(!seen.has(dependent)){seen.add(dependent);queue.push(dependent);}
   }
 }
 return sorted(seen);
}
/** Explain changes between two valid closed scalar sources. Not an authority
 * to skip checking; both are checked in full. No inlining in this profile.
 * A body-only edit changes transitive behavior but need not reemit callers.
 */
export function planScalarSourceChanges(previous,current){
 const a=describe(previous),b=describe(current);
 const added=[],removed=[],interfaceChanged=[],bodyChanged=[],slotChanged=[],fragmentChanged=[];
 for(const [name,old] of a.byName){
   if(!b.byName.has(name)){removed.push(name);continue;}
   const next=b.byName.get(name);
   if(!equal(old.signature,next.signature))interfaceChanged.push(name);
   if(!equal(old.semanticBody,next.semanticBody))bodyChanged.push(name);
   if(old.slot!==next.slot)slotChanged.push(name);
   if(old.slot!==next.slot||old.arity!==next.arity||!equal(old.numericBody,next.numericBody))
     fragmentChanged.push(name);
 }
 for(const name of b.byName.keys())if(!a.byName.has(name)){added.push(name);fragmentChanged.push(name);}
 const interfaceImpact=closure([...added,...removed,...interfaceChanged],a.reverse,b.reverse);
 const behaviorImpact=closure([...added,...removed,...interfaceChanged,...bodyChanged],a.reverse,b.reverse);
 const freeze=x=>Object.freeze(sorted(x));
 const reverseDependencies=Object.freeze(sorted(b.byName.keys()).map(name=>Object.freeze([name,freeze(b.reverse.get(name))])));
 return Object.freeze({added:freeze(added),removed:freeze(removed),interfaceChanged:freeze(interfaceChanged),
   bodyChanged:freeze(bodyChanged),slotChanged:freeze(slotChanged),fragmentChanged:freeze(fragmentChanged),
   interfaceImpact:Object.freeze(interfaceImpact),behaviorImpact:Object.freeze(behaviorImpact),reverseDependencies});
}

/** Fully checked closed scalar source, with caller-supplied resolved package
 * instance and logical file. No namespace parser or import resolver claim.
 * Canonical bytes are the identity; numeric slots are diagnostic only.
 * This is evidence, never a cache authorization or skip-check mechanism.
 */
export function describeQualifiedScalarSource(source,packageInstance,logicalFile){
 return describeQualifiedScalarIR(compileToIR(source),packageInstance,logicalFile);
}
// Accept only checked, canonical IR; never trust caller-provided semantic evidence.
export function describeQualifiedScalarIR(input,packageInstance,logicalFile){
 const {byName}=describeIR(validateScalarIR(input));
 const ids=new Map();
 for(const name of byName.keys()){
   const bytes=canonicalDeclarationId({packageInstance,scopeKind:'file',
     scope:logicalFile,enclosing:[],kind:'function',name,overload:[]});
   ids.set(name,Array.from(bytes,b=>b.toString(16).padStart(2,'0')).join(''));
 }
 const declarations=sorted(byName.keys()).map(name=>{
   const f=byName.get(name);
   return {id:ids.get(name),name,signature:f.signature,
     semanticBody:f.semanticBody,dependencies:sorted([...f.calls].map(target=>ids.get(target)))};
 });
 declarations.sort((a,b)=>a.id<b.id?-1:a.id>b.id?1:0);
 return {format:'atto.scalar.qualified-declarations.v1',declarations};
}
