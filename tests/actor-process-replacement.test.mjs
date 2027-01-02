import test from 'node:test';
import assert from 'node:assert/strict';
import {fork} from 'node:child_process';
import {once} from 'node:events';
import {ActorGenerationFence} from '../src/actor-generation-fence.mjs';
import {createWorkerActorClient} from '../src/worker-actor-client.mjs';

const fixture = new URL('./fixtures/isolated-process-actor.mjs',import.meta.url);
function spawn(t) {
  const child = fork(fixture, [], {serialization:'advanced',execArgv:[]});
  const exited = once(child,'exit');
  const worker = {
    on: (event, fn) => child.on(event,fn),
    postMessage: frame => child.send(frame),
    terminate: () => {
      if (child.exitCode === null && child.signalCode === null) child.kill();
      return exited;
    }
  };
  const client = createWorkerActorClient({worker,moduleUrl:fixture.href,maxPending:1});
  t.after(() => client.close());
  return {client,exited};
}

function check(snapshot, value) {
  const graph = snapshot.graph;
  assert.equal(graph.left, graph.right);
  assert.notEqual(graph.left, graph.distinct);
  assert.deepEqual([...graph.left.bytes],[1,value,3]);
  assert.deepEqual([...graph.distinct.bytes],[1,2,3]);
}

test('process replacement leaves retained children isolated and rejects stale publication',
    {timeout:30000},async t => {
  const supervisor = spawn(t), a = spawn(t).client, b = spawn(t).client;
  const fence = new ActorGenerationFence();
  const old = fence.capture();
  const leaf = {bytes:new Uint8Array([1,2,3])};
  const source = {left:leaf,right:leaf,distinct:structuredClone(leaf)};
  const install = {op:'install',graph:source};
  const first = a.request(install), second = b.request(install);
  assert.equal(a.tryRequest({op:'read'}).accepted,false);
  leaf.bytes.fill(0);
  const [one,two,parent] = await Promise.all([first,second,supervisor.client.request({op:'read'})]);
  check(one,2);
  check(two,2);
  assert.equal(new Set([process.pid,one.pid,two.pid,parent.pid]).size,4);
  one.graph.left.bytes.fill(42);
  check(await a.request({op:'read'}),2);
  check(await a.request({op:'mutate',value:7}),7);
  // Delay a real supervisor decision until its generation has expired.
  const delayed = await supervisor.client.request({op:'plan',value:99});
  await assert.rejects(supervisor.client.request({op:'crash'}),/worker exited: 71/);
  assert.deepEqual(await supervisor.exited,[71,null]);
  assert.equal(supervisor.client.pendingBytes,0);
  assert.equal(supervisor.client.tryRequest({op:'read'}).accepted,false);

  fence.advanceGeneration();
  const replacement = spawn(t);
  await replacement.client.ready;
  const current = fence.capture();
  const decision = await replacement.client.request({op:'plan',value:8});
  let pending;
  const publish = (lease,command) => lease.tryRun(() => {
    const result = a.tryRequest(command);
    if (!result.accepted) return false;
    pending = result.completion;
    return true;
  });
  assert.equal(publish(old,delayed),false);
  assert.equal(pending,undefined);
  const retained = await a.request({op:'read'});
  assert.equal(retained.pid,one.pid);
  check(retained,7);
  assert.equal(publish(current,decision),true);
  check(await pending,8);
  await a.close();
  const sibling = await b.request({op:'read'});
  assert.equal(sibling.pid,two.pid);
  check(sibling,2);
  for (const client of [a,b,supervisor.client,replacement.client]) {
    assert.equal(client.pending,0);
    assert.equal(client.pendingBytes,0);
  }
});
