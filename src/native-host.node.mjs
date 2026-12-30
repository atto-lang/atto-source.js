import {spawn} from 'node:child_process';
import {addAbortListener} from 'node:events';
import {closeSync, constants, fstatSync, openSync} from 'node:fs';
import {isAbsolute} from 'node:path';
import {compileNativeMain} from './compiler.mjs';

// A rejected operation must not release capacity while its helper still runs.
function run(executable, args, signal, timeoutMs, cwd, input) {
  return new Promise((resolve, reject) => {
    signal?.throwIfAborted();
    let child;
    try {
      child = spawn(executable, args, {cwd, env:{}, stdio:[input === undefined ? 'ignore' : 'pipe','pipe','pipe']});
    } catch {
      return reject(new Error('E_NATIVE_SPAWN'));
    }
    let failure, size = 0;
    const chunks = [];
    function stop(error) {
      if (failure) return;
      failure = error;
      child.stdin?.destroy();
      child.stdout.destroy();
      child.stderr.destroy();
      if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL');
    }
    const abort = () => stop(new Error('E_NATIVE_CANCELLED'));
    const timer = setTimeout(() => stop(new Error('E_NATIVE_TIMEOUT')), timeoutMs);
    const subscription = signal && addAbortListener(signal, abort);
    child.on('error',() => stop(new Error('E_NATIVE_SPAWN')));
    for (const pipe of [child.stdout,child.stderr]) {
      pipe.on('error',() => stop(new Error('E_NATIVE_IO')));
      pipe.on('data',chunk => {
        size += chunk.length;
        if (size > 4096) stop(new Error('E_NATIVE_OUTPUT_LIMIT'));
        else if (pipe === child.stdout) chunks.push(chunk);
      });
    }
    if (child.stdin) {
      // An admission failure or cancellation may close the reading end
      // before input drains. Observe EPIPE even after the close event.
      const writeFailed = () => stop(new Error('E_NATIVE_IO'));
      child.stdin.on('error',writeFailed);
      try {
        child.stdin.end(input, error => { if (error) writeFailed(); });
      } catch {
        writeFailed();
      }
    }
    child.once('close',(code) => {
      clearTimeout(timer);
      subscription?.[Symbol.dispose]();
      if (failure) return reject(failure);
      if (child.stdin && !child.stdin.writableFinished) return reject(new Error('E_NATIVE_IO'));
      if (code !== 0) return reject(new Error('E_NATIVE_EXIT '+code));
      const output = Buffer.concat(chunks).toString('latin1');
      if (!/^(?:0|-?[1-9][0-9]{0,18})\n$/.test(output))
        return reject(new Error('E_NATIVE_RESULT'));
      resolve(BigInt(output));
    });
  });
}
const absolute = p => typeof p === 'string' && isAbsolute(p);

// Walk pinned directory descriptors. Checking realpath then spawning by the
// original pathname would permit a replacement between inspection and chdir.
function withWorkDir(path, expected, use) {
  if (path === undefined) return use(undefined, undefined);
  let fd;
  try {
    if (process.platform !== 'linux' || !absolute(path)) throw new Error();
    const flags = constants.O_DIRECTORY | constants.O_NOFOLLOW | constants.O_RDONLY;
    fd = openSync('/', flags);
    for (const part of path.slice(1).split('/')) {
      if (!part || part === '.' || part === '..') throw new Error();
      const parent = fd;
      fd = openSync('/proc/self/fd/'+parent+'/'+part, flags);
      closeSync(parent);
    }
    const stat = fstatSync(fd,{bigint:true});
    if (stat.uid !== BigInt(process.geteuid()) || (stat.mode & 0o7777n) !== 0o700n ||
        (expected && (stat.dev !== expected.dev || stat.ino !== expected.ino)))
      throw new Error();
    // spawn performs chdir before returning. Never change the parent's cwd.
    return use('/proc/self/fd/'+fd,stat);
  } catch {
    throw new Error('E_NATIVE_WORKDIR');
  } finally {
    if (fd !== undefined) closeSync(fd);
  }
}
const validLimit = n => Number.isInteger(n) && n >= 1 && n <= 64;
const budgets = new WeakMap();

// The host decides which modules belong to one scheduling domain. No queue
// or shared memory is exposed to guests. A closed budget cannot be reopened.
export function createNativeBudget(limit) {
  if (!validLimit(limit)) throw new Error('E_NATIVE_LIMIT');
  const controller = new AbortController();
  const {promise, resolve} = Promise.withResolvers();
  const state = {limit, active:0, signal:controller.signal, resolve};
  const token = Object.freeze({
    close() {
      controller.abort();
      if (state.active === 0) resolve();
      return promise;
    }
  });
  budgets.set(token, state);
  return token;
}

// Trusted configuration only. Never expose executable paths or policy to guests.
// Standalone use must be explicit so incomplete project settings fail closed.
export function compileNativeNodeMain(source, config) {
  if (config?.profile !== 'regular') throw new Error('E_NATIVE_DENIED');
  const {mode, helper, store, manager, manifest, digest, package: pkg, symbol, signature} = config;
  if (![helper, store].every(absolute) || typeof digest !== 'string' || !/^[0-9a-f]{64}$/.test(digest))
    throw new Error('E_NATIVE_PATH');
  const {signal:localSignal, budget, timeoutMs = 15000, maxInFlight = 1} = config;
  const shared = budgets.get(budget);
  if ((budget !== undefined && !shared) ||
      (localSignal !== undefined && !(localSignal instanceof AbortSignal)) ||
      !Number.isInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > 60000 ||
      !validLimit(maxInFlight))
    throw new Error('E_NATIVE_LIMIT');
  const signal = shared && localSignal ? AbortSignal.any([shared.signal,localSignal])
    : shared?.signal ?? localSignal;
  const {workDir} = config;
  const identity = withWorkDir(workDir,undefined,(_,stat)=>stat);
  let active = 0;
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
      if (config.workDir !== workDir || config.budget !== budget || config.signal !== localSignal ||
          config.package !== name || config.symbol !== fn || config.signature !== signature ||
          config.digest !== digest || config.mode !== mode || config.helper !== helper ||
          config.store !== store || config.manager !== manager || config.manifest !== manifest)
        throw new Error('E_NATIVE_DENIED');
      if (signal?.aborted) throw new Error('E_NATIVE_CANCELLED');
      // Admission is synchronous within this isolate. Release both permits
      // after run has observed close, including abort and failed exec.
      if (active >= maxInFlight || (shared && shared.active >= shared.limit))
        throw new Error('E_NATIVE_BUSY');
      active++;
      if (shared) shared.active++;
      try {
        const bytes = signature === 'bytes->i64';
        const action = bytes ? ['call-bytes', fn, String(a.byteLength)] : ['call', fn, String(a), String(b)];
        return await withWorkDir(workDir,identity,cwd =>
          run(executable,[...prefix,...action],signal,timeoutMs,cwd,bytes ? a : undefined));
      } finally {
        active--;
        if (shared) {
          shared.active--;
          if (!shared.active && shared.signal.aborted) shared.resolve();
        }
      }
    }
  });
}
