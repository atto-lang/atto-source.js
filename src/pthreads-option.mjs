// `--pthreads=N`: how many threads the compiler itself may use, 1 to 256, with
// 4 as the default. The output is the same for every N. This compiler does all
// its work on one thread, so it is within every limit. It still refuses a bad
// count, so a command line means the same for every Atto compiler.
import {writeSync} from 'node:fs';

export const DEFAULT_PTHREADS=4;
export const MAX_PTHREADS=256;

// Returns the limit and the other arguments. An option after `--` is not ours.
export function takePthreads(args) {
  const end=args.indexOf('--');
  const ours=(arg,index)=>(end<0||index<end)&&/^--pthreads(?:=|$)/.test(arg);
  const found=args.filter(ours),rest=args.filter((arg,index)=>!ours(arg,index));
  if(found.length>1)throw Error('E_PTHREADS: --pthreads was given more than once');
  if(found.length===0)return {threads:DEFAULT_PTHREADS,rest};
  const value=/^--pthreads=([1-9][0-9]{0,2})$/.exec(found[0]);
  if(!value||value[0]!==found[0]||Number(value[1])>MAX_PTHREADS)
    throw Error(`E_PTHREADS: expected --pthreads=N with N from 1 to ${MAX_PTHREADS}`);
  return {threads:Number(value[1]),rest};
}

// The arguments of this process without the option. Exits with 2 if it is bad.
export function argumentsWithoutPthreads() {
  try {
    return takePthreads(process.argv.slice(2)).rest;
  } catch(error) {
    writeSync(2,`${error.message}\n`);
    process.exit(2);
  }
}
