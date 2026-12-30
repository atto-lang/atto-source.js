// Build-time only. RIR1 is the proof boundary, not Atto source.
import { openSync, readSync, closeSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

const dual = {a:'s', s:'a', x:'x', w:'w'};
export function lowerRir1(bytes) {
  if (!Buffer.isBuffer(bytes) || bytes.length < 9 || bytes.length > 1029 ||
      !bytes.subarray(0,5).equals(Buffer.from('RIR1\n')) || bytes.length % 4 !== 1)
    throw new TypeError('RIR1 framing or budget');
  const steps = [];
  for (let i=5; i<bytes.length; i+=4) {
    const row = bytes.toString('latin1', i, i+4);
    if (!/^[asxw][0-3][0-3]\n$/.test(row) || row[1] === row[2])
      throw new TypeError('RIR1 opcode or alias');
    steps.push(row);
  }
  const backward = steps.slice().reverse().map(r => dual[r[0]] + r.slice(1));
  return {certificate: 'INV1\n' + backward.join(''),
          module: emit('forward',steps) + emit('inverse',backward)};
}

function emit(name, steps) {
  const lines = steps.map(([op,i,j]) => {
    const a = 'r['+i+']', b = 'r['+j+']';
    if (op === 'w') return '{const t='+a+';'+a+'='+b+';'+b+'=t;}';
    return a+'=BigInt.asUintN(64,'+a+({a:'+',s:'-',x:'^'})[op]+b+');';
  });
  return 'export function '+name+'(r){\n'+lines.join('\n')+'\n}\n';
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const input=Buffer.alloc(1030);
  const fd=openSync(process.argv[2],'r');
  let size=0, count;
  try {
    while(size<input.length && (count=readSync(fd,input,size,input.length-size,null))) size+=count;
  } finally { closeSync(fd); }
  const result=lowerRir1(input.subarray(0,size));
  if (!['module','certificate'].includes(process.argv[3])) throw Error('select module or certificate');
  process.stdout.write(result[process.argv[3]]);
}
