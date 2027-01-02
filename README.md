> **AI agent instructions (organization-wide):** Before working on code, issues, or pull requests, read and follow the [organization `AGENTS.md`](https://github.com/atto-lang/.github/blob/main/AGENTS.md), including its **merge-first stealth-development policy**. Honor any repository-local `AGENTS.md`, explicit holds, and GitHub-enforced rules.

# atto-source.js

## Guest execution requirements

[Atto execution policy](https://github.com/atto-lang/atto-spec/pull/951) requires **full guest AOT** even during development and debugging. OresVM dispatches compiled entries. No Atto interpreter, first-use compilation or fallback is permitted. Reject unsupported paths before emitting executable code.

JIT may only optimize existing compiled paths or instrument authorized side effects such as logs and traces. Sealed images forbid both forms of JIT. Test the same artifact with JIT disabled first. Compare results, errors, application effects and cleanup after enabling and removing optional probes. Qualify guest and process zero-GC separately.

**Dependency linkage and call dispatch are independent.** Static linkage includes a dependency in the image. Dynamic linkage binds an authenticated, ABI-compatible precompiled module before its initializers run. Either can use a fixed call target or select among admitted compiled targets at runtime. For example, a shared library can export one fixed function, and a static executable can use a vtable. Mixed linkage chooses per dependency. Sealed builds require static guest linkage but still permit closed dynamic dispatch. Neither choice authorizes runtime compilation or live rebinding. Only actors may upgrade under the separate generation protocol. See [package linkage](https://github.com/atto-lang/atto-spec/blob/main/language/package-linkage-profiles-v1.md).

ESM generation and Worker tests establish partial evidence. If the JS engine needs interpretation or first-use compilation, report the deployment as unqualified. Test the final execution host separately.


JavaScript compilation backend and runtime compatibility layer for AttoLang.

## Naming and specification migration

This is the canonical [AttoLang backend repository](https://github.com/atto-lang/atto-source.js). Use `.atto` for portable AttoLang source and update local remotes to `https://github.com/atto-lang/atto-source.js.git`; do not use historical repository links or naming in new examples.

AttoLang (formerly Oreslang / ores-lang) uses `atto` as the canonical developer CLI and `attoc` as the compiler CLI where implemented. These are naming targets, not a claim that this backend installs both commands. Preserve historical executable, fixture and ABI identifiers until compatible replacements are independently tested. Record exact source head, actual executable names, help/version support, valid and invalid `.atto` inputs, and alias equivalence before certifying CLI parity.

- **Normative grammar and semantics:** [atto-spec](https://github.com/atto-lang/atto-spec). Check the current versioned contracts for ownership operations (`borrow!`, `take!`, `share!`, `copy!`, `copy!!`), implicit argument borrowing, `lt!` binders, `eq`/`neq` value equality, `susp` effects and file/module `define const`. These are *specification targets*, not claims of executable support in this backend.
- **Positive and negative guest execution evidence:** [atto-platform-conformance](https://github.com/atto-lang/atto-platform-conformance) and [atto-compilers-parity-testing](https://github.com/atto-lang/atto-compilers-parity-testing). Report `passed`, `failed`, `unsupported` or `not executed`, and pin exact compiler, source tree, target and toolchain.
- **Portable shared sources and target constraints:** [atto-common-source](https://github.com/atto-lang/atto-common-source) and [atto-target-profiles](https://github.com/atto-lang/atto-target-profiles). Keep backend-specific gaps explicit, and do not infer guest parity from host tests or zero-step CI runs.

### JavaScript compiler entry points (candidate)

The package declares `attoc-js` as a backend-qualified AttoLang compiler alias for the same entry file as historical `oreslang-jsc`. This is not a separate compiler, does not change the existing option parser, and does not reserve the generic `attoc` command for this backend. Legacy usage diagnostics may still contain the historical executable spelling. Installation and executable parity require the alias regression suite; help/version remain unsupported in this entry point unless independently implemented.

## Scope

This repository is the AttoLang ecosystem home for:

- JavaScript lowering, host interoperability, and web-compatible actor semantics.
- Compatibility with the [canonical language specification](https://github.com/atto-lang/atto-spec) where applicable.
- Evidence-based tests, benchmark results, and cross-backend conformance reporting.

## Architecture and compatibility

AttoLang is designed around actors, explicit ownership, and portable concurrency semantics. Backend-specific optimizations must not silently change the shared language contract. Runtime capabilities, target restrictions, and unsupported features should be documented explicitly.

## Building and testing

Consult the checked-in source tree and CI workflows for verified commands and supported targets. Add target-specific build instructions and exact-head execution results as they become available; do not treat a passing host-unit test as proof of guest-language conformance.

## Project status

This README describes the repository's intended responsibilities. Feature support and release readiness must be established from implementation, tests, and CI evidence rather than this description alone.

## Related repositories

- [AttoLang organization](https://github.com/atto-lang)
- [Language specification](https://github.com/atto-lang/atto-spec)
- [Platform conformance](https://github.com/atto-lang/atto-platform-conformance)
- [Commercial infrastructure](https://github.com/atto-co)

## Repository ownership and contribution routing

**Belongs in this repository:** AttoLang-to-JavaScript lowering, JS runtime/interop boundaries and browser/Node worker scheduling adapters with capability-scoped messaging.

**Belongs elsewhere:** Rust-to-Wasm compiler internals (atto-source.rs), Wasm backend ABI (atto-runtime.wasm), or static playground deployment (atto-playground).

**Safety and verification boundary:** Web Workers and Node worker_threads are hosts, not hardware tenant sandboxes; reject unsupported semantics, bound workers/mailboxes/output, and keep guest data separate from host capabilities.

Keep canonical AttoLang (`.atto`) semantics consistent with the language specification; migration-era interfaces are not evidence of current portable support.

Changes asserting compiler/runtime support must identify the exact source head, target, toolchain, executed positive and negative guest tests, and failure/unsupported status; an empty CI step list is **not executed**. Documentation records responsibility, **not** a claim of feature completion.


## Experimental checked-i64 browser-worker subset

`src/transpile-worker.mjs` exposes `transpile_to_worker(source)`. Its emitted
ES module exports `create_tenant({tenant,generation})` with a one-shot
`on_message()` handler. The *supported* scalar profile accepts only a single
`main(): int` returning a signed-i64 expression (unary minus, parentheses,
addition, subtraction and multiplication). Checked BigInt overflow traps.

An additional, tightly restricted actor profile accepts **one**
`define actor` with one signed-i64 additive `ActorMail<int>` receiver,
an actor-local integer field, `stdio.println`, and `main` spawning that actor.
It exposes `on_route` to a **trusted** JS Worker host. All other actor
features and unsupported syntax must be rejected, not silently compiled.
See `tests/transpile-worker.test.mjs` and `tests/actor-worker.test.mjs`.

These are experimental host-execution subsets; **not** the full Atto language,
general actor lowering, source ownership/borrow analysis, or a substitute for
Rust/Wasm compiled guest conformance. Web/Node Workers do **not** securely
sandbox arbitrary JavaScript within the same origin. Do not run untrusted
tenants through this JS backend. Use `npm test` with Node 22+ for its focused
host tests, and report separate browser/compiler/guest validation evidence.

## Several JS actors in one worker

Use `transpile_actor_group(source, {capacity: 64})` from
`src/transpile-worker.mjs` for the checked i64, boolean or attached counter
profiles. Save the returned `module_source` as trusted ESM or create a
same-origin browser Blob URL. Each start runs another copy of the same
single-actor program. The default `transpile_to_worker` remains unchanged.

```js
// Use spawnBrowserActor({moduleUrl}) in the browser.
const group = spawnNodeActor({moduleUrl});
try {
  await group.request({op:'start', id:1});
  await group.request({op:'start', id:2});
  const buffer = new ArrayBuffer(8);
  new DataView(buffer).setBigInt64(0, 42n, true);
  const result = await group.request({op:'route', id:1, wire_type:'i64', buffer});
  console.log(result.stdout);
  await group.request({op:'stop', id:1});
} finally {
  await group.close();
}
```

Use request/reply for all operations. For attached counters, request
`{op:'drain', id:1}` after start to process the initial send before routing.
Boolean routes use one byte (0 or 1) and `wire_type:'bool'`. IDs start at 1
and run through capacity (default 64, maximum 1024). Stop or panic permanently
retires the ID. Closing the worker ends the entire group.

One shared, bounded FIFO serializes turns. Each started actor stores its scalar
field in a separate fixed 64 KiB non-shared `WebAssembly.Memory` via DataView.
The host must provide that API. No Wasm module is loaded. Lifecycle flags,
messages and execution remain in JS. Copying the page alone cannot restore a
running actor. Actors share the worker's JS realm and failure domain. Use
trusted code only.

## Narrow inline `sync task` preview (trusted JS only)

The checked-i64 browser-worker subset admits pure, nonsuspending
`sync task<int> { return expression; }` and inferred
`sync task { return expression; }` expressions, including nesting.
Empty `sync task {}` has a `void` result and must use
`do sync task {};` when its value is discarded. The **only** permitted
payload for `do sync task` is `void`: the explicit
`do sync task<void> { return; };` and inferred-void
`do sync task { return; };` are accepted, but `do sync task<int>`
or `do sync task { return 42; }` reject with `E_TASK_RETURN_TYPE`.
A bare `sync task {}` statement is rejected with
`E_SYNTAX`. To produce a value, consume
`sync task<int> { return expression; }` as an expression instead. Every supported inline body executes immediately on the caller's
logical execution path, without a child Future, TaskId, worker dispatch,
or new cancellation target. Checked-i64 panics in discarded expressions
are still observed. There is no host-JavaScript passthrough.

This is **not** a general Task implementation. Task spawning, `await task`,
suspension inside inline bodies, captures, `using`/`defer`, locks,
cancellation safepoints and arbitrary side effects remain unsupported and
fail closed before generating a guest module. Web Workers are not a secure
TenantVM. See `tests/sync-task-inline.test.mjs` and the normative target in
atto-spec #129; host tests alone do not certify cross-backend conformance.

The inline-task scanner checks the significant decimal digits against the
signed-i64 bounds **before** invoking BigInt, including negative-minimum
literals with long leading-zero padding. Source bytes, token count, expression
nesting, and task count are bounded. This admission check does not implement
cancellation or make JavaScript Workers into a secure TenantVM.

## Static core import aliases

The opt-in `--core-linked` profile supports canonical `atto.core/numeric` and `atto.core/numeric.atto` source imports as well as legacy `core` / `std/core`. It reuses the closed-world linker and requires explicit trusted source bytes. See [static linking](docs/JS_STATIC_CORE_LINK.md).

### Checked scalar compatibility API

The `./atto-scalar-v1` package entrypoint exposes `compileToAttoScalarIRV1`, `compileAttoScalarV1` and `checkAttoScalarV1`. These use the production checked scalar admission path; no separate lexer or unchecked fallback. Run `npm run test:atto-scalar-v1` for the portable arithmetic and bounded signed-i64 oracle corpus.

### Opt-in checked JavaScript/Wasm kernel pilot

The Program V2 ESM API accepts `compileProgramV2(source, {wasmKernels: ['kernel_add']})`
(and the same emission option on `compileProgramIRV2`). For example:

```atto
pub fnc kernel_add(int a, int b): int { return a + b; }
pub fnc main(): int { return kernel_add(20, 22); }
```

Selection occurs after the ordinary source/serialized IR validator. It is
limited to unique public root two-int functions returning direct parameter
addition or subtraction. The compiler emits import-free Wasm binary bytes
inside the ESM and routes both internal and exported calls through them.
The normal JS parameter checks prevent Wasm argument wrapping, and a Wasm
overflow flag feeds the existing branded checked-i64 error path. No runtime
source evaluation, ambient imports, or default-path changes are introduced.

Unsupported explicit selections fail compilation with
`E_WASM_KERNEL_PROFILE`; there is no silent JS fallback. This pilot requires
a trusted host supporting WebAssembly i64 and multi-value results. It does
not qualify general WASM offload, cancellation, memory ownership/transfer,
actor isolation, floating-point kernels, DSP loops, native AOT, browser
parity, or performance. Execute `node --test tests/wasm-i64-kernel-v1.test.mjs`
and the normal full suite on the exact candidate; do not infer guest
execution from the isolated Wasm lowerer tests alone.

<!-- shared-stdlib:begin -->
## Shared core, alloc and std source

Portable library code for this compiler is maintained once in
[atto-lang/atto-common-source/stdlib](https://github.com/atto-lang/atto-common-source/tree/main/stdlib)
and shared by every `atto-source.*` compiler. The target is that 50–80% of this
repository's `core`, `alloc` and `std` code comes from there
([plan](https://github.com/atto-lang/atto-common-source/blob/main/docs/STDLIB_SHARING_PLAN_V1.md)).

* **Write new portable library code in atto-common-source, not here.** That covers
  algorithms, data structures, policies, codecs and checked arithmetic written in Atto.
  This repository keeps only compiler-specific code: compiler primitive bindings,
  runtime adapters, backend-only exports (an `extension`) and workarounds for a
  language feature this compiler lacks (a `variant_reason` naming the feature).
* **Files listed in [`vendor/atto-stdlib/lock.json`](vendor/atto-stdlib/lock.json) are
  pinned copies.** Fix them in atto-common-source, then update the pin. CI rejects
  local edits to them.
* Before adding a library file, check whether atto-common-source already has it.
  Never copy a library file from another compiler. Move it to atto-common-source instead.

```sh
T=../atto-common-source/tools/atto-stdlib/Cargo.toml
cargo run -q --manifest-path "$T" -- --compiler . sync --upstream ../atto-common-source --revision <common-commit>
cargo run -q --manifest-path "$T" -- --compiler . check --upstream ../atto-common-source
cargo run -q --manifest-path "$T" -- --compiler . ratio --list 20   # shared fraction and largest local files
```

Pinned at atto-common-source `f3a44e2a`: 34 shared units, 61.6% of library code lines.
For extensions, variants and the lock format, see
[shared core, alloc and std source](https://github.com/atto-lang/atto-common-source/blob/main/docs/SHARED_STDLIB.md).
<!-- shared-stdlib:end -->

## Instance method calls in program-v2

Inside a method, `self.helper(x)` and `helper(x)` select the same method on the current receiver by name and argument count. A class method takes precedence over a file function. Private helpers remain internal. Named arguments evaluate in source order.

The compiler rejects bare `self.helper` and recursive method cycles. A read of the declared private final integer field remains valid. A local binding such as `const f = counter.add::ref;` can reference a public method. Local interface and trait obligations are checked before code generation.

Run `node --test tests/class-receiver-calls.test.mjs tests/program-classes-v2.test.mjs tests/final-receiver.test.mjs` to check receiver dispatch.

## Compiler threads

`--pthreads=N` sets how many threads the compiler itself may use, from 1 to 256. The default is 4. It can stand anywhere before a `--`. The output is the same for every N, and a bad count stops with `E_PTHREADS` and exit status 2. It does not change how many threads the compiled program uses.

This compiler does all its work on one thread today, so every N gives the same build time. It takes the option so that one command line works for every Atto compiler.
