import {tokenizeCountedProfileSource,ProgramCompileError} from './program-v2.mjs';

// The trusted provider fuses acquisition and consumption in a blocking child.
// There is no JS/Worker value corresponding to the Atto authority.
const entry = `export async function transfer(provider, request, amount, signal) {
  if (typeof amount !== 'bigint' || amount <= 0n || amount > 9223372036854775807n)
    throw new RangeError('positive signed i64 required');
  signal?.throwIfAborted();
  const revision = await provider.transfer(request, amount, signal);
  if (typeof revision !== 'bigint' || revision <= 0n || revision > 9223372036854775807n)
    throw Object.assign(new Error('resolve transfer'), {code:'E_COORDINATION_OUTCOME_UNKNOWN'});
  return revision;
}
`;

// Closed profile. Exactly one affine binding, one consuming call, no escape,
// intermediate suspension, copy, closure capture, actor send or return of guard.
export function compileTransactionTransferV1(source) {
  const tokens = tokenizeCountedProfileSource(source);
  let i = 0;
  function reject(message) {
    throw new ProgramCompileError(message,tokens[i],'E_TRANSACTION_GUARD');
  }
  function expect(sequence) {
    for (const value of sequence.split(' ')) {
      const kind = /^[A-Za-z]/.test(value) ? 'id' : 'sym';
      if (tokens[i].kind !== kind || tokens[i].value !== value)
        reject('expected '+value);
      i++;
    }
  }
  expect('import module lock from std . distributed . lock ;');
  expect('import module transaction from std . transaction ;');
  expect('pub suspends fnc transfer ( int amount ) : int {');
  expect('let LockGuard');
  const name = tokens[i];
  if (name.kind !== 'id' || !/^guard[0-9]*$/.test(name.value))
    reject('expected a fresh guard binding');
  i++;
  expect('= await lock . acquire ( ) ;');
  expect('return await transaction . transfer (');
  expect(name.value);
  expect(', amount ) ; }');
  if (tokens[i].kind !== 'eof') reject('unexpected declaration after transfer');
  return entry;
}
