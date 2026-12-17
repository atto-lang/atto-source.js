// MODEL_ONLY: preserve the existing ten source mutations and twelve witnesses.
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {spawnSync} from 'node:child_process';
const MODEL = 'formal/CarrierStartupRollbackInduction.smt2';
const EXPECTED = [...Array(8).fill('unsat'), ...Array(8).fill('sat')];
const MUTANTS = [
 ['reserve_without_physical','(debt s) (+ (physical s) 1)))','(debt s) (physical s)))',[2]],
 ['launch_keeps_reservation','(u s) 0 (+ (l s) 1)','(u s) 1 (+ (l s) 1)',[2]],
 ['exit_keeps_latch','(- (debt s) 1) (- (physical s) 1)','(debt s) (- (physical s) 1)',[2]],
 ['rollback_keeps_physical','(- (physical s) (r s))))','(physical s)))',[2,7]],
 ['rollback_keeps_latch','(- (debt s) (+ (u s) (r s)))','(debt s)',[2,7]],
 ['publish_before_ready','(and (= (stage s) 1) (= (u s) 0) (= (r s) 0) (= t (publish s)))','(and (= (stage s) 1) (= t (publish s)))',[2]],
 ['admit_after_stop','(and (= (mode s) 0) (gate s)))','(gate s))',[4]],
 ['admit_before_ready','(and (= (mode s) 0) (gate s)))','(= (mode s) 0))',[3]],
 ['publish_with_unattempted','(and (= (stage s) 1) (= (u s) 0) (= (r s) 0) (= t (publish s)))','(and (= (stage s) 1) (= (r s) 0) (= t (publish s)))',[2]],
 ['publish_with_reserved','(and (= (stage s) 1) (= (u s) 0) (= (r s) 0) (= t (publish s)))','(and (= (stage s) 1) (= (u s) 0) (= t (publish s)))',[2]],
];
function transcript(p) {
    assert.equal(p.error, undefined, 'solver launch/deadline/output failure');
    assert.equal(p.signal, null, 'solver signal');
    assert.equal(p.status, 0, 'solver exit');
    assert.equal(p.stderr, '', 'solver stderr');
    assert.match(p.stdout, /^(?:(?:sat|unsat)\n){16}$/u);
    return p.stdout.slice(0,-1).split('\n');
}
function mutate(source, old, replacement, queries) {
    assert(old.length > 0 && old !== replacement);
    const i = source.indexOf(old);
    assert(i >= 0 && source.indexOf(old, i+1) === -1, 'nonunique literal mutation target');
    assert(queries.length > 0 && new Set(queries).size === queries.length);
    for (const q of queries) assert(Number.isInteger(q) && EXPECTED[q-1] === 'unsat');
    return source.slice(0,i) + replacement + source.slice(i+old.length);
}
function solve(input) {
    return transcript(spawnSync('z3',['-in','-smt2'],{input,encoding:'utf8',timeout:60000,maxBuffer:65536,killSignal:'SIGKILL'}));
}
const original = readFileSync(MODEL,'utf8');
const good = {error:undefined, signal:null,status:0,stderr:'',stdout:EXPECTED.join('\n')+'\n'};
let controls = 0;
for (const bad of [{status:1},{stderr:'warning'},{signal:'SIGTERM'},{error:new Error('deadline')},{stdout:good.stdout.slice(0,-1)},{stdout:good.stdout+'sat\n'},{stdout:good.stdout.replace('unsat','unknown')},{stdout:good.stdout.replace('unsat',' sat')},{stdout:good.stdout.replace('\n','\r\n')}]) {
    assert.throws(()=>transcript({...good,...bad})); controls++;
}
for (const args of [['abc','z','q',[1]],['abcabc','abc','q',[1]],['aaa','aa','q',[1]],['abc','abc','abc',[1]],['abc','abc','q',[0]],['abc','abc','q',[9]],['abc','abc','q',[1,1]]]) {
    assert.throws(()=>mutate(...args)); controls++;
}
assert.deepEqual(transcript(good),EXPECTED);
assert.deepEqual(solve(original),EXPECTED);
let witnesses=0;
for (const [name,old,replacement,queries] of MUTANTS) {
    const result=solve(mutate(original,old,replacement,queries));
    for (const q of queries) {assert.equal(result[q-1],'sat',`${name} query ${q}`); witnesses++;}
    console.log(`STARTUP_ROLLBACK_MUTANT_DETECTED ${name} queries=${queries.join(',')}`);
}
assert.equal(MUTANTS.length,10);assert.equal(witnesses,12);assert.equal(controls,16);
console.log('STARTUP_ROLLBACK_MUTATION_PASS 10 MUTANTS 12 TARGETED QUERIES 16 BASELINE ABSTRACT_ONLY');
console.log(`STARTUP_ROLLBACK_REPLAY_CONTROLS_PASS ${controls}`);
