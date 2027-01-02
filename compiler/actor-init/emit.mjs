import { memorySlot } from '../../src/actor-memory-group.mjs';
import { startup } from './frontend.mjs';

// Emit standalone trusted ESM. One private linear-memory slot per incarnation.
export function emit(p) {
  if (p.isolated) throw Error('E_UNSUPPORTED: isoactor scheduling');
  const expr = startup(
    p,
    (i) => 'slotIn[' + i + ']',
    (op, a, b) => 'checked(' + a + op + '(' + b + '))',
  );
  const out = [
    'function checked(n){if(BigInt.asIntN(64,n)!==n)throw Error("E_OVERFLOW");return n;}',
    'function spawn(slotIn){',
    p.guard
      ? 'if(slotIn[' + p.guard.slot + ']===' + p.guard.excluded + 'n)throw Error("E_INIT_FAILURE");'
      : '',
    memorySlot(expr),
    'slotIn=null;',
    'let alive=true;',
    'return mail=>{if(!alive)throw Error("E_RETIRED");',
    p.counter
      ? 'try{if(mail===0n)throw Error("E_DIV_ZERO");slot.value=checked(slot.value+mail);}catch(e){alive=false;throw e;}'
      : 'alive=false;',
    'return slot.value;};}',
    'export function run(write){',
  ];
  for (const [i, { args }] of p.instances.entries()) {
    out.push('const s' + i + '=[];');
    for (const a of args) {
      out.push('s' + i + '[' + a.slot + ']=' + a.value + 'n;');
      if (a.trace) out.push('write(String(s' + i + '[' + a.slot + ']));');
    }
    if (p.counter) out.push('let starts=0;return ()=>{if(starts++>16){s0.length=0;throw Error("E_RESTART_LIMIT");}return spawn(s0.slice());};');
    else out.push('const a' + i + '=spawn(s' + i + ');s' + i + '.length=0;');
  }
  if (!p.counter) {
    out.push('const outputs=[' + p.instances.map((_, i) => 'a' + i + '()').join(',') + '];');
    for (const w of p.writes)
      out.push('write(' + (typeof w === 'string' ? JSON.stringify(w) : 'String(outputs[' + w + '])') + ');');
  }
  out.push('}');
  return out.join('\n');
}
