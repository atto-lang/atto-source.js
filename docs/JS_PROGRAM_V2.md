# JS program-v2 lowering contract: namespaces, modules, matching and inheritance

Status: **experimental/opt-in**. This is NOT full Oreslang feature parity and does not replace the v1 scalar IR or the Java/Truffle language reference. Use:
```sh
node bin/oreslang-jsc.mjs --program-v2 --check path/to/source.ores
node bin/oreslang-jsc.mjs --program-v2 path/to/source.ores --out=/absolute/output.mjs
```
Or call `compileProgramV2(source)`. Standard `compile()` and trusted-package builder still use the older restricted scalar-v1 path until a reviewed typed-IR and host-ABI migration exists.

## File namespace vs runtime module

Oreslang flat file `namespace payments;` is compilation/package/type metadata. It must NOT become a JS object, global or ESM export. A namespace may appear once at the file beginning; dotted or nested namespaces are rejected.

Oreslang's named `define module math [as] ... end` is a runtime namespace, *not* the type-only source namespace. A source file can contain multiple flat modules, plus file-root functions. Inside a module, private functions are callable by unqualified name from that module; only `pub fnc` members become keys on the emitted module object. Qualified `math.foo(...)` calls are resolved statically by **name + caller-visible arity** to a function slot and do not perform dynamic JS property lookups. Several public `fnc` declarations with the same name but distinct arities become one module-object callable that dispatches on `args.length`; duplicate same-arity slots and mixed `fnc`/`routine` names fail closed. Root public function overloads use the same arity-dispatch rule.

Example input:
```ores
namespace payments;
define module math as
  pub fnc add(int a, int b): int { return a+b; }
  fnc internal(): int { return 7; }
end
pub fnc main(): int { return math.add(40,2); }
```

Conceptual ESM output:
```js
function _f0(a,b) { return BigInt.asIntN(64,a+b); } // typed args checked
function _f1() { return 7n; }
function _f2() { return _f0(40n,2n); }
const math = Object.create(null);
Object.defineProperty(math,'add',{value:_f0,enumerable:true,writable:false,configurable:false});
Object.freeze(math);
export {math, _f2 as main};
```

The current emitted object is frozen and has no `Object.prototype`. That is **correct only for the currently supported function-only modules**; future `pub let` / mutable state and `pub val` / readonly fields need dedicated typed cells/field accessors, initialization ordering and ownership enforcement. Simply freezing all module state would be incorrect. No nested module, import resolution, module contract, actor, stateful class field or arbitrary init hook support is claimed yet. A public `routine` inside a module is rejected rather than incorrectly reified into a JS function property.

## Fieldless class convergence (experimental program-v2)

The program-v2 frontend/IR now owns the bounded fieldless class path instead of requiring a separate parser/emitter architecture. Root classes carry public visibility plus resolved method metadata in an optional `classes` program-IR field. Class-free IR keeps the historical exact root shape and class-free ESM remains byte-identical to the predecessor compiler.

Accepted declaration behavior includes:
- implicit or explicit receiver spelling: `foo()` and `foo(self)` have the same caller-visible arity;
- contextual `mtd` / `method` markers;
- brace bodies and arrow/`:: ... end` bodies;
- the Java-compatible contextual callable keyword names already covered by the class-method prototype;
- fieldless zero-argument construction via Java-reference spelling `new X()`.
- out-of-line methods, `mtd (X self) name(...)`, before or after the class. The receiver may also be written `(self: X)`, `(X)` or `(X _)`.

An out-of-line method produces the same IR as one written in the class body. It shares the class's name+arity slots, counts toward its interfaces, and is private unless it says `pub`. An unknown class is an error.

A class with `let int` fields can also be written to, by methods inside or outside it. The class and each field may be `pub`:

```atto
define class Counter as
  let int count = 2;
end
pub mtd (mut self: Counter) add(int by, twice: bool) -> int {
  set self.count <- self.count + (if twice then by * 2 else by fi);
  return self.count;
}
pub mtd (self: Counter) get() -> int { return self.count; }
```

