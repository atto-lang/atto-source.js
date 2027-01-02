# Returning a handler borrowed from self

In the JS Program V2 private integer receiver profile, a nullary method
can return a unary callback that borrows the caller's receiver.

```atto
type Handler = (int). => int;
define class Counter as
  private let int count = 0;
  pub increment(int x): int {
    set self.count <- self.count + x;
    return self.count;
  }
  pub get_handler(): Handler { return self.increment::ref; }
  pub read(): int { return self.count; }
end
pub fnc main(): int {
  val c = new Counter();
  const handler = c.get_handler!;
  const a = handler(10);
  const b = handler(20);
  const result = handler(12);
  return c.read!;
}
```

The result is 42. A method with writes needs a mutable receiver. The
exclusive loan covers selection through the last use of every alias.
Moving the read before the final handler invocation would conflict.
Multiple read-only loans may coexist. Calls evaluate even unused inputs.
The compiler checks all factory targets, including uncalled methods.

The implementation uses straight-line local bindings. It rejects passing
these handlers out of the owning function, storing them in aggregates or
sharing them across actors. Scalar replacement removes the receiver and
callback, so these calls have no runtime destructor.

The separate owned-callback-v1 host primitive exercises synchronous
consumption and disposal for a transferred capture. Argument failure
preserves the capture. Body admission consumes it, including on failure.
The scheduled compiler uses this primitive for a final synchronous call
with a private array of scalar captures. It has no general resource ABI.

## Returning immutable scalar snapshots

A private root function may return a unary integer lambda over one to
four int or bool parameters. The caller can keep using the returned value after the
factory expression completes.

```atto
type Handler = (int). => int;
fnc make_adder(int offset): Handler {
  return |n| -> n + offset;
}
fnc twice(f: Handler, x: int): int {
  return f(f(x));
}
pub fnc main(): int {
  val add_one = make_adder(1);
  return twice(add_one, 40);
}
```

The compiler specializes the private factory and each invocation at the
call site. Each factory argument is evaluated once in source order, even
when unused or supplied by label. Each factory call owns distinct typed
slots. References and compositions reuse those slots. The generated ES module clears slots in reverse
acquisition order in finally blocks on both return and failure. Clearing
a binding makes no guarantee of physical memory erasure by the JS engine.

The lambda body accepts integer and Boolean literals, its input, captured
parameters, negation, integer comparisons, lazy conditionals and checked
addition, subtraction and multiplication.

```atto
type Handler = (int). => int;
fnc make_scale(int scale, int offset, bool plus): Handler {
  return |x| -> if plus then x * scale + offset else x * scale - offset fi;
}
pub fnc main(): int {
  const h = make_scale(plus: true, offset: 2, scale: 4);
  return h(10);
}
```

A failed factory argument triggers cleanup only for earlier successful
arguments. The Boolean condition selects one branch at invocation time.

The caller must bind the factory result locally. This profile provides
no public closure ABI, general resource transfer, async capture, aggregate
storage or change to borrowed receiver escape rules.

Run `node --test tests/owned-lambda.test.mjs` for execution, cleanup and
invalid IR cases.

## Async host lifecycle tests

The internal JS helper ownedAsyncCallback models a single consuming call
with up to four transferred resources. Acquisition and release must be
synchronous. Argument evaluation and the body may suspend. Failed argument
evaluation permits retry. Body admission consumes the handle. A pending
call excludes concurrent invocation and drop. Release follows settlement,
including rejection. A promise that never settles holds its resources.

This helper relies on trusted callers for unique transfer and actor locality.
The Atto compiler does not emit it. Run
`node --test tests/owned-callback-v1.test.mjs` for the lifecycle tests.

## A local callback across scheduled awaits

The JS scheduled unwind compiler accepts the following closed form through
`compileScheduledUnwindV1`.

```atto
pub suspends fnc run(take! Future<int> seed, take! Future<int> factor,
  take! Future<int> operand, take! Future<int> cleanup): int {
  defer await cleanup;
  const offset = await seed;
  const scale = await factor;
  const transform = |x: int| -> x * scale + offset;
  return transform::call await operand;
}
```

With seed 2, factor 4 and operand 10, the result is 42 after the deferred
Future settles successfully. The spelling `transform(await operand)`
produces the same module. Each Future must be distinct and used once.

The scheduler loads one to four immutable integers in declaration order.
It keeps the frame alive while waiting for the operand. The callback runs
synchronously in one scheduler turn. It starts with its argument and uses
each captured value once with checked multiplication, addition or subtraction.
Multiplications must precede additions and subtractions in this profile.

The terminal call consumes the compiler-private environment. Unwind drops
an incomplete environment if any await fails or is cancelled. Capture cleanup
precedes earlier user defers and recovery. The compiler rejects returning
the callback, storing it or passing it to another actor. The lambda body
cannot suspend. This profile uses the scheduler directly and does not use
the Promise-based host helper above.

Run `node --test tests/scheduled-unwind-compiler.test.mjs` for pending
Future, cancellation, overflow, recovery and Node Worker coverage.
