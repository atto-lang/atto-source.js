import {snapshotIRData} from './ir-data-snapshot.mjs';
/**
 * Backend-independent, source-free structural type proof for Oreslang JS.
 * This is a typed-IR predicate, NOT a host-JS object-shape test or a source parser.
 * An accepting proof cannot restore mutation rights or forge an actor identity.
 */
const MAX_DEPTH = 64;
const RESERVED = new Set(['__proto__', 'prototype', 'constructor']);
const SHAPES = new Set(['record', 'struct', 'contract', 'interface', 'trait', 'class']);
const PRIMITIVES = new Set(['int', 'float', 'decimal', 'complex', 'bool', 'string', 'void', 'null']);
const owns = (x, k) => Object.hasOwn(x, k);
function validCapabilityFlags(x) {
  return (!owns(x,'actor') || typeof x.actor === 'boolean') &&
    (!owns(x,'mutable') || typeof x.mutable === 'boolean') &&
    (!owns(x,'readOnly') || typeof x.readOnly === 'boolean') &&
    !(x.readOnly===true && x.mutable===true);
}
function plain(x) {
  if (x === null || typeof x !== 'object' || Array.isArray(x)) return false;
  const proto = Object.getPrototypeOf(x);
  if (proto !== null && proto !== Object.prototype) return false;
  for (const k of Reflect.ownKeys(x)) {
    if (typeof k !== 'string' || RESERVED.has(k)) return false;
    const d = Object.getOwnPropertyDescriptor(x, k);
    if (!d || !owns(d, 'value')) return false;
  }
  return true;
}
const name = s => typeof s === 'string' && /^[A-Za-z_][A-Za-z_0-9]{0,127}$/.test(s) && !RESERVED.has(s);
function exact(x, allowed, required=[]) {
  if (!plain(x)) return false;
  const keys=Reflect.ownKeys(x);
  return keys.every(k=>allowed.includes(k)) && required.every(k=>owns(x,k));
}
function arr(v) {
  if (!Array.isArray(v) || v.length > 256 || Object.getPrototypeOf(v) !== Array.prototype) return false;
  const keys = Reflect.ownKeys(v);
  if (keys.length !== v.length + 1) return false;
  for (const key of keys) {
    if (key === 'length') continue;
    if (typeof key !== 'string' || !/^(?:0|[1-9][0-9]*)$/.test(key) ||
        Number(key) >= v.length) return false;
    const descriptor = Object.getOwnPropertyDescriptor(v, key);
    if (!descriptor || !owns(descriptor, 'value')) return false;
  }
  return true;
}
function validTypeObject(t) {
  if (!plain(t) || typeof t.kind !== 'string' || !validCapabilityFlags(t)) return false;
  if (t.kind === 'var')
    return exact(t,['kind','name'],['kind','name']) && name(t.name);
  if (t.kind === 'nominal')
    return exact(t,['kind','name','args'],['kind','name','args']) &&
      name(t.name) && arr(t.args);
  if (t.kind === 'tuple' || t.kind === 'fixed-array')
    return exact(t,['kind','elements','readOnly','mutable'],['kind','elements']) &&
      arr(t.elements);
  if (t.kind === 'entry')
    return exact(t,['kind','args','actor','mutable','readOnly'],['kind','args']) &&
      arr(t.args) && t.args.length === 2;
  if (SHAPES.has(t.kind))
    return exact(t,['kind','name','fields','methods','actor','mutable','readOnly'],['kind','fields']) &&
      (!owns(t,'name') || name(t.name)) &&
      arr(t.fields) && (!owns(t,'methods') || arr(t.methods));
  return false;
}
function typedesc(t) { return typeof t === 'string' ? PRIMITIVES.has(t) : validTypeObject(t); }
function fieldMap(shape) {
  if (!plain(shape) || !arr(shape.fields ?? [])) return null;
  const map = new Map();
  for (const f of shape.fields ?? []) {
    if (!exact(f,['name','type','public'],['name','type','public']) ||
        !name(f.name) || !typedesc(f.type) || typeof f.public !== 'boolean' || map.has(f.name)) return null;
    map.set(f.name, f);
  }
  return map;
}
function methodsMap(shape) {
  if (!plain(shape) || !arr(shape.methods ?? [])) return null;
  const map = new Map();
  for (const m of shape.methods ?? []) {
    if (!exact(m,['name','params','generics','result','public','static','abstract','async'],
               ['name','params','result','public']) ||
        !name(m.name) || !arr(m.params) || (owns(m,'generics') && !arr(m.generics)) ||
        typeof m.public !== 'boolean' ||
        (owns(m,'static') && typeof m.static !== 'boolean') ||
        (owns(m,'abstract') && typeof m.abstract !== 'boolean') ||
        (owns(m,'async') && typeof m.async !== 'boolean') ||
        map.has(m.name + '/' + m.params.length)) return null;
    if (!(m.generics ?? []).every(name) || new Set(m.generics ?? []).size !== (m.generics ?? []).length) return null;
    if (!typedesc(m.result)) return null;
    for (const p of m.params)
      if (!exact(p,['type','mutable'],['type']) || !typedesc(p.type) ||
          (owns(p,'mutable') && typeof p.mutable !== 'boolean')) return null;
    map.set(m.name + '/' + m.params.length, m);
  }
  return map;
}
const primitive = t => typeof t === 'string' ? t : null;
function eqGeneric(a, b, leftBind, rightBind) {
  if (!plain(a) || !plain(b) || a.kind !== 'var' || b.kind !== 'var') return false;
  const ai = leftBind.indexOf(a.name), bi = rightBind.indexOf(b.name);
  return ai >= 0 && ai === bi;
}
function assign(a, b, depth = 0, aBind = [], bBind = [], budget = {left:30000}) {
  if (--budget.left < 0 || depth > MAX_DEPTH || !typedesc(a) || !typedesc(b)) return false;
  if ((typeof a === 'object' && !validCapabilityFlags(a)) ||
      (typeof b === 'object' && !validCapabilityFlags(b))) return false;
  if (primitive(a) || primitive(b)) return typeof a === 'string' && a === b;
  // Assignment may narrow authority but must not restore write access or
  // erase actor identity, including nested tuple/nominal/method descriptors.
  if ((a.actor===true)!==(b.actor===true) ||
      (a.readOnly===true && b.readOnly!==true) ||
      (b.mutable===true && a.mutable!==true) ||
      (a.readOnly===true && a.mutable===true) ||
      (b.readOnly===true && b.mutable===true)) return false;
  if (a.kind === 'var' || b.kind === 'var') return eqGeneric(a, b, aBind, bBind);
  if (a.kind === 'nominal' || b.kind === 'nominal') {
    if (a.kind !== 'nominal' || b.kind !== 'nominal' || !name(a.name) || !name(b.name)) return false;
    if (!arr(a.args ?? []) || !arr(b.args ?? []) || (a.args ?? []).length !== (b.args ?? []).length) return false;
    // Untrusted inline ancestors cannot certify inheritance; only exact
    // nominal equality is admitted until a sealed compiler hierarchy is wired.
    const nominalProof = a.name === b.name;
    return nominalProof && (a.args ?? []).every((x, i) =>
      assign(x, b.args[i], depth + 1, aBind, bBind, budget) && assign(b.args[i], x, depth + 1, bBind, aBind, budget));
  }
  if (a.kind === 'tuple' || b.kind === 'tuple' || a.kind === 'fixed-array' || b.kind === 'fixed-array') {
    if (a.kind !== b.kind || !arr(a.elements) || !arr(b.elements) || a.elements.length !== b.elements.length ||
        (a.kind === 'fixed-array' && a.readOnly === true && b.readOnly !== true)) return false;
    return a.elements.every((x, i) => assign(x, b.elements[i], depth + 1, aBind, bBind, budget) &&
      (a.kind !== 'fixed-array' || assign(b.elements[i], x, depth + 1, bBind, aBind, budget)));
  }
  // Records are readonly width-compatible only when explicitly projected.
  if (!SHAPES.has(a.kind) || !SHAPES.has(b.kind)) return false;
  if (a.kind === 'struct' || b.kind === 'struct') {
    if (a.kind !== b.kind) return false;
    if (a.kind === 'struct' && a.name !== b.name) return false;
  }
  if (a.kind !== b.kind || (a.readOnly === true && b.readOnly !== true)) return false;
  if (new Set(['class','trait','interface','contract']).has(a.kind) &&
      (!name(a.name) || a.name !== b.name)) return false;
  const af = fieldMap(a), bf = fieldMap(b);
  const am = methodsMap(a), bm = methodsMap(b);
  if (!af || !bf || !am || !bm || af.size !== bf.size || am.size !== bm.size) return false;
  for (const [k, expected] of bf) {
    const actual = af.get(k);
    if (!actual || actual.public !== expected.public ||
        !assign(actual.type, expected.type, depth + 1, aBind, bBind, budget) ||
        (b.mutable===true && !assign(expected.type, actual.type, depth+1,bBind,aBind,budget))) return false;
  }
  // Nominal metadata is not a sealed hierarchy. Compare the complete
  // method table invariantly, including private/static/abstract descriptors.
  for (const [key, need] of bm) {
    const have=am.get(key);
    if(!have || have.public!==need.public ||
       ['static','abstract','async'].some(flag=>(have[flag]===true)!==(need[flag]===true))) return false;
    const ag=have.generics??[], bg=need.generics??[];
    if(ag.length!==bg.length || have.params.length!==need.params.length) return false;
    for(let i=0;i<have.params.length;i++){
      const x=have.params[i], y=need.params[i];
      if((x.mutable===true)!==(y.mutable===true) ||
         !assign(x.type,y.type,depth+1,ag,bg,budget) ||
         !assign(y.type,x.type,depth+1,bg,ag,budget))return false;
    }
    if(!assign(have.result,need.result,depth+1,ag,bg,budget) ||
       !assign(need.result,have.result,depth+1,bg,ag,budget))return false;
  }
  return true;
}
function methodCompatible(actual, contract, budget={left:30000}) {
  const methodKeys=['name','params','generics','result','public','static','abstract','async'];
  const validMethodFlags=m=>
    (!owns(m,'static') || typeof m.static === 'boolean') &&
    (!owns(m,'abstract') || typeof m.abstract === 'boolean') &&
    (!owns(m,'async') || typeof m.async === 'boolean');
  if (!exact(actual,methodKeys,['name','params','result','public']) ||
      !exact(contract,methodKeys,['name','params','result','public']) ||
      !validMethodFlags(actual) || !validMethodFlags(contract) ||
      !arr(actual.params) || !arr(contract.params) ||
      (owns(actual,'generics') && !arr(actual.generics)) || (owns(contract,'generics') && !arr(contract.generics)) ||
      !(actual.generics ?? []).every(name) || !(contract.generics ?? []).every(name) ||
      new Set(actual.generics ?? []).size !== (actual.generics ?? []).length ||
      new Set(contract.generics ?? []).size !== (contract.generics ?? []).length ||
      !typedesc(actual.result) || !typedesc(contract.result)) return false;
  for (const p of [...actual.params, ...contract.params])
    if (!exact(p,['type','mutable'],['type']) || !typedesc(p.type) ||
        (owns(p,'mutable') && typeof p.mutable !== 'boolean')) return false;
  if (!plain(actual) || !plain(contract) || !name(actual.name) || actual.name !== contract.name ||
      actual.public !== true || contract.public !== true ||
      actual.static === true || contract.static === true || actual.abstract === true ||
      (actual.async === true) !== (contract.async === true)) return false;
  const ag = actual.generics ?? [], bg = contract.generics ?? [];
  if (ag.length !== bg.length || actual.params.length !== contract.params.length) return false;
  if(!actual.params.every(p=>wellFormed(p.type,0,ag,budget))||!contract.params.every(p=>wellFormed(p.type,0,bg,budget))||
     !wellFormed(actual.result,0,ag,budget)||!wellFormed(contract.result,0,bg,budget))return false;
  for (let i = 0; i < contract.params.length; i++) {
    const ap = actual.params[i], bp = contract.params[i];
    if ((ap.mutable === true) !== (bp.mutable === true)) return false;
    // Parameter contravariance, preserving alpha-equivalent method generics.
    if (!assign(bp.type, ap.type, 0, bg, ag, budget) ||
        (ap.mutable===true && !assign(ap.type,bp.type,0,ag,bg,budget))) return false;
  }
  return assign(actual.result, contract.result, 0, ag, bg,budget);
}
function structural(actual, wanted, depth, budget={left:30000}) {
  if (depth > MAX_DEPTH || !validTypeObject(actual) || !validTypeObject(wanted)) return false;
  if (actual.actor === true || wanted.actor === true || wanted.mutable === true || wanted.readOnly !== true) return false;
  if (wanted.kind === 'tuple') return actual.kind === 'tuple' && assign(actual, wanted, depth,[],[],budget);
  if (!SHAPES.has(wanted.kind) || !SHAPES.has(actual.kind) && actual.kind !== 'entry') return false;
  if (actual.kind === 'entry') {
    if (!arr(actual.args) || actual.args.length !== 2) return false;
    actual = {kind: 'record', fields: [
      {name:'key', type:actual.args[0], public:true},
      {name:'value', type:actual.args[1], public:true}
    ]};
  }
  const af = fieldMap(actual), bf = fieldMap(wanted);
  const am = methodsMap(actual), bm = methodsMap(wanted);
  if (!af || !bf || !am || !bm) return false;
  for (const [k, need] of bf) {
    const have = af.get(k);
    if (need.public !== true || !have || have.public !== true ||
        !assign(have.type, need.type, depth + 1,[],[],budget)) return false;
  }
  for (const [key, need] of bm) if (!methodCompatible(am.get(key), need,budget)) return false;
  return true;
}
/** Explicit readonly structural view: no host object reflection, no implicit nominal erosion. */
export function canBorrowStructural(actualType, targetType) {
  try { const [a,b]=proofSnapshot(actualType,targetType);return wellFormed(a)&&wellFormed(b)&&structural(a,b,0); } catch { return false; }
}
/** Nominal / ordinary compatibility never silently falls back to structural matching. */
export function canAssignNominal(actualType, expectedType) {
  try { const [a,b]=proofSnapshot(actualType,expectedType);return wellFormed(a)&&wellFormed(b)&&assign(a,b); } catch { return false; }
}
/** Generic callable signature compatibility (shared by interfaces, traits, classes). */
export function canImplementMethod(candidateMethod, requiredMethod) {
  try { const [a,b]=proofSnapshot(candidateMethod,requiredMethod);return methodCompatible(a,b); } catch { return false; }
}
// Validate the entire descriptor before selecting fields or comparing signatures.
// A malformed unselected member is not evidence of a valid typed carrier.
function wellFormed(t,depth=0,bind=[],budget={left:30000}){
  if(--budget.left<0||depth>MAX_DEPTH||!typedesc(t))return false;
  if(typeof t==='string')return true;
  if(t.kind==='var')return bind.includes(t.name);
  if(t.kind==='nominal'||t.kind==='entry')return t.args.every(x=>wellFormed(x,depth+1,bind,budget));
  if(t.kind==='tuple'||t.kind==='fixed-array')return t.elements.every(x=>wellFormed(x,depth+1,bind,budget));
  const fs=fieldMap(t),ms=methodsMap(t);
  if(!fs||!ms)return false;
  for(const f of fs.values())if(!wellFormed(f.type,depth+1,bind,budget))return false;
  for(const m of ms.values()){
    const own=m.generics??[];
    if(!m.params.every(p=>wellFormed(p.type,depth+1,own,budget))||
       !wellFormed(m.result,depth+1,own,budget))return false;
  }
  return true;
}
function proofSnapshot(a,b){
  return snapshotIRData([a,b],message=>{throw new TypeError(message);},
    {maxNodes:30000,maxDepth:256,requireEnumerableArrayElements:true});
}