- `(mut self: X)` and `(mut X self)` may write. `(self: X)` and `(X self)` promise not to, and a write there is `E_RECEIVER_READONLY`. `(X)` leaves it to the body.
- A method that may write needs a writable object, so `val c = new Counter();` or `val mut c`, and not `const c`.
- A body is a list of steps and then one return. A step is a field write, or a `void` call such as `self.reset();`. Values use `int` and `bool` parameters, the fields, `+ - *`, comparisons, conditionals and calls such as `self.get()`. Results are `int` or `void`.
- A method can have several forms with different numbers of parameters. `c.add::ref` needs a method with one form.
- A `(self: X)` method may not call one that writes or is written `mut`. That is `E_RECEIVER_READONLY` too.
- `c.count` reads a `pub` field in the function that made `c`. Only methods write fields.
- An object made in this file never exists at run time. Each write becomes a new local in the calling function, so the object cannot leave it, and its calls stand in straight-line code.
- The host gets a `pub` class as a real class. Each object has its own fields, a `pub` field is a read-only property, and an overflow during a write leaves the old value. In the IR such a class has `fields`, and its methods have `steps`.

Not implemented, and rejected: other field types and `val`, `final` or `mut` fields next to `let` ones, a constructor for such a class, methods that call themselves, named arguments in a call on `self`, and a call that writes a field inside an `if` value.

Parameters may be written `int a` or `a: int`, and one list may mix the two.

A `void` method call can stand alone as a statement when its receiver is a class value made earlier in the same function: `val x = new X(); x.log(1);`. It uses the same `seqVoidCall` node as a direct `void` call.

A direct typed source method call is resolved statically against the receiver class and caller-visible name+arity:

```ores
pub define class Box as
  pub mtd pick(self, int a, int b): int { return a*10+b; }
end

pub fnc main(): int {
  return new Box().pick(b: 2, a: 1);
}
```

The resolver emits `methodCall` or `namedMethodCall`. Named method calls retain argument expressions in lexical source order and carry a validated source-value→formal-slot permutation, exactly like `namedCall`. ESM evaluates the receiver once, then named argument expressions left-to-right, then performs the ABI reorder. Direct IR validation independently checks class/method indices, public visibility, receiver class identity, result/argument types, exact permutations, and method-body restrictions.

Generated classes use a private JS field brand only as an implementation guard; the guest semantics do not expose JS object identity. Constructors/prototypes are frozen, instances are non-extensible, foreign JS subclass construction rejects, and a method borrowed from another emitted class rejects its receiver.

Current method bodies share scalar/bool/Symbol expression lowering and portable Option/Result intrinsics, but deliberately reject function calls, nested method calls/construction and match until a unified callable graph/fuel/ownership policy covers both functions and methods. Fields, inheritance, source constructors, locals holding class values, class-valued signatures, generics, actor methods and ownership remain unsupported.

The older standalone class-method implementation is therefore a migration/proof source, not the long-term frontend. On this branch its `--class-methods-v1` CLI and `class-methods-v1` JS API are already compatibility adapters over program-v2. The strict legacy class-method IR validator remains as a data-format boundary, while parsing, resolution and ESM generation use the unified program path.

## Nominal Symbol literals (experimental program-v2)

Program-v2 admits Java-compatible PROCESS Symbol literals `#ready`, `#"quoted name"`, and `#'quoted name'`, plus `Symbol` function parameter/result types. Source names are bounded before normalization, NFC-normalized, limited to 1–256 UTF-8 bytes, and reject malformed UTF-16, controls, Unicode format/line-separator/paragraph-separator and bidi-control characters. Unquoted names remain ASCII identifiers of at most 128 bytes.

Generated Symbols are fresh, frozen, null-prototype nominal values branded by the generated ESM artifact; equal names are not required to be pointer-interned, and a host-forged lookalike is rejected at a typed Symbol parameter boundary. Source `==`/`!=` on two Symbols lowers to logical `(kind, canonical name)` comparison, never JavaScript reference identity. Mixed Symbol/non-Symbol equality and ordering comparisons fail closed.

Each Symbol-using artifact exports a reserved host-only bridge named `"@oreslang/symbol-wire-v1"`. `bridge.encode(symbol)` returns a frozen exact-field portable wire record `{"$symbol":"process"|"stable","name":"..."}`. `bridge.decode(wire[, policy])` independently validates and rebrands for that artifact, enabling A→wire→B transfer without sharing artifact-private brands. `policy="untrusted-core"` admits only PROCESS `ready`, `error`, and `Symbol.iterator`; STABLE and userland PROCESS names are denied. The standalone `symbol-wire-v1.mjs` validator also offers a bounded strict JSON parser that rejects duplicate members rather than relying on ordinary `JSON.parse` last-wins behavior.

