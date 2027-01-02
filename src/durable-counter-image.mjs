// Closed Counter profile. The v1 transition still owns all arithmetic.
// An optional trailing, constant-initialized limit is carried unchanged.
import {compile_durable_counter_actor_v1, compile_durable_scalar_codec_v1} from './transpile-worker.mjs';

export function compile_durable_counter_image(source) {
  const deny = () => { throw new Error('E_COUNTER_IMAGE'); };
  if (typeof source !== 'string' || source.length > 4096 ||
      /[^\x20-\x7e\t\r\n]/.test(source)) deny();
  const match = /^\s*(define\s+durable\s+actor\s+Counter\s+as\s+state\s*\{\s*let\s+int\s+count\s*([=:])\s*0\s*;)\s*(let\s+int\s+limit\s*\2\s*1000\s*;)?\s*\}\s*(receive\b[^{}]*\{[^{}]*(?:\{[^{}]*\}[^{}]*)?\})\s*end\s*$/.exec(source);
  if (!match || /\/|#|["'\x60]/.test(source)) deny();
  const [,prefix,,extra='',receive] = match;
  const transition = compile_durable_counter_actor_v1(prefix+' } '+receive+' end');
  const codec = compile_durable_scalar_codec_v1(prefix+' '+extra+' } end');
  const fields = extra ? ['count','limit'] : ['count'];
  // No verbatim source injected. Keep the old single-field descriptor private.
  const body = transition.module_source.replace('export function atto_durable_state_v1','function atto_durable_state_v1');
  if (body === transition.module_source) deny();
  const module_source = codec.module_source + '\n' + body + `
export function apply_counter(snapshot, delta) {
  const fields = atto_decode_state_v1(snapshot);
  const value = atto_durable_transition_v1(fields[0],1n,delta);
  if (value < 0n) throw new RangeError('E_COUNTER_DELTA');
  fields[0] = value;
  return atto_encode_state_v1(...fields);
}
`;
  return {backend:'js', guest_abi:'atto.js.durable.counter-image.v1',
    actor:'Counter', fields, schema_id:codec.schema_id, module_source};
}
