import test from 'node:test';
import assert from 'node:assert/strict';
import {compileProgramV2,compileToProgramIRV2,compileProgramIRV2} from '../src/program-v2.mjs';
import {validateProgramIRV2} from '../src/program-ir-v2.mjs';

const opts={stdout:true};
const upper=i=>String.fromCharCode(65+i);
const lower=i=>String.fromCharCode(97+i);
function source(depth, abrupt=false){
  const params=Array.from({length:depth},(_,i)=>'bool b'+i).join(',');
  const arm=i=>{
    const tail=i+1===depth
      ? 'return '+(abrupt?'fail()':'40')+';'
      : arm(i+1)+' return r'+(i+1)+'+1;';
    return 'val int r'+i+' = match b'+i+' over on true -> { defer stdio.stdout.write("'+upper(i)+'"); '+tail+
      ' } on false -> { defer stdio.stdout.write("'+lower(i)+'"); return '+(10+i)+'; } end;';
  };
  return (abrupt?'fnc fail(): int { throw new Error("failure"); } ':'')+
    'fnc choose('+params+'): int { '+arm(0)+' stdio.stdout.write("K"); return r0; } ';
}
async function load(src){
  const ir=compileToProgramIRV2(src,opts);
  const readmitted=validateProgramIRV2(JSON.parse(JSON.stringify(ir)),false,true);
  assert.deepEqual(readmitted,ir);
  const emitted=compileProgramIRV2(readmitted,opts);
  assert.equal(emitted,compileProgramV2(src,opts));
  return import('data:text/javascript;charset=utf-8,'+encodeURIComponent(emitted));
}
test('generated nested matches agree with independent selected-path cleanup oracle',async()=>{
  let cases=0;
  for(let depth=1;depth<=4;depth++){
    for(let mask=0;mask<(1<<depth);mask++){
      const flags=Array.from({length:depth},(_,i)=>Boolean(mask&(1<<i)));
      const firstFalse=flags.indexOf(false);
      const count=firstFalse<0?depth-1:firstFalse;
      const expected=BigInt(firstFalse<0?40+depth-1:10+2*firstFalse);
      const terminal=firstFalse<0?upper(depth-1):lower(firstFalse);
      const expectedTrace=terminal+Array.from({length:count},(_,i)=>upper(count-1-i)).join('')+'K';
      const ns=await load(source(depth)+'pub fnc main(): int { return choose('+flags.join(',')+'); }');
      for(let repeat=0;repeat<2;repeat++){
        let trace='';assert.equal(ns.main(s=>{trace+=s;}),expected,'depth '+depth+' mask '+mask);
        assert.equal(trace,expectedTrace,'depth '+depth+' mask '+mask);
      }
      cases++;
    }
  }
  assert.equal(cases,30);
});
test('generated exceptional match paths unwind exactly the selected scope stack',async()=>{
  for(let depth=1;depth<=4;depth++){
    const src=source(depth,true)+'pub fnc main(): int { try { return choose('+Array(depth).fill('true').join(',')+'); } catch (e) { stdio.stdout.write("C"); return 42; } }';
    const ns=await load(src);
    let trace='';
    assert.equal(ns.main(s=>{trace+=s;}),42n);
    assert.equal(trace,Array.from({length:depth},(_,i)=>upper(depth-1-i)).join('')+'C');
  }
});
