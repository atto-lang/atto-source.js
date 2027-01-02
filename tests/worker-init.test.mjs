import test from 'node:test';
import assert from 'node:assert/strict';
import {transpile_to_worker,transpile_actor_group} from '../src/transpile-worker.mjs';

const source = `define actor Worker as
  init { int seed; int step; }
  state { let int count; }
  on_start(): void { const data=self.take_init(); self.handle_state(critical-write |s| -> { s.count=data.seed-data.step; }); return; }
  receive(ActorMail<int> mail): void {
    self.handle_state(critical-write |s| -> { s.count=s.count+mail.value; });
    stdio.println(self.handle_state(critical-read |s| -> s.count)); return;
  }
end
pub fnc main(): int {
  let int n=40;
  set n <- n + 2;
  const ActorRef a=spawn Worker() with { init { step=2; seed=n+2; } };
  set n <- 99;
  return 0;
}`;
async function make(compile,program=source,restartLimit=0) {
  const {module_source}=compile(program);
  const m=await import('data:text/javascript;base64,'+Buffer.from(module_source).toString('base64'));
  return m.create_tenant({tenant:'test',generation:1,restartLimit});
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
  test(compile.name+' restores committed state after each supervised DATA fault',async()=>{
    const worker=await make(compile,source,16);
    await worker.on_message();
    const send=(n,target=worker)=>{
      const buffer=new ArrayBuffer(8);
      new DataView(buffer).setBigInt64(0,n,true);
      return target.on_route({actor_id:1,wire_type:'i64',buffer});
    };
    const sibling=await make(compile,source,16);
    await sibling.on_message();
    assert.equal((await send(-50n,sibling)).stdout,'-8\n');
    assert.equal((await send(4n)).stdout,'46\n');
    for(let i=0;i<16;i++){
      await assert.rejects(send(9223372036854775807n),/PANIC_1/);
      assert.equal((await send(2n)).stdout,(48+2*i)+'\n');
    }
    await assert.rejects(send(9223372036854775807n),/PANIC_1/);
    await assert.rejects(send(2n),/TERMINATED/);
    assert.equal((await send(1n,sibling)).stdout,'-7\n');
    const unsupervised=await make(compile);
    await unsupervised.on_message();
    await assert.rejects(send(9223372036854775807n,unsupervised),/PANIC_1/);
    await assert.rejects(send(2n,unsupervised),/TERMINATED/);
    const bad=await make(compile,source.replace('n+2','9223372036854775807+1'),16);
    await assert.rejects(bad.on_message(),/PANIC/);
    await assert.rejects(bad.on_message(),/ALREADY_CALLED/);
  });
  test(compile.name+' does not replenish lifetime frames on recovery',async()=>{
    const actor=await make(compile,'@ActorFrameBudget(16) @ActorLifetimeFrameBudget(1) '+source,16);
    await actor.on_message();
    const buffer=new ArrayBuffer(8);
    const send=n=>{
      new DataView(buffer).setBigInt64(0,n,true);
      return actor.on_route({actor_id:1,wire_type:'i64',buffer});
    };
    await assert.rejects(send(9223372036854775807n),/PANIC_1/);
    await assert.rejects(send(2n),/E_ACTOR_FRAME_BUDGET/);
    await assert.rejects(send(2n),/TERMINATED/);
  });
  test(compile.name+' rejects invalid inputs',()=>{
    for(const [before,after] of [['step=2;',''],['step=2','seed=2'],['step=2','wrong=2'],
      ['step=2','step=true'],['data.step','data.wrong'],['const data','let data'],
      ['self.handle_state(critical-write','const twice=self.take_init();self.handle_state(critical-write'],
      ['set n <- 99','n = 99'],['set n <- 99','set other <- 99'],['s.count=data','self.count=data'],
      ['state { let int count; }','let int count;'],['critical-write','critical-read']])
      assert.throws(()=>compile(source.replace(before,after)));
  });
}

test('a replacement group worker owns a fresh linear-memory slot',async t=>{
  const original=globalThis.WebAssembly;
  const blocks=[];
  t.after(()=>{globalThis.WebAssembly=original;});
  globalThis.WebAssembly={Memory:class extends original.Memory {
    constructor(options){super(options);blocks.push(new DataView(this.buffer));}
  }};
  const worker=await make(transpile_actor_group,source,1);
  await worker.on_message();
  const buffer=new ArrayBuffer(8);
  const route=n=>{
    new DataView(buffer).setBigInt64(0,n,true);
    return worker.on_route({actor_id:1,wire_type:'i64',buffer});
  };
  await route(4n);
  await assert.rejects(route(9223372036854775807n),/PANIC_1/);
  assert.equal(blocks.length,2);
  assert.notEqual(blocks[0].buffer,blocks[1].buffer);
  assert.equal(blocks[1].getBigInt64(0,true),46n);
  blocks[0].setBigInt64(0,-1n,true);
  assert.equal((await route(2n)).stdout,'48\n');
  assert.equal(blocks[1].getBigInt64(0,true),48n);
});

for (const compile of [transpile_to_worker, transpile_actor_group]) {
  test(compile.name+' snapshots independent integer config for sibling workers', async()=>{
    const program=source.replace('init { int seed; int step; }','config { int step; } init { int seed; }')
      .replace('data.step','self.config.step')
      .replace('s.count+mail.value','s.count+mail.value+self.config.step')
      .replace('init { step=2; seed=n+2; }','config { step=2; } init { seed=n+2; }')
      .replace('set n <- 99;', 'set n <- 99; val b=spawn Worker() with { init { seed=n; } config { step=3; } };');
    const worker=await make(compile,program,1);
    assert.equal((await worker.on_message()).actors,2);
    async function send(id,n){
      const buffer=new ArrayBuffer(8);
      new DataView(buffer).setBigInt64(0,n,true);
      return (await worker.on_route({actor_id:id,wire_type:'i64',buffer})).stdout;
    }
    assert.equal(await send(1,0n),'44\n');
    assert.equal(await send(2,0n),'99\n');
    await assert.rejects(send(1,9223372036854775807n),/PANIC_1/);
    assert.equal(await send(1,0n),'46\n');
    assert.equal(await send(2,0n),'102\n');
    assert.throws(()=>compile(program.replace('config { step=2; }','')),/MISSING/);
    assert.throws(()=>compile(program.replace('self.config.step','self.config.other')),/UNKNOWN/);
    assert.throws(()=>compile(program.replace('config { step=2; }','inherit { step; }')));
  });
}

for (const compile of [transpile_to_worker, transpile_actor_group]) {
  test(compile.name+' recovers the shared committed counter trace', async()=>{
    const worker=await make(compile,source.replace('seed=n+2','seed=n'),1);
    await worker.on_message();
    const replies=[];
    for (const value of [4n,9223372036854775807n,2n,3n,1n]) {
      const buffer=new ArrayBuffer(8);
      new DataView(buffer).setBigInt64(0,value,true);
      const turn=worker.on_route({actor_id:1,wire_type:'i64',buffer});
      if (value===9223372036854775807n) await assert.rejects(turn,/PANIC_1/);
      else replies.push(Number((await turn).stdout));
    }
    assert.deepEqual(replies,[44,46,49,50]);
  });
}
