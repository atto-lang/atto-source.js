import {createHash} from 'node:crypto';
import assert from 'node:assert/strict';
import {validateCheckedExitMirV1 as validate} from '../src/checked-exit-mir-v1.mjs';
// Same ordered two-node domain as Java CbcCheckedExitParityProbe.
const channels=['NORMAL','THROW','RAISE','CANCEL','PANIC'];
const events=['KEEP','THROW','RAISE','CANCEL','PANIC','HANDLE_THROW','HANDLE_RAISE'];
const exits=['NONE','RETURN','CANCELLED','PANICKED'];
const operations=[[],[['ACQUIRE',0]],[['USE',0]],[['CONSUME',0]],[['ACQUIRE',0],['CONSUME',0]]];
let bits='',admitted=0;
for(const c of channels)for(const a of operations)for(const b of operations)for(const e of events)for(const x of exits)for(const back of [null,...events]){
  const g={resources:1,entry:0,nodes:[{channel:'NORMAL',ops:a,edges:[[1,e]],exit:'NONE'},{channel:c,ops:b,edges:back===null?[]:[[0,back]],exit:x}]};
  let ok;try{validate(JSON.stringify(g));ok=true;}catch{ok=false;}
  bits+=ok?'1':'0';if(ok)admitted++;
}
const digest=createHash('sha256').update(bits,'ascii').digest('hex');
assert.equal(bits.length,28000);assert.equal(admitted,30);assert.equal(digest,'bbccbe9e546e3763d12db3064fc85172f0bdab75168f6167ebfc91ff51a162b0');
console.log('CBC_CHECKED_EXIT_PARITY '+bits.length+' '+admitted+' '+digest);
if(process.argv.includes('--bits'))console.log(bits);