This is a value-transport contract, not an authentication mechanism: Symbol names are deliberately forgeable logical values. Stable UUID Symbols can be decoded from canonical wire but have no source constructor/literal in this slice. Symbol-keyed Maps/records/classes, declaration/export manifests, tenant-scoped userland admission, and actor transport remain fail-closed until those separate contracts are lowered.

## Named call arguments (experimental program-v2)

Program-v2 accepts declaration-bound named arguments for ordinary root/module function calls, with positional arguments allowed only before the first named argument. Labels resolve statically against the selected declaration's parameter names; duplicate, unknown, missing, extra, and positional-after-named bindings fail closed. Portable `Option`/`Result` intrinsics remain positional-only in this slice.

```ores
fnc mix(int a, int b, int c): int { return a*100+b*10+c; }
pub fnc main(): int { return mix(1, c: 3, b: 2); }
```

Resolved named calls use a dedicated `namedCall` IR node. Its `args` remain in lexical source-evaluation order while `paramOrder` is a validated permutation mapping each evaluated value to its formal ABI slot. ESM lowering evaluates every source argument left-to-right into temporaries and only then reorders those temporaries for the target function. This deliberately preserves the language's evaluation-order contract instead of relying on the current pure subset.

This is exact-arity named binding only. It does **not** enable optional/omittable parameters, defaults, `omit`/`_` call items, varargs, indirect calls, or overload selection by labels. The bounded fieldless-class profile above reuses the same binder for direct method calls. Those require the separately reviewed parameter-presence/default contract and ownership/effect lowering.

## Freestanding integer control flow (additive v2 slice)

This backend also accepts **total-returning** integer functions containing canonical `if <bool-condition> then ... else ... fi` and `return <int>;` statements. The prototype `if <bool-condition>; do ... else ... fi` remains accepted only for backward compatibility. `else` is optional only when the remaining function control flow supplies a return on every path. The parser lowers the resulting control-flow tree to nested, statically typed conditional IR expressions. `<`, `>`, `<=`, `>=`, `==`, and `!=` compare signed i64 values; boolean comparisons are only valid as `if` conditions, never implicitly converted to Oreslang `int`. Paths with no return and unreachable trailing statements fail closed. Ordinary `let`, `while`, arbitrary statements, boolean operators, `void` returns, loops, and effects remain unsupported.

Program IR v2 extends its experimental expression variants with `compare` and `if`; the structural schema and runtime validator are updated in the same PR. The validator separately enforces `compare` as `bool` and both `if` branches as the statically expected `int` or `bool`, rejecting type-confused externally supplied IR before ESM generation. The IR is **not** promoted to a stable shared frontend contract by this extension.

This narrow slice is sufficient to compile the exact source of `oreslang-source.java/stdlib/core.ores` as a browser/Node-safe module with `--freestanding-core`; see [the tier and browser contract](FREESTANDING_CORE_BROWSER.md). It is **not** general hosted stdlib transpilation and does not weaken the Java/LLVM parity requirements.

## Canonical conditional expressions versus if statements

`if condition then ... else ... fi` is **statement-only** and never a value. Use the canonical lazy expression `condition ? whenTrue : whenFalse` to select a value. Within the supported pure scalar program-v2 slice, the condition must be statically `bool` (no JavaScript truthiness), both arms must match the statically expected result type (`int` or `bool`), only the selected arm executes, and the condition is evaluated once. `?:` is right associative, binds below signed-i64 arithmetic/comparisons, and is currently above no admitted assignment operators. Boolean `and`/`or` and richer typing/ownership joins are not yet implemented; do not infer general language support.

```ores
pub fnc choose(bool enabled, int x): int { return enabled ? x : 0; }
pub fnc decide(int x): int {
  if x > 0 then return x; else return 0; fi
}
```

A source `if` expression (including `return if ... fi`) must fail closed. The internal program-IR v2 `if` expression shape is reused for the lowered pure ternary and statement paths; this is a backend detail and does **not** make source `if` value-producing. The opt-in scalar-v1 compiler and generic class/actor lowering remain unaffected. Java/Graal reference: merged `oreslang-source.java` PR #1805; independent exact-head Node/Chrome and Java/LLVM semantics tests are release gates, not claimed here.

