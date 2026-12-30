import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {CheckedSourceOccurrence as Source} from '../src/checked-source-occurrence.node.mjs';
test('source identity parity, UTF-8 boundaries and disjoint census',()=>{
  const payload='select id from a',bytes=Buffer.from('é\nsql<>"'+payload+'"\nsql<>"'+payload+'"');
  const src=new Source('demo','src/main.atto',bytes),a={start:3,end:26,payload},b={start:27,end:50,payload};
  const ids=['0be0144c05ddb684a6d610e7b326c1883192e5a6b96567eeeed4eb1e2f7d35ae','a7ce66a7385427811e319a6bc50dfd712a5f82620db0ac88f4db2c958a2d7d09'];
  if(process.env.ATTO_JAVA_OCCURRENCES)assert.deepEqual(readFileSync(process.env.ATTO_JAVA_OCCURRENCES,'ascii').split('\n').slice(0,2),ids);
  const expected=ids.map(id=>({id,payload}));
  assert.deepEqual(src.census([a,b]),expected);assert.deepEqual(src.census([b,a]),expected);
  assert.notEqual(src.identity(3,26),new Source('other','src/main.atto',bytes).identity(3,26));
  assert.notEqual(src.identity(3,26),new Source('demo','src/other.atto',bytes).identity(3,26));
  bytes[2]=32;assert.notEqual(src.identity(3,26),new Source('demo','src/main.atto',bytes).identity(3,26));
  assert.deepEqual(src.census([a,b]),expected);
  for(const path of ['../a','/a','a//b','a/./b','a/../b','a\\b','a\nb','a\n'])assert.throws(()=>new Source('demo',path,bytes),TypeError);
  for(const [start,end] of [[-1,1],[0,1],[1,3],[3,3],[0,51],[4,2],[0.1,3],[0,NaN]])assert.throws(()=>src.identity(start,end),TypeError);
  assert.throws(()=>src.census([a,a]),TypeError);assert.throws(()=>src.census([a,{start:25,end:27,payload}]),TypeError);
  assert.throws(()=>new Source('demo','src/main.atto',Buffer.from([255])),TypeError);
  assert.throws(()=>src.census([null]),TypeError);
  let cases=0;
  for(let start=0;start<=50;start++)for(let end=0;end<=50;end++) {
    if(start<end && start!==1 && end!==1)assert.match(src.identity(start,end),/^[0-9a-f]{64}$/);
    else assert.throws(()=>src.identity(start,end),TypeError);
    cases++;
  }
  console.log(`${cases} byte-span comparisons, Java known answers, 20 negative controls`);
});
