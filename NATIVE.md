# Native main preview

The opt-in Node host compiles one import and a main returning an i64. The
host uses the compiler lexer and sends signed integers as decimal
strings to the Linux helper in atto-native-deps-abi.c. No generated source is
evaluated. Normal compile and compileUntrusted have no native capability.

```atto
import m from "native:math";
pub fnc main(): int { return m.maximum(-2, 42); }
```

Call compileNativeNodeMain(source, config) from the native-host.node subpath
and await the returned object's main(). Use profile regular, mode project,
package math, symbol maximum, signature i64,i64->i64, the operator-approved
SHA-256 digest (digest), and absolute paths for helper (build/pinned), store
(private directory), manager (atto-package) and manifest (.atto.pkg.toml).
The host controls the binaries, target, entire config and immutable project.
Never expose them to tenants. Mode standalone omits manager and manifest and
is only for trusted host-owned calls outside a project. No untrusted artifacts,
in-process sandbox, general FFI, callbacks or actor cancellation are supported.

Run node --test tests/native-import.test.mjs. After make in atto-native-deps-abi.c
PR 1 and cargo build --locked in atto-package.rs PR 6, run
node tests/native-linux.mjs /absolute/abi/root /absolute/path/to/atto-package.
Omit the final argument to exercise standalone mode.

The Node host accepts an optional host-owned AbortSignal (signal), timeoutMs
(1–60000, default 15000) and maxInFlight per compiled module (1–64, default 1).
Excess calls fail immediately with E_NATIVE_BUSY. Timeout or abort kills the
helper and waits for close. Use a Linux manager with exec dispatch (PR 6).
Cancellation cannot roll back side effects or control detached descendants.
Native code must not retain descriptors in child processes. Combined stdout
and stderr are bounded to 4096 bytes. Errors omit raw host paths and stderr.

Run node tests/native-cancel-linux.mjs /absolute/path/to/atto-package to
exercise project cancellation against the actual package launcher with a
controlled long-running helper. The test verifies the helper PID disappears.

The opt-in lowerNativeMain(source, policy) entry point returns a frozen scalar
call description with package, symbol, signature and two BigInt operands. It
does not load code or retain the policy. Treat it as data. AOT execution
must independently reauthorize the package, symbol, signature and image.

### Shared native call capacity

A host can use createNativeBudget(limit) from native-host.node to bound the
total active calls across a group of compiled modules in one Node isolate.
Pass the same opaque token as config.budget to every member. The budget and
the module's maxInFlight both apply. Limits are integers from 1 to 64.
A saturated group rejects calls with E_NATIVE_BUSY without starting a helper
or adding a pending queue. An omitted budget retains per-module admission.

A module's AbortSignal cancels only calls bound to that signal. Await
budget.close() to stop admission permanently, cancel the group and wait for
all its active helpers to close. Calls using a closed token fail with
E_NATIVE_CANCELLED. Repeated close calls return the same promise. Host policy
must keep the signal and budget identities fixed after compilation. Budget
objects do not coordinate other Node workers, processes or machines.

### Host-owned storage

On Linux set config.workDir to an existing absolute directory path for
helpers that open persistent data files relative to their working directory.
Use a private directory owned by the effective host user with mode 0700.
Empty components, dot segments and symlinks anywhere in the path are refused.
The host walks directory descriptors at compile time and again on every
admitted call, checking directory identity and permissions. It pins the
descriptor through child startup using procfs. Changing the configured path
requires recompilation. Without workDir the helper inherits the existing
working directory. This does not sandbox a library or validate the files
inside the directory. Protect those files and the directory hierarchy.

### Binary input

```atto
import store from "native:archive_store";
pub fnc main(Bytes payload): int { return store.append_bytes_blocking(payload); }
```

Use the same project configuration with package `archive_store`, symbol
`append_bytes_blocking`, signature `bytes->i64` and a private workDir.
Call `await guest.main(new Uint8Array([0, 255, 128]))` to obtain the row
ID as a bigint. Each call copies its non-shared Uint8Array before handing
it to the helper on stdin. The host limit is 16 MiB, and the archive accepts
up to 1 MiB per row. The scalar and byte grants are distinct.

### Supervised persistent calls on Linux

