// Experimental host adapter. The compiler supplies a closed, required scalar schema.
import {inspectSchemaBody} from './compiler.mjs';

function requireThat(ok, code) {
  if (!ok) throw new Error(code);
}
const bounded = (n, max) => Number.isSafeInteger(n) && n > 0 && n <= max;
const bytes = s => new TextEncoder().encode(s).length;

const plans = new WeakSet();
export function buildPlan(source, identity, template, slots, effects) {
  const {ir, canonical} = inspectSchemaBody(source, identity);
  const fields = ir.objects[0].fields;
  requireThat(fields.length && fields.length <= 32 &&
    fields.every(f => f.required && !f.nullable && f.type !== 'bytes'), 'schema');
  requireThat(effects.suspends === true && effects.inference === true && !effects.pure, 'effect');
  requireThat(typeof template === 'string' && template.length <= 4096, 'template');
  const parts = template.split(/(\{[a-z][a-z0-9_]*\})/);
  const names = parts.filter((_, i) => i%2).map(p => p.slice(1,-1));
  requireThat(parts.every((p,i) => i%2 || !/[{}]/.test(p)) &&
    names.every(k => Object.hasOwn(slots,k) && slots[k] === 'string') &&
    Object.keys(slots).every(k => names.includes(k)), 'slot');
  const network = effects.network === true;
  function render(input) {
    requireThat(Object.keys(input).length === new Set(names).size, 'input');
    let out = '';
    for (const [i,p] of parts.entries()) {
      const k = p.slice(1,-1);
      if (i%2) requireThat(Object.hasOwn(input,k) && typeof input[k] === 'string' &&
        input[k].length <= 4096 && input[k].isWellFormed(), 'input');
      out += i%2 ? JSON.stringify(input[k]) : p;
      requireThat(out.length <= 8192,'prompt_limit');
    }
    requireThat(bytes(out)<=8192,'prompt_limit');
    return out;
  }
  const plan = Object.freeze({canonical, fields:Object.freeze(fields.map(Object.freeze)), render, network});
  plans.add(plan);
  return plan;
}

// Rescan a bounded prefix. Only publish delimited fields. Final commit requires EOF.
function parse(plan, text, eof, recover) {
  let pos = 0;
  const data = Object.create(null);
  const ws = () => { while (pos < text.length && /[ \t\n\r]/.test(text[pos])) pos++; };
  function take(c) { ws(); if (text[pos] !== c) return false; pos++; return true; }
  function scalar() {
    ws();
    const start = pos;
    if (text[pos] === '"') {
      pos++;
      while (pos < text.length) {
        const c = text[pos++];
        if (c === '"') {
          let s;
          try { s = JSON.parse(text.slice(start,pos)); } catch { throw Error('syntax'); }
          requireThat(s.isWellFormed(),'unicode');
          return s;
        }
        if (c === '\\') pos++;
      }
      throw Error('incomplete');
    }
    while (pos < text.length && !/[,} \t\n\r]/.test(text[pos])) pos++;
    const s = text.slice(start,pos);
    if (s === 'true' || s === 'false') return s === 'true';
    requireThat(/^-?(0|[1-9][0-9]*)$/.test(s) && s.length<=20,'scalar');
    const n = BigInt(s);
    requireThat(BigInt.asIntN(64,n) === n,'range');
    return n;
  }
  let repaired = false;
  try {
    requireThat(take('{'),'syntax');
    for (;;) {
      ws();
      requireThat(text[pos] === '"','key');
      const k = scalar();
      const f = plan.fields.find(x => x.name === k);
      requireThat(f && !Object.hasOwn(data,k) && take(':'),'field');
      const value = scalar();
      requireThat(typeof value === ({i64:'bigint',bool:'boolean',string:'string'})[f.type],'type');
      ws();
      requireThat(text[pos] === ',' || text[pos] === '}', 'delimiter');
      data[k] = value;
      if (take('}')) break;
      pos++;
      if (recover && take('}')) { repaired = true; break; }
    }
    ws();
    requireThat(pos === text.length && Object.keys(data).length === plan.fields.length,'shape');
  } catch (e) { if (eof) throw e; }
  return Object.freeze({value:Object.freeze(data),repaired});
}

