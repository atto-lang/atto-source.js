import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync, readFileSync, rmSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {compileTransactionUpdateV1 as compile} from '../src/transaction-update-v1.mjs';
import {ActorCoordination} from '../src/actor-coordination.mjs';
import {spawnNodeActor} from '../src/actor-host.node.mjs';

const source = readFileSync(new URL('./fixtures/coordination/update.atto',import.meta.url),'utf8');

test('closed transaction entry rejects effect, authority and signature changes', () => {
  for (const [from,to] of [
    ['std.transaction','pkg std.transaction'], ['suspends ', ''], ['await ', ''],
    ['update(main','update(other'], ['main, delta','main, grant'],
    ['delta);','delta); transaction.update(main, delta);'],
    ['return await','return "await"'], [', int delta',''], ['int balance','bool balance'],
    ['pub fnc main','fnc main'], ['balance + delta','transaction.update(main, delta)']
  ]) assert.throws(() => compile(source.replace(from,to)), {name:'ProgramCompileError'},from);
  assert.throws(() => compile(source+'pub fnc extra(): int {return 0;}'));
  assert.equal(compile(source.replaceAll('\n','\r\n')).scalarSource,
    readFileSync(new URL('./fixtures/coordination/balance.atto',import.meta.url),'utf8'));
});

test('compiled entry publishes once against the snapshot and never retries uncertainty', async t => {
  const dir = mkdtempSync(join(tmpdir(),'atto-update-'));
  t.after(() => rmSync(dir,{recursive:true,force:true}));
  const {entry,worker} = compile(source);
  writeFileSync(join(dir,'entry.mjs'),entry);
  writeFileSync(join(dir,'worker.mjs'),worker);
  const {apply} = await import(pathToFileURL(join(dir,'entry.mjs')));
  const actor = spawnNodeActor({moduleUrl:pathToFileURL(join(dir,'worker.mjs')),exportName:'main',mode:'call'});
  t.after(() => actor.close());
  await actor.ready;
  const writes = [], releases = [];
  const host = new ActorCoordination(1,{
    acquire: t => t.operationId,
    snapshot: () => ({value:65n,revision:11n}),
    publish(g,r,v) {
      writes.push([g,r,v]);
      if (g === 3) throw new Error('reply lost');
      return g === 4 ? 0n : 12n;
    },
    release: g => releases.push(g)
  });
  const job = operationId => ({operationId,lockId:1,actorId:7,actorGeneration:1,bytes:8});
  assert.equal(await apply(host,job(1),actor,10n),12n);
  await assert.rejects(apply(host,job(2),actor,(1n<<63n)-1n),/OVERFLOW/);
  for (const id of [3,4])
    await assert.rejects(apply(host,job(id),actor,-5n),{code:'E_COORDINATION_OUTCOME_UNKNOWN'});
  await assert.rejects(apply(host,job(5),actor,1n<<63n),TypeError);
  assert.deepEqual(writes,[[1,11n,75n],[3,11n,60n],[4,11n,60n]]);
  assert.deepEqual(releases,[1,2,3,4]);
});
