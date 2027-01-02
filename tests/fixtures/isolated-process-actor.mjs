// Test transport only. The parent owns all process handles independently.
import {installWorkerActorEndpoint} from '../../src/worker-actor-endpoint.mjs';

let state;
export function receive(mail, self) {
  switch (mail.op) {
    case 'install':
      state = mail.graph;
      break;
    case 'mutate':
      state.left.bytes[1] = mail.value;
      break;
    case 'read':
      break;
    case 'plan':
      self.respond({op:'mutate',value:mail.value});
      self.done();
      return;
    case 'crash':
      process.exit(71);
      break;
    default:
      throw new Error('unexpected operation');
  }
  self.respond({pid:process.pid, graph:state});
  self.done();
}

if (process.send) {
  installWorkerActorEndpoint({
    subscribe: fn => process.on('message',fn),
    post: frame => process.send(frame)
  });
}
