import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile,writeFile,mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {transpile_actor_group,transpile_to_worker} from '../src/transpile-worker.mjs';
import {spawnNodeActor} from '../src/actor-host.node.mjs';

const fixture = name => readFile(new URL('./fixtures/'+name+'.atto',import.meta.url),'utf8');
const counter = await fixture('atto-theater-v1/checked-i64-terminal');
function route(id,n) {
  const buffer = new ArrayBuffer(8);
  new DataView(buffer).setBigInt64(0,n,true);
  return {id,op:'route',wire_type:'i64',buffer};
}
async function worker(t,source) {
  const dir = await mkdtemp(join(tmpdir(),'atto-group-'));
  const file = join(dir,'group.mjs');
  t.after(()=>rm(dir,{recursive:true,force:true}));
  await writeFile(file,transpile_actor_group(source,{capacity:2}).module_source);
  const host = spawnNodeActor({moduleUrl:pathToFileURL(file)});
  t.after(()=>host.close());
  await host.ready;
  return host.request;
}

test('one Node worker serves two independent JS actors and retires only the panic',async t=>{
  const ask = await worker(t,counter);
  await assert.rejects(ask({id:3,op:'start'}),/E_ACTOR_REF/);
  await assert.rejects(ask(route(1,1n)),/INACTIVE/);
  await Promise.all([1,2].map(id=>ask({id,op:'start'})));
  const results = await Promise.all([route(1,5n),route(2,-2n),route(1,4n)].map(ask));
  assert.deepEqual(results.map(r=>r.stdout),['5\n','-2\n','9\n']);
  await assert.rejects(ask(route(1,(1n<<63n)-1n)),/PANIC/);
  await assert.rejects(ask(route(1,0n)),/INACTIVE/);
  await assert.rejects(ask({id:1,op:'start'}),/ALREADY_STARTED/);
  assert.equal((await ask(route(2,3n))).stdout,'1\n');
  await ask({id:2,op:'stop'});
  await assert.rejects(ask(route(2,0n)),/INACTIVE/);
});

test('attached state preserves admission before drain',async t=>{
  const ask = await worker(t,await fixture('actor-attached-state-v1/pass/inline_counter'));
  await ask({id:1,op:'start'});
  await assert.rejects(ask(route(1,5n)),/PENDING/);
  assert.equal((await ask({id:1,op:'drain'})).stdout,'1\n');
  assert.equal((await ask(route(1,5n))).stdout,'6\n');
});

test('boolean wire validation survives grouping',async t=>{
  const ask = await worker(t,await fixture('actor-bool-never-parity-v1'));
  await ask({id:1,op:'start'});
  const send = n=>ask({id:1,op:'route',wire_type:'bool',buffer:Uint8Array.of(n).buffer});
  await assert.rejects(send(2),/WIRE/);
  assert.equal((await send(1)).stdout,'true\n');
  assert.equal((await send(0)).stdout,'false\n');
});

test('only Memory is available, backing bytes are distinct and fixed',async t=>{
  for (const capacity of [0,1.5,1025,'2'])
    assert.throws(()=>transpile_actor_group(counter,{capacity}),/CAPACITY/);
  assert.throws(()=>transpile_actor_group('pub fnc main(): int {return 0;}'),/UNSUPPORTED/);
  assert.doesNotMatch(transpile_to_worker(counter).module_source,/WebAssembly/);
  const blocks = [];
  const Original = WebAssembly;
  t.after(()=>{globalThis.WebAssembly=Original;});
  globalThis.WebAssembly = {Memory:class extends Original.Memory {
    constructor(options){super(options);blocks.push(this);}
  }};
  const {module_source} = transpile_actor_group(counter);
  const mod = await import('data:text/javascript,'+encodeURIComponent(module_source));
  const ask = mail=>mod.receive(mail,{respond(){},done(){}});
  for (const id of [1,2]) await ask({id,op:'start'});
  await ask(route(1,-42n));
  assert.equal(blocks.length,2);
  assert.notEqual(blocks[0].buffer,blocks[1].buffer);
  assert.deepEqual(blocks.map(m=>new DataView(m.buffer).getBigInt64(0,true)),[-42n,0n]);
  for (const m of blocks) {
    assert.ok(m.buffer instanceof ArrayBuffer);
    assert.equal(m.buffer.byteLength,65536);
    assert.throws(()=>m.grow(1),RangeError);
  }
});