Run `npm run test:conditionals` or the complete `npm test` suite.

## Scalar expression matches

Supported initial subset:
```ores
pub fnc classify(int n): int {
  return match n over
    on 0 -> { 10; }
    on 1 -> { 20; }
    on _ -> { 99; }
  end;
}
```

An equivalent compact spelling omits `over`; `else` may replace `on _`. The scalar subject and arms are `int` only. The compiler requires a final wildcard/else, rejects duplicate literal arms and unreachable arms following wildcard, evaluates the subject once, and emits a `switch` with an immediate `return` from each branch. This preserves branch laziness and prevents fallthrough. The int equality currently uses strict BigInt equality under the **provisional** signed-64 model pending Java parity.

**Do not** apply this scalar lowering blindly to structural, tagged union, Option/Result, destructuring or class patterns. Oreslang value equality of composite values, binding scopes, guards, ordered arm selection, exhaustiveness and source-location diagnostics require a typed decision-tree IR. `match` expressions and `do match` statements must remain distinct; statement-arm `return` cannot be treated as the return of an enclosing expression IIFE. `do match`, `switch`, enum/struct/type patterns and guards remain unsupported here and must fail closed.

The v2 scalar grammar still rejects all recursion, even conditionally terminating recursion, until bounded execution/fuel and proper continuation semantics are implemented. This is **not** an Oreslang-wide restriction.

## Multiple inheritance is not JS prototype-list precedence

Reference-language rule for `define class Child extends A, B implements I, J as`:
- A method slot is **name + caller-visible arity**, not a signature chosen by argument type.
- A genuine diamond sharing one original declaration is one contribution.
- If unrelated parent declarations contribute the same slot, **the child must declare an explicit override**. Parent order never picks a winner.
- Public inherited method slots must remain public when overridden.
- Distinct inherited fields may not collide; a diamond reaching the **same** field declaration is not a duplicate.
- Inheritance cycles are errors.

`planMultipleInheritance()` implements this bounded conflict/field/cycle/arity audit for explicit trusted class descriptors. `materializeMethodOnlyClass()` can compose method-only instances into one null-prototype JS method table, dispatch by arity and use private nominal instance brands that keep unrelated factories distinct. It rejects all storage fields, constructors, private methods and other unsupported layouts rather than generating misleading JavaScript.

**Important limitations:** native `instanceof` does NOT represent multiple nominal parent classes; Oreslang must use its own compiler-controlled nominal `is type` checks. Native `super`, JavaScript private fields, implicit bound methods and first-parent-wins mixins do not provide Oreslang MI semantics. Future class lowering must handle field layout/constructors exactly once in a diamond, receiver-polymorphic `self`, explicit super target resolution, virtual slot dispatch, interface proofs, visibility, ownership and hot reload generations. The method-only materializer is an early proof, not general class transpilation.

## Security and release gates

- Generated JS is **not an untrusted-code sandbox**. Module objects are not capabilities or isolation domains.
- All cross-module references are compile-time resolved in this subset. Arbitrary JS module imports, dynamic property calls and host globals are rejected.
- No source namespace is emitted as a runtime object. No arbitrary Oreslang code runs during parsing.
- Source/token/expression/function budgets and strict grammar are enforced; arithmetic remains provisional signed-i64 BigInt.
- v2 does **not** yet have a versioned shared typed IR schema, cross-backend feature-conformance execution, imported module graph linker, source maps, or host ABI support for namespace exports.
- Do not route v2 module exports through `buildPackage()`/`invokeTrustedModule()` v1: that ABI permits only signed-i64 function entrypoints, not module objects.

Required next vertical slices:
1. Define a backend-neutral, digest-pinned typed program IR with module exports/imports and file-namespace metadata separated, then make Java/LLVM/JS generate/consume equivalent fixtures.
2. Define typed match decision trees with exhaustiveness proof and non-scalar value equality.
3. Implement full class layout + nominal inheritance graph + constructor and field initialization + private dispatch before enabling class syntax.
4. Add runtime module fields and graph-aware staged module initialization, respecting cyclic import barriers.
5. Execute exact-revision Node and Java/LLVM differential tests with actual CI runner steps/logs. Zero-step Actions failures do not count as tests.

Audit gate: exported file-root routines must remain direct-call-only and cannot be ESM values.


## Concrete ADT matching (integration draft)

