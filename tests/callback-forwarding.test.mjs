import {test} from 'node:test';
import assert from 'node:assert/strict';
import {compileProgramV2,ProgramCompileError} from '../src/program-v2.mjs';

const source=`
fnc pass_on(@optional Fnc<int,int> op, int v): int {return leaf(op,v);}
fnc leaf(@once Fnc<int,int> work, int x): int {if x < 0 {return work(3);} return work(x);}
fnc decrease(int a): int {return a-6;}
pub fnc main(): int {return pass_on(decrease::ref,17);}
`;
function reject(src,code) {
  assert.throws(()=>compileProgramV2(src),e=>e instanceof ProgramCompileError&&e.code===code);
}
test('verify dead paths, respect zero threshold and preserve actual leaf arithmetic',async()=>{
  const code=compileProgramV2(source);
  const guest=await import('data:text/javascript;base64,'+Buffer.from(code).toString('base64'));
  assert.equal(guest.main(),11n);
  reject(source.replace('work(3)','3'),'E_CALLBACK_MIN');
  reject(source.replace('work(3)','work(work(3))'),'E_CALLBACK_MAX');
});
test('forwarding bounds use declarations, reject substitution and recursive calls',()=>{
  reject(source.replace('@once','@many'),'E_CALLBACK_ANNOTATION');
  reject(source.replace('leaf(op,v)','leaf(op,3)'),'E_CALLBACK_PROFILE');
  reject(source.replace('leaf(op,v)','pass_on(op,v)'),'E_CALLBACK_PROFILE');
});
