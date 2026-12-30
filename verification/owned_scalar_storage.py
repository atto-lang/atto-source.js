"""Bounded SMT refinement for a synchronous scalar owner. Run with z3-solver."""
from z3 import And, Bool, Distinct, If, Int, Or, Solver, Sum, sat, unsat


def check(width, fifo=False):
    solver = Solver()
    order = [Int(f"slot{i}") for i in range(width)]
    stop = Int("successful_acquisitions")
    terminal_error = Bool("failure_after_last_store")
    solver.add(stop >= 0, stop <= width, Distinct(order))
    for field in order:
        solver.add(field >= 0, field < width)

    # Unroll the emitter's push and pre-decrement pop operations.
    tickets = [-1] * width
    live = 0
    for i, field in enumerate(order):
        acquired = i < stop
        tickets = [If(And(acquired, live == j), field, old)
                   for j, old in enumerate(tickets)]
        live = If(acquired, live + 1, live)
    publish = And(live == width, ~terminal_error)
    bad = [And(publish, Or(stop < width, terminal_error))]
    drops = []
    for i in range(width):
        active = live > 0
        live = If(active, live - 1, live)
        slot = i if fifo else live
        value = -1
        for j, ticket in enumerate(tickets):
            value = If(And(active, slot == j), ticket, value)
        drops.append(value)
        for j, field in enumerate(order):
            bad.append(And(stop == i + j + 1, value != field))
    for j, field in enumerate(order):
        bad.append(Sum([If(d == field, 1, 0) for d in drops]) != If(j < stop, 1, 0))
    solver.add(Or(live != 0, *bad))
    expected = sat if fifo else unsat
    actual = solver.check()
    if actual != expected:
        raise RuntimeError((width, fifo, actual))
    print(width, "FIFO mutant" if fifo else "LIFO", actual)


if __name__ == "__main__":
    for size in range(1, 9):
        check(size)
    check(6, fifo=True)
