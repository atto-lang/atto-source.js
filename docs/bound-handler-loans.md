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
