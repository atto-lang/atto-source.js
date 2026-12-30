# Native main preview

The opt-in Node host compiles one import followed by a scalar main returning a
binary i64 call. It uses the compiler lexer and sends signed integers as decimal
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
