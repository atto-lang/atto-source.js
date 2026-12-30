import {execFile} from 'node:child_process';
import {isAbsolute} from 'node:path';
import {promisify} from 'node:util';
import {compileNativeMain} from './compiler.mjs';

const run = promisify(execFile);
const absolute = p => typeof p === 'string' && isAbsolute(p);

// Trusted configuration only. Never expose executable paths or policy to guests.
// Standalone use must be explicit so incomplete project settings fail closed.
export function compileNativeNodeMain(source, config) {
  if (config?.profile !== 'regular') throw new Error('E_NATIVE_DENIED');
  const {mode, helper, store, manager, manifest, digest, package: pkg, symbol, signature} = config;
  if (![helper, store].every(absolute) || typeof digest !== 'string' || !/^[0-9a-f]{64}$/.test(digest))
    throw new Error('E_NATIVE_PATH');
  let executable, prefix;
  if (mode === 'project' && absolute(manager) && absolute(manifest)) {
    executable = manager;
    prefix = [manifest, '--profile', 'regular', '--allow-native', pkg, digest, '--host', helper, store];
  } else if (mode === 'standalone' && manager === undefined && manifest === undefined) {
    executable = helper;
    prefix = ['regular', pkg, pkg, digest, store];
  } else {
    throw new Error('E_NATIVE_MODE');
  }
  return compileNativeMain(source, {
    get profile() { return config.profile; },
    package: pkg, symbol, signature,
    async invoke(name, fn, a, b) {
      if (config.package !== name || config.symbol !== fn || config.signature !== signature ||
          config.digest !== digest || config.mode !== mode || config.helper !== helper ||
          config.store !== store || config.manager !== manager || config.manifest !== manifest)
        throw new Error('E_NATIVE_DENIED');
      const {stdout} = await run(executable, [...prefix, 'call', fn, String(a), String(b)],
        {env:{}, timeout:15000, maxBuffer:4096});
      if (!/^-?(0|[1-9][0-9]{0,18})\n$/.test(stdout)) throw new Error('E_NATIVE_RESULT');
      return BigInt(stdout);
    }
  });
}
