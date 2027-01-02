import {
  tokenizeCountedProfileSource, ProgramCompileError,
  compileToAttoScalarIRV1, compileProgramIRV2
} from './program-v2.mjs';

// Closed ABI. Only the trusted host links the request and provider. No source
// identifiers or strings are interpolated into privileged JavaScript.
const entry = `export async function apply(coordinator, request, actor, delta, options) {
  const revision = await coordinator.runTransition(request,
    (value, input) => actor.request({args: [value, input]}), delta, options);
  if (typeof revision !== 'bigint' || revision <= 0n || revision > 9223372036854775807n)
    throw Object.assign(new Error('invalid commit revision'), {code: 'E_COORDINATION_OUTCOME_UNKNOWN'});
  return revision;
}
`;

export function compileTransactionUpdateV1(source) {
  const tokens = tokenizeCountedProfileSource(source);
  let i = 0;
  function expect(sequence) {
    for (const value of sequence.split(' ')) {
      const token = tokens[i];
      const kind = /^[a-z]/.test(value) ? 'id' : 'sym';
      if (token.kind !== kind || token.value !== value)
        throw new ProgramCompileError('transaction update expected '+value, token, 'E_TRANSACTION_PROFILE');
      i++;
    }
  }
  expect('import module transaction from std . transaction ;');
  expect('pub suspends fnc apply ( int delta ) : int {');
  expect('return await transaction . update ( main , delta ) ; }');

  const start = tokens[i];
  expect('pub fnc main ( int');
  // Slice at a lexer boundary, preserving comments and spelling in the worker.
  const lines = source.split(/\r\n|[\r\n\u0085\u2028\u2029]/);
  const scalarSource = [lines[start.line-1].slice(start.col-1), ...lines.slice(start.line)].join('\n');
  const ir = compileToAttoScalarIRV1(scalarSource);
  const [fn] = ir.functions;
  if (ir.functions.length !== 1 || !fn.pub || fn.name !== 'main' || fn.params.length !== 2)
    throw new ProgramCompileError('expected one public binary integer transition', start, 'E_TRANSACTION_PROFILE');
  return {entry, worker: compileProgramIRV2(ir), scalarSource};
}