test('equal slot IDs on separate worker endpoints have independent lifetimes',async t=>{
  const [left,right] = await Promise.all([worker(t,counter),worker(t,counter)]);
  const start = () => ({id:1,op:'start'});
  await Promise.all([left(start()),right(start())]);
  const values = await Promise.all([left(route(1,7n)),right(route(1,13n))]);
  assert.deepEqual(values.map(r=>r.stdout),['7\n','13\n']);
  await left({id:1,op:'stop'});
  await assert.rejects(left(route(1,1n)),/INACTIVE/);
  await assert.rejects(left(start()),/ALREADY_STARTED/);
  assert.equal((await right(route(1,2n))).stdout,'15\n');
  await right({id:1,op:'stop'});
});

test('frame exhaustion retires only the owning worker slot', async t => {
  const ask = await worker(t, '@ActorFrameBudget(16) @ActorLifetimeFrameBudget(1) '+counter);
  for (const id of [1,2]) await ask({op:'start',id});
  await assert.rejects(ask({...route(1,1n),buffer:new ArrayBuffer(7)}), /WIRE/);
  assert.equal((await ask(route(1,9n))).stdout, '9\n');
  await assert.rejects(ask(route(1,8n)), /E_ACTOR_FRAME_BUDGET/);
  await assert.rejects(ask(route(1,1n)), /INACTIVE/);
  assert.equal((await ask(route(2,42n))).stdout, '42\n');
});

test('zero depth panics once, fresh incarnations have independent credit', async () => {
  async function build(prefix) {
    const {module_source} = transpile_to_worker(prefix+counter);
    return import('data:text/javascript;charset=utf-8,'+encodeURIComponent(module_source));
  }
  const mail = {...route(1,1n), actor_id:1};
  const zero = await build('@ActorFrameBudget(0) ');
  const a = await zero.create_tenant({tenant:'x',generation:1});
  await a.on_message();
  await assert.rejects(a.on_route(mail), e => {
    assert.equal(e.actor_failure.kind,'panic');
    assert.equal(e.actor_failure.reason,'E_ACTOR_FRAME_BUDGET');
    return true;
  });
  await assert.rejects(a.on_route(mail),/TERMINATED/);
  const bounded = await build('@ActorLifetimeFrameBudget(64) @ActorFrameBudget(1) ');
  for (const generation of [2,3]) {
    const b = await bounded.create_tenant({tenant:'x',generation});
    await b.on_message();
    for (let i=1;i<=64;i++) assert.equal((await b.on_route(mail)).stdout,i+'\n');
    await assert.rejects(b.on_route(mail),/FRAME_BUDGET/);
  }
});

test('sealed-state drain charges execution and invalid Boolean mail costs nothing', async t => {
  const limit = '@ActorLifetimeFrameBudget(1) ';
  const ask = await worker(t,limit+await fixture('actor-attached-state-v1/pass/inline_counter'));
  await ask({id:1,op:'start'});
  await assert.rejects(ask(route(1,3n)),/PENDING/);
  assert.equal((await ask({id:1,op:'drain'})).stdout,'1\n');
  await assert.rejects(ask(route(1,3n)),/FRAME_BUDGET/);
  await assert.rejects(ask(route(1,3n)),/INACTIVE/);
  const flag = await worker(t,limit+await fixture('actor-bool-never-parity-v1'));
  await flag({id:1,op:'start'});
  const send = n=>flag({id:1,op:'route',wire_type:'bool',buffer:Uint8Array.of(n).buffer});
  await assert.rejects(send(2),/WIRE/);
  assert.equal((await send(1)).stdout,'true\n');
  await assert.rejects(send(0),/FRAME_BUDGET/);
});

test('invalid and misplaced frame policies fail closed', () => {
  for (const compile of [transpile_to_worker,transpile_actor_group]) {
    for (const attr of ['ActorFrameBudget(17)','ActorLifetimeFrameBudget(0)',
      'ActorLifetimeFrameBudget(65)','ActorFrameBudget(-1)','ActorFrameBudget(001)',
      'ActorFrameBudget(1) @ActorFrameBudget(2)','ActorLifetimeFrameBudget(2) @ActorLifetimeFrameBudget(1)'])
      assert.throws(()=>compile('@'+attr+' '+counter),/E_ACTOR_FRAME_BUDGET/);
    assert.throws(()=>compile('@ActorFrameBudget(1) pub fnc main(): int { return 0; }'), /E_ACTOR_FRAME_TARGET/);
  }
});
