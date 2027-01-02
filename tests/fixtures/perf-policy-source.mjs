import {readFile} from 'node:fs/promises';

// The pinned shared module, and the same functions in a file namespace.
export async function perfPolicySources() {
  const module = await readFile(new URL('../../core/perf_policy.atto', import.meta.url), 'utf8');
  const parts = module.match(/define module perf_policy as\n([\s\S]*)\nend\s*$/);
  if (parts === null) throw new Error('core/perf_policy.atto is not one module');
  return {module, namespace: 'namespace perf;\n\n' + parts[1] + '\n'};
}
