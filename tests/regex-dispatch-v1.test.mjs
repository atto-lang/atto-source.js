import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {compileProgramV2,compileToProgramIRV2,compileProgramIRV2} from '../src/program-v2.mjs';
import {compilePattern} from '../src/text-pattern-v1.mjs';
import {regexDispatch} from '../src/regex-dispatch-v1.mjs';

const fixture=readFileSync(new URL('./fixtures/regex-pattern.atto',import.meta.url),'utf8');
const load=esm=>import('data:text/javascript,'+encodeURIComponent(esm));
function guest(pattern,input,arms='regex! a -> 1, _ -> 0',first=false){
  return 'const Regex a = Regex('+JSON.stringify(pattern)+'); const Regex b = Regex("[0-9]+"); '+
    'define pub fnc f(): int { return match<int> '+(first?'first ':'')+JSON.stringify(input)+' over '+arms+' end; }';
}
test('real mixed descriptors execute from source and serialized IR',async()=>{
  const esm=compileProgramV2(fixture);
  assert.doesNotMatch(esm,/RegExp|\[0-9\]|compilePattern/);
  assert.equal(compileProgramIRV2(JSON.parse(JSON.stringify(compileToProgramIRV2(fixture)))),esm);
  const m=await load(esm);
  for(let n=-250n;n<=250n;n++)assert.equal(m.classify(n),n<0n?7n:42n);
});
test('full-string scalar semantics and empty acceptance',async()=>{
  for(const [p,s,v] of [['(a*)+','aaa',1n],['a|ab','ab',1n],['a+?','aaa',1n],['a','ba',0n],['a*','',1n],
    ['[😀-🙏]+','😀🙏',1n],['.','😀',1n],['é','é',0n],['\\d+','123',1n],['\\s','\u00a0',1n]]){
    assert.equal((await load(compileProgramV2(guest(p,s)))).f(),v);
  }
});
test('overlap witness, first priority, shadow and lazy unselected arm',async()=>{
  const arms='regex! a -> 4, regex! b -> 8, _ -> Integer.div_trunc(1, 0)';
  assert.throws(()=>compileProgramV2(guest('[0-9]{3}','123',arms)),/E_REGEX_OVERLAP.*"000"/);
  for(const s of ['123','1234'])assert.equal((await load(compileProgramV2(guest('[0-9]{3}',s,arms,true)))).f(),s==='123'?4n:8n);
  assert.throws(()=>compileProgramV2(guest('[0-9]{3}','123','regex! b -> 1, regex! a -> 2, _ -> 3',true)),/E_REGEX_UNREACHABLE/);
});
test('universal language and uncovered empty word',async()=>{
  const all='[\\s\\S]*';
  assert.equal((await load(compileProgramV2(guest(all,'😀','regex! a -> 1')))).f(),1n);
  assert.throws(()=>compileProgramV2(guest(all,'x')),/E_REGEX_UNREACHABLE/);
  assert.throws(()=>compileProgramV2(guest('a+','a','regex! a -> 1')),/E_REGEX_COVERAGE.*""/);
});
test('invalid source has no artifact',()=>{
  for(const s of [fixture.replace('ps[2]','ps[3]'),fixture.replace('regex! digits','regex!digits'),
    fixture.replace('regex! digits','regex ! digits'),fixture.replace('regex! digits','regex! p'),
    fixture.replace('match<int> s','match<int> n'),fixture.replace('int n','int digits'),
    ...['a**','a+++','a???','a{1}*','a}','[','(?=x)','(x)\\1','^a','(?:a{0}){999}{999}'].map(p=>guest(p,'x'))])
    assert.throws(()=>compileProgramV2(s),undefined,s);
  assert.throws(()=>compileProgramV2(guest('[ab]*a[ab]{10}','a')),/E_REGEX_PROOF_BUDGET/);
});
test('supplied IR must prove its patterns again',()=>{
  for(const change of [m=>m.first=1,m=>m.arms[0].value='[',m=>m.arms[0].value='\ud800',
    m=>m.arms[1].value='a',m=>m.subject={kind:'int',value:'1'},m=>m.rows=[]]){
    const ir=JSON.parse(JSON.stringify(compileToProgramIRV2(guest('a','a'))));
    change(ir.functions[0].body);
    assert.throws(()=>compileProgramIRV2(ir));
  }
});
test('DFA differential against fullMatch on 780 pattern/input pairs',()=>{
  const words=[''];
  for(let n=0;n<3;n++)for(const w of words.filter(w=>Array.from(w).length===n))
    for(const c of ['a','b','😀','\n','0'])words.push(w+c);
  for(const src of ['(a|ab)*','[a-b]{1,2}','[^😀]+','a*?b?','(a|b|😀)+']){
    const vm=compilePattern(src);
    const t=regexDispatch([src],false,true,assert.fail);
    for(const word of words){
      let q=0;
      for(const c of word)q=t.rows[q][t.cuts.findLastIndex(v=>v<=c.codePointAt(0))];
      assert.equal(t.winners[q]===0,!!vm.fullMatch(word),src+': '+word);
    }
  }
});

