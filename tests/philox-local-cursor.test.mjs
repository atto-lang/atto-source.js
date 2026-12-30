import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {compileProgramV2} from '../src/program-v2.mjs';
test('compiled Atto explicit local cursor checks normal, carry and terminal sequences',async()=>{
 const source=readFileSync(new URL('./fixtures/philox-local-cursor-unrolled.atto',import.meta.url),'utf8');
 const esm=compileProgramV2(source);
 assert.equal(typeof esm,'string');
 const guest=await import('data:text/javascript;base64,'+Buffer.from(esm).toString('base64'));
 assert.equal(guest.main(),42n);
 console.log('PHILOX_EXPLICIT_CURSOR_GUEST_PASS words=23 sequences=3');
});

test('closed state loop continues to reject helper calls without an admitted profile',()=>{
 const source=readFileSync(new URL('./fixtures/philox-local-cursor.atto',import.meta.url),'utf8');
 assert.throws(()=>compileProgramV2(source),/state loop operand outside closed scalar profile/);
 console.log('PHILOX_CLOSED_LOOP_HELPER_REJECTED');
});
