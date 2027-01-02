// Node build-time API. The generated ES module has no compiler dependency.
import {spawnSync} from 'node:child_process';
import {isAbsolute} from 'node:path';

function lower(text) {
  const [version, count, ...ops] = text.slice(0, -1).split(' ');
  if (!text.endsWith('\n') || version !== 'atto.scalar.projection.v1' ||
      !/^[1-4]$/.test(count) || ops.length > 127) throw Error('invalid projection header');
  const args = Array.from({length:Number(count)}, (_, i) => 'p'+i);
  const stack = [];
  for (const op of ops) {
    if (!/^[pz][0-3]$/.test(op) || Number(op[1]) >= args.length)
      throw Error('invalid projection slot');
    const name = args[op[1]];
    if (op[0] === 'p') stack.push(name);
    else {
      if (stack.length < 2) throw Error('invalid projection operands');
      const other = stack.pop();
      stack.push('('+name+' === 0n ? '+stack.pop()+' : '+other+')');
    }
  }
  if (stack.length !== 1) throw Error('invalid projection result');
  const checks = args.map(name =>
    "typeof "+name+" !== 'bigint' || "+name+" < -9223372036854775808n || "+name+" > 9223372036854775807n");
  return 'export function entry('+args.join(', ')+') {\n'+
    '  if (arguments.length !== '+count+' || '+checks.join(' || ')+') throw new TypeError("expected signed i64 arguments");\n'+
    '  return '+stack[0]+';\n}\n';
}

// frontend is a trusted build setting, never supplied by the guest.
export function compileMachineV1(source, frontend) {
  if (!isAbsolute(frontend)) throw TypeError('absolute frontend path required');
  if (typeof source !== 'string' || source.length > 65536 || /[^\t\r\n -~]/.test(source))
    throw TypeError('expected ASCII machine source up to 64 KiB');
  const r = spawnSync(frontend, ['projection'], {
    input:source, encoding:'utf8', maxBuffer:4096, timeout:10000, killSignal:'SIGKILL'
  });
  if (r.error) throw r.error;
  if (r.status === 1 && !r.stdout && /^E_SM_[A-Z0-9_]+ at byte [0-9]+\n$/.test(r.stderr))
    throw new SyntaxError(r.stderr.trimEnd());
  if (r.status !== 0 || r.stderr) throw Error('machine frontend failure');
  return lower(r.stdout);
}
