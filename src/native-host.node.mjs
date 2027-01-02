import {spawn} from 'node:child_process';
import {addAbortListener} from 'node:events';
import {closeSync, constants, fstatSync, openSync} from 'node:fs';
import {isAbsolute} from 'node:path';
import {compileNativeMain} from './compiler.mjs';

// A rejected operation must not release capacity while its helper still runs.
function run(executable, args, signal, timeoutMs, cwd, input, binary = false) {
  return new Promise((resolve, reject) => {
    signal?.throwIfAborted();
    let child;
    try {
      child = spawn(executable, args, {cwd, env:{}, stdio:[input === undefined ? 'ignore' : 'pipe','pipe','pipe']});
    } catch {
      return reject(new Error('E_NATIVE_SPAWN'));
    }
    let failure, size = 0, diagnostics = 0;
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
        if (binary && pipe === child.stderr) {
          diagnostics += chunk.length;
          if (diagnostics > 4096) stop(new Error('E_NATIVE_OUTPUT_LIMIT'));
          return;
        }
        size += chunk.length;
        if (size > (binary ? 1048580 : 4096)) stop(new Error('E_NATIVE_OUTPUT_LIMIT'));
        else if (pipe === child.stdout) chunks.push(chunk);
      });
    }
    if (child.stdin) {
      // An admission failure or cancellation may close the reading end
      // before input drains. Observe EPIPE even after the close event.
      const writeFailed = () => stop(new Error('E_NATIVE_IO'));
      child.stdin.on('error',writeFailed);
      try {
        // Send EOF directly for an empty frame. A zero-byte write can race
        // an early manager rejection and mask the exit status with EPIPE.
        if (input.byteLength === 0) child.stdin.end();
        else child.stdin.end(input, error => { if (error) writeFailed(); });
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
      if (binary) {
        const frame = Buffer.concat(chunks);
        if (frame.length < 4 || frame.readUInt32LE(0) !== frame.length - 4)
          return reject(new Error('E_NATIVE_RESULT'));
        return resolve(frame.subarray(4));
      }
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
  const binary = signature === 'bytes->bytes';
  const {nativeLock} = config;
  if (binary && mode === 'project') {
    if (!absolute(nativeLock)) throw new Error('E_NATIVE_MODE');
    prefix.push('--native-lock', nativeLock);
  } else if (nativeLock !== undefined) {
    // A requested lock must never silently disappear in standalone mode.
    throw new Error('E_NATIVE_MODE');
  }
  if (signature === 'archive-session-v1') {
    if (mode !== 'project' || !workDir || !shared || pkg !== 'archive_store' ||
        symbol !== 'session_blocking') throw new Error('E_NATIVE_DENIED');
    const supervisor = config.supervisor;
    const grant = {package:pkg,symbol,signature,manifest,manager,store,helper,workDir,
      mode,digest,signal:localSignal,budget,supervisor};
    function current() {
      return config.profile === 'regular' && (config.timeoutMs ?? 15000) === timeoutMs &&
        (config.maxInFlight ?? 1) === maxInFlight &&
        Object.keys(grant).every(k => config[k] === grant[k]);
    }
    return compileNativeMain(source,{
      get profile() { return current() ? 'regular' : 'denied'; },
      package:pkg,symbol,signature,
      async openSession(needsStatements) {
        if (!current()) throw new Error('E_NATIVE_DENIED');
        if (active >= maxInFlight) throw new Error('E_NATIVE_BUSY');
        withWorkDir(workDir,identity,()=>{});
        active++;
        let worker;
        try {
          const options = {...grant,timeoutMs,signature:'bytes->i64',
            get profile() { return current() ? 'regular' : 'denied'; }};
          worker = supervisor === undefined ? await openNativeWorker(options)
            : (await openSupervisedNativeWorker(options,supervisor)).worker;
          // Discover support before opening SQLite or committing earlier appends.
          if (needsStatements) {
            let features;
            try { features = await worker.call(Uint8Array.of(8)); }
            catch (error) {
              if (error.message !== 'E_NATIVE_CALL') throw error;
              throw new Error('E_NATIVE_UNSUPPORTED_STATEMENT',{cause:error});
            }
            if (features < 0n || !(features & 1n)) throw new Error('E_NATIVE_UNSUPPORTED_STATEMENT');
          }
          if (await worker.call(Uint8Array.of(1)) !== 1n) throw new Error('E_NATIVE_OPEN');
        } catch (error) {
          try { await worker?.close(); } catch { /* retain acquisition error */ }
          active--;
          throw error;
        }
        let parentClosed = false;
        return {
          async prepare() {
            if (parentClosed) throw new Error('E_NATIVE_CLOSED');
            const generation = await worker.call(Uint8Array.of(5));
            if (generation <= 0n) throw new Error('E_NATIVE_RESULT');
            // Neither the worker nor its statement generation escapes this scope.
            // Never retry failed operations, even when cleanup itself fails.
            let released = false;
            const statement = Object.freeze({
              async verify(id,input) {
                if (this !== statement || released || parentClosed)
                  throw new Error('E_NATIVE_CLOSED');
                const frame = Buffer.alloc(input.length+17);
                frame[0] = 6;
                frame.writeBigInt64LE(generation,1);
                frame.writeBigInt64LE(id,9);
                frame.set(input,17);
                return worker.call(frame);
              },
              async close() {
                if (this !== statement || released || parentClosed)
                  throw new Error('E_NATIVE_CLOSED');
                released = true;
                const frame = Buffer.alloc(9);
                frame[0] = 7;
                frame.writeBigInt64LE(generation,1);
                if (await worker.call(frame) !== 1n) throw new Error('E_NATIVE_CLOSE');
              }
            });
            return statement;
          },
          append(input) {
            const frame = Buffer.alloc(input.length+1);
            frame[0] = 2;
            frame.set(input,1);
            return worker.call(frame);
          },
          verify(id,input) {
            const frame = Buffer.alloc(input.length+9);
            frame[0] = 3;
            frame.writeBigInt64LE(id,1);
            frame.set(input,9);
            return worker.call(frame);
          },
          async close() {
            if (parentClosed) throw new Error('E_NATIVE_CLOSED');
            parentClosed = true;
            try {
              if (await worker.call(Uint8Array.of(4)) !== 1n) throw new Error('E_NATIVE_CLOSE');
            } finally {
              try { await worker.close(); }
              finally { active--; }
            }
          }
        };
      }
    });
  }
  return compileNativeMain(source, {
    get profile() { return config.profile; },
    package: pkg, symbol, signature,
    async invoke(name, fn, a, b) {
      if (config.workDir !== workDir || config.budget !== budget || config.signal !== localSignal ||
          config.package !== name || config.symbol !== fn || config.signature !== signature ||
          config.digest !== digest || config.mode !== mode || config.helper !== helper ||
          config.store !== store || config.manager !== manager || config.manifest !== manifest ||
          config.nativeLock !== nativeLock)
        throw new Error('E_NATIVE_DENIED');
      if (signal?.aborted) throw new Error('E_NATIVE_CANCELLED');
      // Admission is synchronous within this isolate. Release both permits
      // after run has observed close, including abort and failed exec.
      if (active >= maxInFlight || (shared && shared.active >= shared.limit))
        throw new Error('E_NATIVE_BUSY');
      active++;
      if (shared) shared.active++;
      try {
        const bytes = binary || signature === 'bytes->i64';
        const action = bytes ? [binary ? 'call-buffer' : 'call-bytes', fn, String(a.byteLength)] : ['call', fn, String(a), String(b)];
        return await withWorkDir(workDir,identity,cwd =>
          run(executable,[...prefix,...action],signal,timeoutMs,cwd,bytes ? a : undefined,binary));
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

// Worker frames are owned by the host, never by the caller. Intrinsic getters
// ignore shadowed metadata. ArrayBuffer's brand check excludes shared memory.
function byteFrame(input) {
  try {
    const proto = Object.getPrototypeOf(Uint8Array.prototype);
    const get = key => Object.getOwnPropertyDescriptor(proto,key).get.call(input);
    if (get(Symbol.toStringTag) !== 'Uint8Array') throw new Error();
    Object.getOwnPropertyDescriptor(ArrayBuffer.prototype,'byteLength').get.call(get('buffer'));
    const size = get('byteLength');
    if (size > 16777216) throw new Error();
    const frame = Buffer.alloc(size+4);
    frame.writeUInt32LE(size);
    Uint8Array.prototype.set.call(frame,input,4);
    return frame;
  } catch {
    throw new TypeError('E_NATIVE_BYTES');
  }
}

// Trusted host use only. The manager has no ready handshake: spawn confirms
// process creation. Manager admission failures arrive through closed or call.
export async function openNativeWorker(config) {
  if (config?.profile !== 'regular' || config.mode !== 'project' || config.signature !== 'bytes->i64')
    throw new Error('E_NATIVE_DENIED');
  const {package:pkg,symbol,digest,manifest,manager,helper,store,workDir,budget,
         signal:localSignal,timeoutMs=15000} = config;
  const id = s => typeof s === 'string' && /^[a-z_][a-z_0-9]{0,62}$/.test(s);
  if (!id(pkg) || !id(symbol) || typeof digest !== 'string' || !/^[0-9a-f]{64}$/.test(digest))
    throw new Error('E_NATIVE_DENIED');
  if (![manifest,manager,helper,store,workDir].every(absolute)) throw new Error('E_NATIVE_PATH');
  const shared = budgets.get(budget);
  if ((budget !== undefined && !shared) || !Number.isInteger(timeoutMs) || timeoutMs < 1 ||
      timeoutMs > 60000 || (localSignal !== undefined && !(localSignal instanceof AbortSignal)))
    throw new Error('E_NATIVE_LIMIT');
  const signal = shared && localSignal ? AbortSignal.any([shared.signal,localSignal])
    : shared?.signal ?? localSignal;
  if (signal?.aborted) throw new Error('E_NATIVE_CANCELLED');
  if (shared && shared.active >= shared.limit) throw new Error('E_NATIVE_BUSY');
  const args = [manifest,'--profile','regular','--allow-native',pkg,digest,'--host',
                helper,store,'serve-bytes',symbol];
  const {child,identity} = withWorkDir(workDir,undefined,(cwd,stat) => {
    try {
      return {child:spawn(manager,args,{env:{},cwd,stdio:['pipe','pipe','pipe']}),identity:stat};
    } catch {
      return {};
    }
  });
  if (!child) throw new Error('E_NATIVE_SPAWN');
  if (shared) shared.active++;
  const ready = Promise.withResolvers();
  const ended = Promise.withResolvers();
  let pending, failure, timer, closing = false, exited = false, done = false, stderr = 0;
  function fail(reason) {
    if (failure || done) return;
    failure = reason;
    clearTimeout(timer);
    for (const pipe of [child.stdin,child.stdout,child.stderr]) pipe.destroy();
    if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL');
  }
  function arm() {
    clearTimeout(timer);
    timer = setTimeout(()=>fail('E_NATIVE_TIMEOUT'),timeoutMs);
  }
  const subscription = signal && addAbortListener(signal,()=>fail('E_NATIVE_CANCELLED'));
  for (const pipe of [child.stdin,child.stdout,child.stderr])
    pipe.on('error',()=>fail('E_NATIVE_IO'));
  child.once('spawn',()=>ready.resolve());
  child.on('error',()=>fail('E_NATIVE_SPAWN'));
  child.stderr.on('data',chunk=>{
    stderr += chunk.length;
    if (stderr > 4096) fail('E_NATIVE_OUTPUT_LIMIT');
  });
  function finishReply() {
    if (failure || !pending?.written || !pending.complete) return;
    const call = pending;
    pending = undefined;
    clearTimeout(timer);
    timer = undefined;
    if (call.reply === '6 0\n') call.reject(new Error('E_NATIVE_CALL'));
    else call.resolve(BigInt(call.reply.slice(2)));
    if (closing) endInput();
  }
  child.stdout.on('data',chunk=>{
    if (failure) return;
    if (!pending || pending.complete || pending.reply.length + chunk.length > 23)
      return fail('E_NATIVE_PROTOCOL');
    pending.reply += chunk.toString('latin1');
    if (!pending.reply.includes('\n')) return;
    if (pending.reply !== '6 0\n') {
      if (!/^0 (?:0|-?[1-9][0-9]{0,18})\n$/.test(pending.reply)) return fail('E_NATIVE_PROTOCOL');
      const value = BigInt(pending.reply.slice(2));
      if (BigInt.asIntN(64,value) !== value) return fail('E_NATIVE_PROTOCOL');
    }
    pending.complete = true;
    finishReply();
  });
  child.once('exit',()=>{
    exited = true;
    if (!done && !failure && !timer) arm();
  });
  child.once('close',(code,termSignal)=>{
    done = true;
    clearTimeout(timer);
    subscription?.[Symbol.dispose]();
    if (shared) {
      shared.active--;
      if (!shared.active && shared.signal.aborted) shared.resolve();
    }
    if (!failure && (pending || !closing || code !== 0 || !child.stdin.writableFinished))
      failure = 'E_NATIVE_EXIT';
    if (failure) {
      ready.reject(new Error(failure));
      pending?.reject(new Error(failure));
    }
    pending = undefined;
    ended.resolve(Object.freeze({ok:!failure,code,signal:termSignal,error:failure ?? null}));
  });
  function endInput() {
    arm();
    try { child.stdin.end(); } catch { fail('E_NATIVE_IO'); }
  }
  await ready.promise;
  const handle = Object.freeze({
    closed:ended.promise,
    async call(input) {
      if (this !== handle || exited || done || closing || failure) throw new Error('E_NATIVE_CLOSED');
      if (config.profile !== 'regular' || config.mode !== 'project' || config.signature !== 'bytes->i64' ||
          config.package !== pkg || config.symbol !== symbol || config.digest !== digest ||
          config.manifest !== manifest || config.manager !== manager || config.helper !== helper ||
          config.store !== store || config.workDir !== workDir || config.signal !== localSignal ||
          config.budget !== budget || (config.timeoutMs ?? 15000) !== timeoutMs) {
        fail('E_NATIVE_DENIED');
        throw new Error('E_NATIVE_DENIED');
      }
      if (pending) throw new Error('E_NATIVE_BUSY');
      try { withWorkDir(workDir,identity,()=>{}); }
      catch (err) { fail('E_NATIVE_WORKDIR'); throw err; }
      const frame = byteFrame(input);
      const call = {...Promise.withResolvers(),reply:'',written:false,complete:false};
      pending = call;
      arm();
      try {
        child.stdin.write(frame,error=>{
          if (error) return fail('E_NATIVE_IO');
          if (pending !== call) return;
          call.written = true;
          finishReply();
        });
      } catch { fail('E_NATIVE_IO'); }
      return call.promise;
    },
    async close() {
      if (this !== handle) throw new Error('E_NATIVE_CLOSED');
      if (!exited && !done && !closing && !failure) {
        closing = true;
        if (!pending) endInput();
      }
      const result = await ended.promise;
      if (!result.ok) throw new Error(result.error);
    }
  });
  return handle;
}

// One generation per local owner. Never send handles, paths or request
// bytes to the supervising actor. The host decides whether to replace a
// dead worker after awaiting the actor's decision. No implicit replay.
let generation = 0n;
export async function openSupervisedNativeWorker(config, supervisor) {
  if (config?.profile !== 'regular') throw new Error('E_NATIVE_DENIED');
  if (typeof supervisor?.request !== 'function') throw new Error('E_NATIVE_SUPERVISOR');
  const worker = await openNativeWorker(config);
  const id = String(++generation);
  const decision = worker.closed.then(async status => {
    try {
      const reply = await supervisor.request({kind:'native_worker_exit', generation:id, ...status});
      return !status.ok && reply === 'replace' ? 'replace' : 'stop';
    } catch {
      return 'stop';
    }
  });
  return Object.freeze({worker, generation:id, decision});
}
