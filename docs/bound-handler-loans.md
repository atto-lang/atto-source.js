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
It is not connected to Atto source lowering. A compiler must prove
unique ownership, nonescaping results and synchronous execution first.

## Returning an immutable integer snapshot

A private root function may return a unary lambda over its integer
parameter. The caller can keep using the returned value after the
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
call site. The factory argument is evaluated once even if unused. Each
factory call owns a distinct integer slot. References and compositions
reuse the same slot. The generated ES module clears slots in reverse
acquisition order in finally blocks on both return and failure. Clearing
a binding makes no guarantee of physical memory erasure by the JS engine.

The lambda body accepts integer literals, its input, the captured
parameter, negation and checked addition, subtraction and multiplication.
The caller must bind the factory result locally. This profile provides
no public closure ABI, general resource transfer, async capture, aggregate
storage or change to borrowed receiver escape rules.

Run `node --test tests/owned-lambda.test.mjs` for execution, cleanup and
invalid IR cases.