Use a trusted project configuration with a private workDir, signature
`bytes->i64`, and a shared createNativeBudget. The example assumes a
spawnNodeActor client named supervisor and the archive_store export
session_blocking. Only the host owns the worker.

```js
const {worker, decision} = await openSupervisedNativeWorker(config, supervisor);
try {
  await worker.call(Uint8Array.of(1));
  const row = await worker.call(Uint8Array.of(2, 0, 255, 128));
  await worker.call(Uint8Array.of(4));
} finally {
  await worker.close();
}
```

Opening confirms process creation. The first call exercises actual admission.
The manager checks the project graph once per worker. Keep the graph stable
and abort the signal or close the budget to revoke access. A worker holds
one permit until process close. Overlapping calls are rejected. Clean close
drains the pending call then sends EOF. Each call has a deadline. Idle workers
remain live until closed. The handle cannot be sent through actor messages.

The supervisor receives a request containing kind native_worker_exit, a
generation string local to the host module, ok, code, signal and error.
The decision promise resolves to replace only for an abnormal exit with
that explicit actor response. Rejection or any other response means stop.
The host owns supervisor timeouts, restart limits and fresh admission.
No request is automatically replayed. A lost reply may follow a commit.
The lower-level openNativeWorker returns the handle with a closed promise
for hosts that implement their own lifecycle policy.

Run `node tests/native-worker-linux.mjs ABSOLUTE_ABI_ROOT ABSOLUTE_MANAGER`
after building the persistent fixture and the updated Rust manager.

### Compiler-checked archive handle preview

The regular Node native profile accepts a scoped handle in a straight-line
entry point. This experimental syntax is specific to the archive_store fixture.

```atto
import store from "native:archive_store";
pub fnc main(Bytes payload): int {
  const NativeHandle<store.Archive> db = store.open_blocking();
  defer db.close();
  const int row = db.append_blocking(payload);
  return db.verify_blocking(row, payload);
}
```

The shorter `const db = store.open_blocking();` infers the same owner.
Use compileNativeNodeMain with project mode, regular profile, package
archive_store, symbol session_blocking, signature archive-session-v1, a
private workDir, and a createNativeBudget token. Supply the existing manager,
manifest, helper, store and approved digest. An optional supervisor receives
worker exit notices. No call is replayed. Compile and invoke from a trusted
host. The ordinary and tenant compilers reject this profile.

Each main invocation snapshots one Uint8Array up to 1 MiB before acquiring
one worker and one connection. Append returns a positive row ID. Verify
takes an earlier integer result and checks the original payload against that
row, returning the exact length. At most 64 sequential operations are allowed.
Only integer results can escape. A method borrows the receiver for one
operation. Copy, assignment, transfer, suspension in guest code and actor
sends are outside the accepted grammar.

A successful acquisition registers cleanup on every exit. An explicit
close ends the borrowable lifetime immediately. After it, only scalar
copies and return can occur. The host releases the connection and drains
the process before settling main. A second close or a close combined with
defer is a compile error. Failure during both use and cleanup reports an
AggregateError. Cleanup does not roll back committed writes.

Run `node --test tests/native-handle.test.mjs` for lifetime checks and the
Linux integration command above for real SQLite and supervisor coverage.

### Dependent statement lifetime

The archive profile also supports a single live prepared verifier.
A statement borrows its connection until the statement is finalized.

```atto
import store from "native:archive_store";
pub fnc main(Bytes payload): int {
  const db = store.open_blocking();
  defer db.close();
  const NativeHandle<store.Statement> stmt = db.prepare_verify_blocking();
  defer stmt.close();
  const int row = db.append_blocking(payload);
  return stmt.verify_blocking(row, payload);
}
```

The compiler also accepts an inferred statement type. Declare the parent's
defer before preparing a child. An explicit statement close permits a new
binding with a fresh identity. Closing the parent while the statement is live,
using a retired binding, or copying either handle fails compilation. The
64-operation limit counts preparation and explicit child release. Deferred
cleanup runs child first, continues after errors and preserves failures in
order. The worker checks the statement generation on every use and release.

Programs using prepared verification check the adapter feature bit before
opening SQLite. Existing programs still work with earlier session images.
To exercise the compatibility test, pass an older archive_store.so as the
optional third argument to tests/native-worker-linux.mjs. The default tests
in tests/native-dependent.test.mjs include a bounded lifetime model.
