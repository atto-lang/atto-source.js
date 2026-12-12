import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {isIdentifier,isIdentifierStart,isIdentifierPart,isXid17IdentifierCandidate,isRawXid17Start,isRawXid17Continue,XID17_TABLE_ID} from '../src/portable-unicode-identifier-v1.mjs';
import {compileProgramV2} from '../src/program-v2.mjs';

test('explicit XID candidate does not change legacy compiler admission',async()=>{
  for(const name of ['α','〇','𠮷','漢字','_a2']) {
    assert.ok(isIdentifier(name));
    assert.ok(isXid17IdentifierCandidate(name));
    const source='pub fnc main(): int { val '+name+' = 42; return '+name+'; }';
    const guest=await import('data:text/javascript,'+encodeURIComponent(compileProgramV2(source)));
    assert.equal(guest.main(),42n);
  }
  for(const name of ['こんにちは','안녕하세요','مرحبا','नमस्ते','cafe\u0301']) assert.ok(isXid17IdentifierCandidate(name));
  for(const name of ['😀','\u0301a','2a','a\u202e','\ud800','']) assert.equal(isXid17IdentifierCandidate(name),false);
  assert.equal(isIdentifier('こんにちは'),false);
  assert.throws(()=>compileProgramV2('pub fnc main():int { val こんにちは = 42; return こんにちは; }'));
  assert.equal(isXid17IdentifierCandidate('𠮷'.repeat(64)),true);
  assert.equal(isXid17IdentifierCandidate('𠮷'.repeat(65)),false);
});
test('legacy scalar helpers reject non-string coercion',()=>{
  for(const value of [null,undefined,1,['a'],{toString(){throw Error('coercion');}}]) {
    assert.equal(isIdentifierStart(value),false);
    assert.equal(isIdentifierPart(value),false);
  }
});
test('candidate property membership against pinned complete range oracle',()=>{
  const bytes=readFileSync(new URL('../tests/fixtures/xid-ranges-17.0.0.json',import.meta.url));
  const hash=createHash('sha1').update('blob '+bytes.length+'\0').update(bytes).digest('hex');
  assert.equal(XID17_TABLE_ID,'17.0.0:'+hash);
  assert.equal(hash,'e59b26ad07affc722d8eee352ce7aad93f420719');
  const data=JSON.parse(bytes);
  for(const [name,fn] of [['XID_Start',isRawXid17Start],['XID_Continue',isRawXid17Continue]]) {
    const oracle=new Uint8Array(0x110000);
    for(const [a,b] of data.properties[name])oracle.fill(1,a,b+1);
    for(let cp=0;cp<oracle.length;cp++)assert.equal(fn(cp),!!oracle[cp]);
    for(const invalid of [-1,0x110000,NaN,Infinity,1.5,'65',null,0xd800,0xdfff])assert.equal(fn(invalid),false);
  }
});