const predictions = new WeakMap(), validated = new WeakMap();
export function validate(result, policy) {
  requireThat(predictions.has(result) && policy(result.value) === true,'predicate');
  const token = Object.freeze({value:result.value, schema:result.schema});
  validated.set(token,{policy,plan:predictions.get(result)});
  return token;
}

// One instance per trusted tool and tenant. Callers hold the grant by identity.
export function tool(plan, grant, policy, execute, capacity=64) {
  requireThat(plans.has(plan) && grant && typeof grant === 'object' && bounded(capacity,1024),'grant');
  const receipts = new Map();
  return async (authority, key, token) => {
    requireThat(authority === grant && grant.live === true && validated.has(token) &&
      validated.get(token).policy === policy && validated.get(token).plan === plan && token.schema === plan.canonical && typeof key === 'string' && bounded(key.length,128),'denied');
    if (receipts.has(key)) {
      const r = receipts.get(key);
      requireThat(r.token === token && r.done,'uncertain_or_conflict');
      return r.value;
    }
    requireThat(receipts.size < capacity,'capacity');
    const r = {token,done:false};
    receipts.set(key,r);
    r.value = await execute(token.value);
    r.done = true;
    return r.value;
  };
}

export async function infer(plan, input, providers, {
  signal, timeout=1000, limit=4096, chunks=64, attempts=1, recover=false,
  partial=()=>{}
}={}) {
  requireThat(plans.has(plan), 'plan');
  requireThat(bounded(timeout,60000) && bounded(limit,16384) && bounded(chunks,128) &&
    bounded(attempts,8) && Array.isArray(providers) && providers.length >= attempts &&
    typeof recover === 'boolean','budget');
  const end = performance.now()+timeout;
  const controller = new AbortController();
  const stop = () => controller.abort(Error('cancelled'));
  signal?.addEventListener('abort',stop,{once:true});
  if (signal?.aborted) stop();
  const timer = setTimeout(()=>controller.abort(Error('deadline')),timeout);
  const active = controller.signal;
  function check() {
    active.throwIfAborted();
    requireThat(performance.now()<end,'deadline');
  }
  async function wait(op) {
    check();
    let reject;
    const aborted = new Promise((_,r)=>{ reject=()=>r(active.reason); });
    active.addEventListener('abort',reject,{once:true});
    try {
      const result = await Promise.race([op(),aborted]);
      check();
      return result;
    } finally { active.removeEventListener('abort',reject); }
  }
  let used=0, count=0;
  try {
    check();
    const prompt = plan.render(input);
    for (let i=0;i<attempts;i++) {
      check();
      const p = providers[i];
      requireThat(p.local === true || (p.local === false && plan.network),'network');
      requireThat(used < limit && count < chunks,'budget');
      let stream;
      try {
        stream = p.open(prompt,active);
        let text='';
        for (;;) {
          const event = await wait(()=>stream.next());
          if (event.done) {
            const parsed = parse(plan,text,true,recover);
            check();
            const result=Object.freeze({...parsed,schema:plan.canonical,attempt:i+1,used,count});
            predictions.set(result,plan);
            return result;
          }
          const s=event.value;
          requireThat(typeof s==='string' && s.isWellFormed() && bounded(s.length,limit-used) &&
            ++count<=chunks && (used+=bytes(s))<=limit,'budget');
          text+=s;
          const {value}=parse(plan,text,false,recover);
          await wait(()=>partial(Object.freeze({attempt:i+1,revision:count,value})));
        }
      } catch (e) {
        check();
        if (e !== retryable || i+1===attempts) throw e;
      } finally { stream?.close(); } // adapter contract requires synchronous release
    }
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort',stop);
    controller.abort();
  }
}
export const retryable = Symbol('transient transport failure');
