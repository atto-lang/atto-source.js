// Run with node tools/proxy-java-loopback.mjs /absolute/path/to/compiled/classes.
// Uses only public test inputs and an ephemeral IPv4 loopback listener.
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {createHmac} from 'node:crypto';
import {once} from 'node:events';
import {createConnection} from 'node:net';
import {createInterface} from 'node:readline';
import {deriveSessionKeysV1} from '../src/proxy-session-keys-v1.node.mjs';

const classes = process.argv[2];
assert.ok(classes, 'Java class directory required');
const peer = spawn('java',['-cp',classes,'dev.oreslang.runtime.ProxyLoopbackPeer'],
  {stdio:['ignore','pipe','inherit'],timeout:25000});
const exit = once(peer,'exit');
const lines = createInterface({input:peer.stdout})[Symbol.asyncIterator]();
try {
  const port = Number((await lines.next()).value);
  assert.ok(Number.isInteger(port) && port>0 && port<=65535);
  for (const mode of ['complete','lost','partial']) {
    const exporter=Buffer.alloc(32),context=Buffer.alloc(32);
    exporter[0]=1; context[0]=mode.length;
    const keys=deriveSessionKeysV1(exporter,context);
    function ack(key,inc,offset) {
      const body=Buffer.alloc(49);
      body.write('ATTOACK1'); keys.session.copy(body,8);
      body.writeBigUInt64BE(1n,25);
      body.writeBigUInt64BE(inc,33);
      body.writeBigUInt64BE(offset,41);
      return Buffer.concat([Buffer.of(0,0,0,81),body,createHmac('sha256',key).update(body).digest()]);
    }
    const good=ack(keys.responderAck,1n,3n);
    const socket=createConnection(port,'127.0.0.1');
    socket.setTimeout(5000,()=>socket.destroy(Error('timeout')));
    let received=Buffer.alloc(0),answered=false;
    try {
      for await (const chunk of socket) {
        received=Buffer.concat([received,chunk]);
        assert.ok(received.length<=12);
        if (!answered && received.length>=7) {
          assert.deepEqual(received,Buffer.of(0,0,0,3,1,2,3));
          answered=true;
          if(mode==='lost') socket.end();
          else if(mode==='partial') socket.end(good.subarray(0,44));
          else {
            socket.write(ack(keys.initiatorAck,1n,3n));
            socket.write(ack(keys.responderAck,2n,3n));
            socket.write(ack(keys.responderAck,1n,4n));
            socket.write(good.subarray(0,2));
            socket.end(Buffer.concat([good.subarray(2),good]));
          }
        }
      }
      assert.ok(answered);
      assert.deepEqual(received.subarray(7),mode==='complete'?Buffer.of(0,0,0,1,4):Buffer.alloc(0));
    } finally { socket.destroy(); }
  }
  assert.equal((await lines.next()).value,'PROXY_LOOPBACK_PASS');
  assert.deepEqual(await exit,[0,null]);
  console.log('Java ↔ Node loopback PASS: credit, role, incarnation, offset, duplicate, lost and partial ACK');
} finally {
  if(peer.exitCode===null && peer.signalCode===null) peer.kill();
}
