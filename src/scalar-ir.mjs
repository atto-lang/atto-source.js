import {SCALAR_CONVERSION_SNAPSHOT} from './scalar-conversion-cache-internal.mjs';
import {snapshotIRData} from './ir-data-snapshot.mjs';
import {isIdentifier} from './portable-unicode-identifier-v1.mjs';
// Versioned, JSON-safe Oreslang scalar IR for the experimental JS backend.
// This contract is intentionally narrower than Oreslang's eventual shared typed IR.
export const SCALAR_IR_VERSION = 1;
export const SCALAR_IR_DIALECT = 'oreslang.scalar';
export const SCALAR_IR_INT_MODEL = 'signed-i64-wrap-provisional';

export class ScalarIRError extends Error {
  constructor(message) {
    super('error: scalar IR: ' + message);
    this.name = 'ScalarIRError';
  }
}
const fail = message => { throw new ScalarIRError(message); };
const decimal = /^(?:0|[1-9][0-9]*|-[1-9][0-9]*)$/;
const MAX_FN = 512;
const MAX_PARAMS = 128;
const MAX_NODES = 30000;
const MAX_DEPTH = 256;
const MIN_I64 = -(1n << 63n);
const MAX_I64 = (1n << 63n) - 1n;

function record(value, fields, context) {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) fail(context + ': expected object');
  const proto = Object.getPrototypeOf(value);
  if (proto !== Object.prototype && proto !== null) fail(context + ': non-plain object');
  const keys = Reflect.ownKeys(value);
  if (keys.length !== fields.length || keys.some(k => typeof k !== 'string' || !fields.includes(k))) {
    fail(context + ': unexpected or missing field');
  }
  for (const key of fields) {
    const desc = Object.getOwnPropertyDescriptor(value, key);
    if (!desc || !Object.hasOwn(desc, 'value')) fail(context + ': accessor or missing field ' + key);
  }
}
function name(value, context) {
  if (typeof value !== 'string' || value.length > 128 || !isIdentifier(value)) fail(context + ': invalid identifier');
  return value;
}
function array(value, maximum, context) {
  if (!Array.isArray(value) || Object.getPrototypeOf(value) !== Array.prototype || value.length > maximum)
    fail(context + ': invalid array size');
  const keys = Reflect.ownKeys(value);
  if (keys.length !== value.length + 1 ||
      keys.some(k => k !== 'length' && (!/^(?:0|[1-9][0-9]*)$/.test(k) || Number(k) >= value.length)))
    fail(context + ': unexpected array properties');
  for (let i = 0; i < value.length; i++) {
    const desc = Object.getOwnPropertyDescriptor(value, i);
    if (!desc || !Object.hasOwn(desc, 'value')) fail(context + ': sparse or accessor array');
  }
  return value;
}
function index(value, maximum, context) {
  if (!Number.isSafeInteger(value) || Object.is(value, -0) || value < 0 || value >= maximum)
    fail(context + ': out-of-range index');
  return value;
}
function integer(value) {
  if (typeof value !== 'string' || value.length > 20 || !decimal.test(value)) fail('invalid canonical int literal');
  const n = BigInt(value);
  if (n < MIN_I64 || n > MAX_I64) fail('int literal outside provisional signed i64');
  return value;
}

