import test from 'node:test';
import assert from 'node:assert/strict';
import {compileProgramV2} from '../src/program-v2.mjs';

const source=`define class Counter as
  let int value = 35;
  let int reserve = 11;
  pub bump(mut self)(int extra): void {
    self.value = self.value + extra;
    return;
  }
  pub debit(mut self)(int fee): void {
    self.reserve = self.reserve - fee;
    return;
  }
  pub left(): int { return self.reserve; }
  pub read(): int { return self.value; }
end
pub fnc main(): int {
  let mut Counter c = new Counter();
  c.bump(3);
  c.debit(2);
  c.bump(4);
  return c.read() + c.left();
}
`;
async function run(input){
  const code=compileProgramV2(input);
  return (await import('data:text/javascript,'+encodeURIComponent(code))).main();
}

test('all writer spellings preserve independent fields and repeated writes',async()=>{
  for(const [head,receiver] of [['(int extra)','self'],['(mut self)(int extra)','self'],
    ['(mut self, int extra)','self'],['(mut this)(int extra)','this']]){
    const input=source.replace('(mut self)(int extra)',head)
      .replaceAll('self.value = self.value','set '+receiver+'.value <- '+receiver+'.value');
    assert.equal(await run(input),51n);
    assert.throws(()=>compileProgramV2(input.replace('let mut','let')),/E_RECEIVER_MUT/);
  }
});
test('an earlier write still traps when the next read observes another object',async()=>{
  const input=`define class Counter as
  let int value = 35;
  pub bump(mut self)(int extra): void {
    self.value = self.value + extra;
    return;
  }
  pub read(): int { return self.value; }
end
pub fnc main(): int {
  let mut Counter c = new Counter();
  let mut Counter d = new Counter();
  c.bump(3);
  d.bump(8);
  c.bump(4);
  return c.read() - d.read();
}
`;
  assert.equal(await run(input),-1n);
  await assert.rejects(run(input.replace('bump(3)','bump(9223372036854775807)')
    .replace('c.read() - d.read()','d.read()')),/overflow/i);
});
test('a read-only promise, private writer and mismatched binding are rejected',()=>{
  assert.throws(()=>compileProgramV2(source.replace('(mut self)','(self)')),/E_RECEIVER_READONLY/);
  assert.throws(()=>compileProgramV2(source.replace('pub bump','bump')),/E_RECEIVER_PRIVATE/);
  assert.throws(()=>compileProgramV2(source.replace('new Counter','new Other')),/E_RECEIVER_TYPE/);
});
test('loop binder remains lexical in directional updates',async()=>{
  const input=`define class ValueCell as
  let int value = 40;
  read(): int { return self.value; }
  pub answer(): int {
    for (let int read = 0; read < 2; set read <- read + 1) {
      self.read();
    }
    return read() + 2;
  }
end
pub fnc main(): int {
  let ValueCell box = new ValueCell();
  return box.answer();
}
`;
  assert.equal(await run(input),42n);
  assert.throws(()=>compileProgramV2(input.replace('set read <-','set other <-')),/expected read/);
});
