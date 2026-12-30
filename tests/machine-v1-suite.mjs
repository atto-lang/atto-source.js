import {compileMachineV1} from '@atto-lang/source-js/machine-v1.node';
import {readFileSync} from 'node:fs';
import assert from 'node:assert/strict';
const [rows,positive,negative]=JSON.parse(readFileSync(0));
const emit=s=>compileMachineV1(s,process.argv[2]);
for(const [s,answers] of positive){
 const {entry}=await import('data:text/javascript,'+encodeURIComponent(emit(s)));
 assert.deepEqual(rows.map(r=>entry(...r.map(BigInt)).toString()),answers);
}
for (const [s,d] of negative) assert.throws(()=>emit(s),e=>e instanceof SyntaxError && new RegExp('^E_SM_'+d+' at byte [0-9]+$').test(e.message) && +e.message.split(' ').at(-1)<=s.length);
console.log(positive.length*rows.length,negative.length);
