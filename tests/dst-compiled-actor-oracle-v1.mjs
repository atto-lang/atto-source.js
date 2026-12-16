// Test-only process oracle. No user-facing CLI or production capability.
// Fresh guest execution AND independent exact replay before emitting evidence.
import {createHash} from 'node:crypto';
import {pathToFileURL} from 'node:url';
import {run,A,B,C} from './dst-compiled-actor-replay-v1.mjs';
export async function observe(choices,faulty){
  let trace;
  try{trace=await run({choices,faulty});}
  catch(e){
    if(['choice not enabled','incomplete drain','extra steps after panic'].includes(e?.message))return 'INCONCLUSIVE';
    throw e;
  }
  await run({choices,faulty,replay:trace});
  const identity=trace.identity.source+'|'+trace.identity.module;
  if(trace.terminal==='drained')return 'VERIFIED_PASS|'+identity;
  if(trace.terminal!=='guest-panic')throw Error('unknown terminal');
  const witness=createHash('sha256').update(JSON.stringify(trace.decisions.at(-1).observation)).digest('hex');
  return 'VERIFIED_FAILURE|'+identity+'|'+witness;
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
  const [mode,...letters]=process.argv.slice(2);
  const map={A,B,C};
  if(!['faulty','repaired'].includes(mode)||letters.length>4||letters.some(x=>!Object.hasOwn(map,x)))
    throw Error('invalid test oracle arguments');
  console.log(await observe(letters.map(x=>map[x]),mode==='faulty'));
}
