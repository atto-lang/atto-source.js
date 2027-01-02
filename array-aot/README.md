# Checked dense FP64 modules

This opt-in compiler uses the Program V2 lexer, an independent typed
numeric frontend and direct ECMAScript module emission. It has no Rust,
Wasm, guest interpreter or network dependency. Run from atto-source.js.

```sh
node bin/oreslang-jsc.mjs --dense-fp64 --check input.atto
node bin/oreslang-jsc.mjs --dense-fp64 input.atto --out="$PWD/out.mjs"
node --input-type=module -e 'import {instantiate} from "./out.mjs"; console.log(instantiate().exports.main())'
bash array-aot/test.sh ../atto-tensor ../atto-autograd
```

Use a new destination file. The CLI rejects a pre-existing output.
The host chooses a byte ceiling from zero to 1048576 at instantiation.
Each call of main starts with an empty guest arena. A 24-byte header
holds length, capacity and the data offset in cells. The first append
to an empty array reserves four eight-byte cells. Growth doubles capacity,
extends the last region in place or relocates it. A failed call publishes
no result. The panic_code export reports 1 for arithmetic overflow, 3 for
exhaustion and 10 for bad indices.

## Boundaries

- Numeric arrays, signed int, binary64 float, bool, functions, if/do/fi
  and counted loops are supported in a closed source unit. Calls are
  direct, acyclic and checked before publication. Mutable array parameters
  require an exclusive borrow! at the call. Parameter storage cannot
  escape or grow. Array moves between locals are restricted to one scope.
- The borrowed kernels need only the arithmetic in core.fp64_storage.
  The storage reservation fixture uses alloc.arena.advance. These three
  imported functions use compiler-owned scalar equivalents because the
  JS scalar module loader does not yet link the general Option-based
  arena implementation. The contracts are in atto-common-source under
  stdlib/core/fp64_storage.atto, stdlib/core/mem.atto and
  stdlib/alloc/arena.atto. Neither adapter grants an allocator or std.
- Construction and append belong to the hosted application. This
  profile does not establish a freestanding target, native machine code,
  general exception support or process-wide zero garbage collection.
