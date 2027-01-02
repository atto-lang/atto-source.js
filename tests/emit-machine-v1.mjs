import {readFileSync} from 'node:fs';
import {compileMachineV1} from '@atto-lang/source-js/machine-v1.node';
try {
  const input=readFileSync(0);
  if (input.length > 65536) throw RangeError('source limit');
  process.stdout.write(compileMachineV1(input.toString('utf8'), process.argv[2]));
} catch (err) {
  console.error(err.message);
  process.exitCode = err instanceof SyntaxError ? 1 : 2;
}