// Resolve lexical parameter names and function calls into numeric references.
// No JS identifiers from the IR are ever emitted as executable expressions.
export function createScalarIR(parsedFunctions) {
  return convertScalarIR(parsedFunctions,null).ir;
}
// Only parser-owned data is admitted to the optional one-generation memo.
// Equality walks the previously accepted bounded expression, never an
// arbitrary serialization of the current expression.
function sameParsed(a,b) {
  if(a===b)return true;
  if(a===null||b===null||typeof a!=='object'||typeof b!=='object'||
     Array.isArray(a)!==Array.isArray(b))return false;
  const keys=Object.keys(a);
  return keys.length===Object.keys(b).length &&
    keys.every(k=>Object.hasOwn(b,k)&&sameParsed(a[k],b[k]));
}
// Copy the already bounded, accepted parser tree so the memo never aliases
// caller-owned parser data. No public IR result aliases these entries.
function copyParsed(value) {
  if(value===null||typeof value!=='object')return value;
  if(Array.isArray(value))return value.map(copyParsed);
  return Object.fromEntries(Object.keys(value).map(k=>[k,copyParsed(value[k])]));
}
function convertScalarIR(parsedFunctions,previous) {
  array(parsedFunctions, MAX_FN, 'functions');
  if (!parsedFunctions.length) fail('no functions');
  const slots = new Map();
  parsedFunctions.forEach((fn, i) => {
    const fnName = name(fn.name, 'function');
    if (slots.has(fnName)) fail('duplicate function ' + fnName);
    slots.set(fnName, i);
  });
  let nodes = 0, converted=0, reused=0, relocated=0;
  let dependencies;
  const next=previous===null?null:new Map();
  function convert(expr, params, depth = 0) {
    if (++nodes > MAX_NODES || depth > MAX_DEPTH) fail('expression limit exceeded');
    switch (expr.kind) {
      case 'int': return {kind: 'int', value: String(expr.n)};
      case 'var': {
        const i = params.indexOf(expr.name);
        if (i < 0) fail('unresolved identifier ' + expr.name);
        return {kind: 'param', index: i};
      }
      case 'neg': return {kind: 'neg', inner: convert(expr.inner, params, depth + 1)};
      case 'binary': return {
        kind: 'binary', op: expr.op,
        left: convert(expr.left, params, depth + 1),
        right: convert(expr.right, params, depth + 1)
      };
      case 'entryProjection':
        return {kind:'entryProjection', field:expr.field,
          first:convert(expr.first,params,depth+1),
          second:convert(expr.second,params,depth+1)};
      case 'call': {
        const target = slots.get(expr.name);
        if (target === undefined) fail('unresolved identifier ' + expr.name);
        if (expr.args.length !== parsedFunctions[target].params.length) fail('arity mismatch for ' + expr.name);
        if(dependencies)dependencies.set(expr.name,expr.args.length);
        return {kind: 'call', target:next?expr.name:target, args: expr.args.map(e => convert(e, params, depth + 1))};
      }
      default: fail('unsupported expression');
    }
  }
  // Internal symbolic bodies never cross the public numeric IR boundary.
  // Re-render the bounded symbolic body only when a recorded slot moves.
  function relocate(expr) {
    switch(expr.kind){
      case 'int': case 'param': return expr;
      case 'neg': return {...expr,inner:relocate(expr.inner)};
      case 'binary': return {...expr,left:relocate(expr.left),right:relocate(expr.right)};
      case 'entryProjection': return {...expr,first:relocate(expr.first),second:relocate(expr.second)};
      case 'call': return {...expr,target:slots.get(expr.target),args:expr.args.map(relocate)};
      default: fail('unsupported symbolic expression');
    }
  }
  function bindings(deps) {
    return [...deps.keys()].map(name=>slots.get(name));
  }
  // Persistent candidates carry symbolic data only, never cached numeric
  // slots, node counts or trusted dependency lists. Verify the relation to
  // the current parser-owned expression before reusing the symbolic tree.
  function verifyRestored(parsed,symbolic,params,depth,state){
    if(++state.nodes>MAX_NODES||depth>MAX_DEPTH||!symbolic||
       typeof symbolic!=='object'||Array.isArray(symbolic))return false;
    const fields=(...keys)=>Object.keys(symbolic).length===keys.length&&
      keys.every(k=>Object.hasOwn(symbolic,k));
    const child=(p,q)=>verifyRestored(p,q,params,depth+1,state);
    switch(parsed.kind){
      case 'int':
        return fields('kind','value')&&symbolic.kind==='int'&&symbolic.value===String(parsed.n);
      case 'var':{
        const i=params.indexOf(parsed.name);
        return i>=0&&fields('kind','index')&&symbolic.kind==='param'&&symbolic.index===i;
      }
      case 'neg':
        return fields('kind','inner')&&symbolic.kind==='neg'&&child(parsed.inner,symbolic.inner);
      case 'binary':
        return fields('kind','op','left','right')&&symbolic.kind==='binary'&&symbolic.op===parsed.op&&
          child(parsed.left,symbolic.left)&&child(parsed.right,symbolic.right);
      case 'entryProjection':
        return fields('kind','field','first','second')&&symbolic.kind==='entryProjection'&&
          symbolic.field===parsed.field&&child(parsed.first,symbolic.first)&&child(parsed.second,symbolic.second);
      case 'call':{
        const slot=slots.get(parsed.name);
        if(slot===undefined||parsed.args.length!==parsedFunctions[slot].params.length||
           !fields('kind','target','args')||symbolic.kind!=='call'||symbolic.target!==parsed.name||
           !Array.isArray(symbolic.args)||symbolic.args.length!==parsed.args.length)return false;
        state.dependencies.set(parsed.name,parsed.args.length);
        return parsed.args.every((arg,i)=>child(arg,symbolic.args[i]));
      }
      default:return false;
    }
  }
  function bodyFor(fn) {
    const old=previous?.get(fn.name);
    if(old?.restored&&sameParsed(old.params,fn.params)){
      const state={nodes:0,dependencies:new Map()};
      if(verifyRestored(fn.body,old.symbolic,fn.params,0,state)){
        nodes+=state.nodes;
        if(nodes>MAX_NODES)fail('expression limit exceeded');
        const body=relocate(old.symbolic);
        next.set(fn.name,{params:[...fn.params],parsed:copyParsed(fn.body),body,
          symbolic:old.symbolic,dependencies:state.dependencies,slots:bindings(state.dependencies),nodes:state.nodes});
        reused++;relocated++;return body;
      }
    }
    if(old&&!old.restored&&sameParsed(old.params,fn.params)&&sameParsed(old.parsed,fn.body)&&
       [...old.dependencies].every(([name,arity])=>
         slots.has(name)&&parsedFunctions[slots.get(name)].params.length===arity)){
      nodes+=old.nodes;
      if(nodes>MAX_NODES)fail('expression limit exceeded');
      const current=bindings(old.dependencies);
      if(current.every((slot,i)=>slot===old.slots[i])){
        next.set(fn.name,old);reused++;return old.body;
      }
      const body=relocate(old.symbolic);
      next.set(fn.name,{...old,slots:current,body});reused++;relocated++;return body;
    }
    const before=nodes;
    dependencies=next?new Map():null;
    const symbolic=convert(fn.body,fn.params);
    const body=next?relocate(symbolic):symbolic;
    if(next)next.set(fn.name,{params:[...fn.params],parsed:copyParsed(fn.body),body,symbolic,
      dependencies,slots:bindings(dependencies),nodes:nodes-before});
    converted++;
    return body;
  }
  const ir = {
    schemaVersion: SCALAR_IR_VERSION,
    dialect: SCALAR_IR_DIALECT,
    integerModel: SCALAR_IR_INT_MODEL,
    functions: parsedFunctions.map(fn => ({
      name: fn.name,
      pub: fn.pub,
      params: [...fn.params],
      resultType: 'int',
      body: bodyFor(fn)
    }))
  };
  return {ir:validateScalarIR(ir),next,converted,reused,relocated};
}
// Internal adapter for parser-owned ASTs. No raw memo enters the public
// compiler API. Publish only after the caller has completed emission.
export class ScalarConversionSession {
  #memo=new Map();
  [SCALAR_CONVERSION_SNAPSHOT](entries){
    if(entries!==undefined){
      this.#memo=new Map(entries.map(([name,params,symbolic])=>[name,{params,symbolic,restored:true}]));
      return;
    }
    return [...this.#memo].map(([name,{params,symbolic}])=>[name,params,symbolic]);
  }
  prepare(parsedFunctions,cold=false){
    const result=convertScalarIR(parsedFunctions,cold?new Map():this.#memo);
    return {ir:result.ir,converted:result.converted,reused:result.reused,relocated:result.relocated,
      commit:()=>{this.#memo=result.next;}};
  }
}

// Validate and canonicalize all externally supplied IR before code generation.
// This is a format/type gate, NOT a sandbox for adversarial JS objects.
export function validateScalarIR(ir) {
  ir=snapshotIRData(ir,fail);
  record(ir, ['schemaVersion', 'dialect', 'integerModel', 'functions'], 'module');
  if (ir.schemaVersion !== SCALAR_IR_VERSION || ir.dialect !== SCALAR_IR_DIALECT ||
      ir.integerModel !== SCALAR_IR_INT_MODEL) fail('unsupported IR version/dialect/integer model');
  array(ir.functions, MAX_FN, 'functions');
  if (!ir.functions.length) fail('no functions');
  const seen = new Set();
  const headers = ir.functions.map(fn => {
    record(fn, ['name', 'pub', 'params', 'resultType', 'body'], 'function');
    const fnName = name(fn.name, 'function');
    if (seen.has(fnName)) fail('duplicate function ' + fnName);
    seen.add(fnName);
    if (typeof fn.pub !== 'boolean' || fn.resultType !== 'int') fail('invalid function signature');
    array(fn.params, MAX_PARAMS, 'parameters');
    const params = fn.params.map(p => name(p, 'parameter'));
    if (new Set(params).size !== params.length) fail('duplicate parameter');
    return {name: fnName, pub: fn.pub, params, resultType: 'int'};
  });
  let nodes = 0;
  const dependencies = headers.map(() => new Set());
  function checkExpr(expr, owner, depth = 0) {
    if (++nodes > MAX_NODES || depth > MAX_DEPTH) fail('expression limit exceeded');
    if (expr === null || typeof expr !== 'object' || Array.isArray(expr)) fail('invalid expression');
    const proto = Object.getPrototypeOf(expr);
    if (proto !== Object.prototype && proto !== null) fail('expression: non-plain object');
    const kind = Object.getOwnPropertyDescriptor(expr, 'kind');
    if (!kind || !Object.hasOwn(kind, 'value')) fail('expression: missing or accessor kind');
    switch (kind.value) {
      case 'int':
        record(expr, ['kind', 'value'], 'int');
        return {kind: 'int', value: integer(expr.value)};
      case 'param':
        record(expr, ['kind', 'index'], 'parameter reference');
        return {kind: 'param', index: index(expr.index, headers[owner].params.length, 'parameter')};
      case 'neg':
        record(expr, ['kind', 'inner'], 'negation');
        return {kind: 'neg', inner: checkExpr(expr.inner, owner, depth + 1)};
      case 'binary':
        record(expr, ['kind', 'op', 'left', 'right'], 'binary');
        if (!['+', '-', '*', '%', 'mod', '^'].includes(expr.op)) fail('unsupported binary operator');
        return {kind: 'binary', op: expr.op,
          left: checkExpr(expr.left, owner, depth + 1),
          right: checkExpr(expr.right, owner, depth + 1)};
      case 'entryProjection':
        record(expr, ['kind','field','first','second'], 'entry projection');
        if (expr.field!=='key'&&expr.field!=='value') fail('invalid entry projection field');
        return {kind:'entryProjection',field:expr.field,
          first:checkExpr(expr.first,owner,depth+1),
          second:checkExpr(expr.second,owner,depth+1)};
      case 'call': {
        record(expr, ['kind', 'target', 'args'], 'call');
        const target = index(expr.target, headers.length, 'function target');
        array(expr.args, MAX_PARAMS, 'call arguments');
        if (expr.args.length !== headers[target].params.length) fail('call arity mismatch');
        dependencies[owner].add(target);
        return {kind: 'call', target, args: expr.args.map(e => checkExpr(e, owner, depth + 1))};
      }
      default: fail('unsupported expression kind');
    }
  }
  const functions = headers.map((fn, i) => ({
    ...fn, body: checkExpr(ir.functions[i].body, i)
  }));
  // This subset has only eager return expressions, so any reachable call cycle
  // is unconditionally nonterminating. General Oreslang recursion is not banned.
  const state = new Uint8Array(functions.length);
  function visit(i) {
    if (state[i] === 1) fail('unconditional recursive call cycle at ' + functions[i].name);
    if (state[i] === 2) return;
    state[i] = 1;
    for (const j of dependencies[i]) visit(j);
    state[i] = 2;
  }
  functions.forEach((_, i) => visit(i));
  return {
    schemaVersion: SCALAR_IR_VERSION,
    dialect: SCALAR_IR_DIALECT,
    integerModel: SCALAR_IR_INT_MODEL,
    functions
  };
}

export function stringifyScalarIR(ir) {
  return JSON.stringify(validateScalarIR(ir));
}