Opt-in typed `Option<int>` / `Result<int,int>` and exhaustive `Some/None` / `Ok/Err` expressions use validated `intrinsic`, `adtMatch`, and `capture` IR nodes. Payload bindings are local to the selected match arm. The experimental ADT parser also permits a legacy `return` spelling in arm bodies as expression sugar; it must never return from the enclosing function. Source `if` remains statement-only; `?:` is the value operator. Arbitrary ADTs and general ownership are not supported. Exact-head Node/browser and cross-backend conformance remain blocking release gates.


## Synchronous generator slice (experimental program-v2)

Program-v2 now has an explicit, verified synchronous generator path for the canonical spelling:

```ores
pub gen* values(int start): Iterator<int> {
  yield start;
  yield start + 1;
  return;
}
```

Generators are represented in a separate optional `generators` section of program IR v2. Existing function-only IR keeps its historical shape. The validator independently checks exact record fields, module ownership, name/arity collisions, integer-only parameter/element types, bounded yield lists, and every yielded expression before code generation. Generated ESM uses a native `function*` only as the backend implementation of the verified activation; construction remains lazy, including parameter validation, and each pull advances at most to the next yield.

The initial slice is deliberately narrow: `Iterator<int>`, integer parameters, sequential `yield expr;`, and bare `return;`. Public root/module generators are callable through the host iterator bridge. Generator/function overload identity is the same name-plus-value-arity rule as ordinary callables: a generator and function may share a name only at different arities, and one exported dispatcher routes those arities without duplicate ESM/module properties. Private generators do not become ESM/module exports. Source-level calls/for-of over generator values, `yield*`, generator methods, non-int element types, `async gen*`, and `suspend gen*` remain fail-closed. In particular, parser acceptance is not used to claim async-iterator parity.

The normative cross-backend contract is tracked in `oreslang-common-source#161`; shared six-compiler target fixtures are in `oreslang-platform-conformance#176`. JS async/suspend continuation work remains tracked by issue #76.

## Opt-in AttoLang scalar-v1 correctness profile (2026-11-07)

The Java reference at commit `c39100b400c4dc1475dd25f5946b136b7032d5f6`
contains `contracts/atto-scalar-v1/cases.json`, with 19 canonical source
cases. Its `canonical-add` fixture has the same Git blob SHA-1
(`015f8b0f79aafa796a148d2adeff1574e8d6c491`) as the LLVM
`contracts/atto-parity-v1/add.atto` at
`15bdd5cc48cf64387aee7e19f2926c253eb10e08`.
These are **source comparisons**, not Java/LLVM execution receipts.

The program-v2 parser now accepts both `fnc inc(int x)` and
`fnc inc(x: int)`, including compatible method and generator parameter
positions. Resolved IR retains the original declaration parameter order,
while named call arguments preserve their source evaluation order.
Legacy `--program-v2` and scalar-v1 retain their existing behavior.

The new `--atto-scalar-v1` mode is stricter: it admits root-only, integer
`fnc` programs with literals, parameters, calls, signed unary negation, and
`+`, `-`, `*`. It rejects the removed `%` operator, while `^` and
`^^` remain lexical errors; it never emits ESM for unsupported bool,
match, class, module, or ADT input through this profile. This separation
prevents an ordinary program-v2 `%` expression from being misreported as
canonical AttoLang conformance.

Run:
```sh
npm run test:atto-canonical
node bin/oreslang-jsc.mjs --atto-scalar-v1 --check path/to/source.atto
node bin/oreslang-jsc.mjs --atto-scalar-v1 path/to/source.atto --out=/absolute/result.mjs
```

The focused tests pin and check 13 exact Java source blobs: seven positive
integer results, three checked overflow traps, and three removed-operator
compile-time rejections. Positive and overflow cases also verify byte-identical
ESM from source and round-tripped, validated program IR; a CLI smoke performs
file-source compilation and executable ESM import. Three positive Java cases
with immutable local declarations remain **UNSUPPORTED**. Other Java
negative cases involving assignment or eager unused-local evaluation must not
be relabeled as matching diagnostics merely because JS rejects their source.

**Verification status:** code and tests are authored in a review branch;
no stepful Node 22 CI, Java/GraalVM guest, or LLVM native guest evidence is
asserted here. A Java/LLVM execution comparison requires exact source and
compiler provenance, matching runtime observations and approved runner jobs.
