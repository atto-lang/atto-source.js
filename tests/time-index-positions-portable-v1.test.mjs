import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {compileProgramV2,compileToProgramIRV2,compileProgramIRV2} from '../src/program-v2.mjs';
test('canonical 45-case position fixture executes generated ESM',async()=>{
 const parts=['kernels.atto','main-suffix.atto'].map(p=>readFileSync(new URL('./fixtures/time-index-positions-guest-v1/'+p,import.meta.url)));
 const pins=["34af7e95f62fb5f8ccb8c764858e6e81b9980a1f","4a7f58b4c656b5d142b7b6e5dd51d99a8257f8c0"];
 for(let i=0;i<2;i++)assert.equal(createHash('sha1').update('blob '+parts[i].length+'\0').update(parts[i]).digest('hex'),pins[i]);
 const src=Buffer.concat(parts).toString('utf8');const code=compileProgramIRV2(compileToProgramIRV2(src));assert.equal(code,compileProgramV2(src));
 const guest=await import('data:text/javascript;base64,'+Buffer.from(code).toString('base64'));assert.equal(guest.main(),100n);
 console.log('TEMPORAL_POSITION_PORTABLE_JS_PASS cases=45');
});
