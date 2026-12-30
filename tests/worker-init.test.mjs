import test from 'node:test';
import assert from 'node:assert/strict';
import {transpile_to_worker,transpile_actor_group} from '../src/transpile-worker.mjs';

const source = `define actor Worker as
  init { int seed; int step; }
  let int count;
  on_start(): void { const data=self.take_init(); self.count=data.seed-data.step; return; }
  receive(ActorMail<int> mail): void {
    self.count=self.count+mail.value; stdio.println(self.count); return;
  }
end
pub fnc main(): int {
  let int n=40+2;
  const ActorRef a=spawn Worker() with { init { step=2; seed=n+2; } };
  return 0;
}`;
async function make(compile,program=source) {
  const {module_source}=compile(program);
  const m=await import('data:text/javascript;base64,'+Buffer.from(module_source).toString('base64'));
  return m.create_tenant({tenant:'test',generation:1});
}
for(const compile of [transpile_to_worker,transpile_actor_group]){
  test(compile.name+' startup is private and runs before DATA',async()=>{
    const a=await make(compile),b=await make(compile);
    const mail={actor_id:1,wire_type:'i64',buffer:new ArrayBuffer(8)};
    new DataView(mail.buffer).setBigInt64(0,1n,true);
    await assert.rejects(a.on_route(mail),/NOT_READY/);
    await a.on_message();await b.on_message();
    await assert.rejects(a.on_message(),/ALREADY_CALLED/);
    for(const [child,n] of [[a,43],[a,44],[b,43]])
      assert.equal((await child.on_route(mail)).stdout,n+'\n');
    const bad=await make(compile,source.replace('n+2','9223372036854775807+1'));
    await assert.rejects(bad.on_message(),/PANIC/);
    await assert.rejects(bad.on_route(mail),/NOT_READY/);
  });
  test(compile.name+' rejects invalid inputs',()=>{
    for(const [before,after] of [['step=2;',''],['step=2','seed=2'],['step=2','wrong=2'],
      ['step=2','step=true'],['data.step','data.wrong'],['const data','let data'],
      ['self.count=data','const twice=self.take_init();self.count=data']])
      assert.throws(()=>compile(source.replace(before,after)));
  });
}