import {regexLanguage} from '../src/regex-dispatch-v1.mjs';
test('algebra computes inclusion, overlap, equivalence and complement witnesses',()=>{
  const query=(a,b,op)=>regexLanguage(a,b,op,assert.fail);
  assert.equal(query('[0-9]{3}','[0-9]+','difference').witness,null);
  assert.equal(query('[0-9]+','[0-9]{3}','difference').witness,'0');
  assert.equal(query('a|ab','ab?','symmetricDifference').witness,null);
  assert.equal(query('a*','b*','intersection').witness,'');
  assert.equal(query('a*','','complement').witness,'\0');
  for(const [op,predicate] of [
    ['union',(a,b)=>a||b],['intersection',(a,b)=>a&&b],
    ['difference',(a,b)=>a&&!b],['complement',a=>!a],['symmetricDifference',(a,b)=>a!==b]
  ]){
    const table=query('a*','a|ab',op);
    for(const s of ['','a','b','aa','ab','😀']){
      let q=0;
      for(const c of s)q=table.rows[q][table.cuts.findLastIndex(v=>v<=c.codePointAt(0))];
      assert.equal(table.accept[q],predicate(/^a*$/.test(s),s==='a'||s==='ab'));
    }
  }
});
test('quoted regex does not silently erase unescaped backslashes',()=>{
  assert.throws(()=>compileProgramV2(fixture.replace('[0-9]+','\\d+')),/E_REGEX_ESCAPE/);
});

test('private Pattern parameters and results specialize before dispatch',async()=>{
  const projected=fixture.replace('define pub fnc',
    'define fnc pick_pattern(Pattern left, Pattern right): Pattern { return right; }\n'+
    'define fnc keep_pattern(Pattern item): Pattern { return item; }\ndefine pub fnc')
    .replace('ps[2] ->','pick_pattern(ps[1], keep_pattern(ps[2])) ->')
    .replace('p ->','keep_pattern(p) ->');
  const badCalls=[
    projected.replace('ps[1]', 'ps[3]'),
    projected.replace('ps[1]', 'regex! missing'),
    projected.replace('ps[1], ', ''),
    projected.replace('keep_pattern(p)', 'keep_pattern(p, p)'),
    projected.replace('return right;', 'return missing;'),
    projected.replace('Pattern left', 'Pattern right'),
    projected.replace('return right;', 'return left;'),
    projected.replace('keep_pattern(p)', 'keep_pattern('.repeat(34)+'p'+')'.repeat(34)),
    projected.replace('keep_pattern(p)', 'keep_pattern(ps[2])')
  ];
  assert.equal(compileProgramV2(projected),compileProgramV2(fixture));
  const m=await load(compileProgramV2(projected));
  for(const n of [-1n,0n,42n])assert.equal(m.classify(n),n<0n?7n:42n);
  for(const source of badCalls)assert.throws(()=>compileProgramV2(source),undefined,source);
});
