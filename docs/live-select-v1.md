# Live selection in the experimental JS compiler

Run these commands from the package root with Node 22 or newer. The emitted
module imports the runtime through the package exports.

```sh
node bin/oreslang-jsc.mjs --live-select-v1 --check tests/fixtures/select-source-v2/live-replace.atto
node bin/oreslang-jsc.mjs --live-select-v1 tests/fixtures/select-source-v2/live-replace.atto --out="$PWD/live-guest.mjs"
node --input-type=module -e "import {main} from './live-guest.mjs'; console.log(await main())"
```

The example returns 42. It starts two eager waits on the same plan, removes
the only arm, and puts a different channel under the original key.

- `select from jobs` pins the original channel and version 1.
- `select live from jobs` stays pending across the empty generation and
  receives from the replacement at version 3.
- `await` joins the selected Future. Editing a plan after commitment cannot
  undo a receive, even when the continuation has yet to run.

The proposed API supports `val SelectPlan<int>`, `put(key, channel)`,
`remove(key)`, and `put_after(key, milliseconds)`. A timer starts at insertion.
An expired deadline stays ready until removed or replaced. Unrelated edits
preserve its expiration. Key literals range from zero through 2^53 − 1.
Timer delays range from zero through 60,000 ms. A `Selection<int>` carries
`key`, zero-based `index`, `version` and, for a receive, `value`. Reading
a timer payload raises `E_SELECTION_NO_VALUE`.

This opt-in compiler handles straight-line single-root programs, buffered
integer channels (capacity 1–256), and up to 256 statements. Store a Future
and await it once, or use a direct await. The lane allows 64 outstanding
continuations, including queued results. A full synchronous write or a
wait with no possible producer is a profile error. Main exits through lane
shutdown, including on arithmetic failure. Actor, Proxy, mailbox, distributed
I/O and arbitrary Future sources are outside this source profile.

## Verification scope

Run `node --test tests/live-select-guest-v1.test.mjs` for CLI and runtime
checks. Run `z3 verification/live-select-fair-v1.smt2` and expect
`unsat unsat sat sat`. The first two checks establish rank bounds and
strict descent. The last two are a tight example and a stale-cursor control.
For an unchanged ordered generation of n arms, a continuously ready arm
wins within n successful FAIR decisions if decisions keep occurring.
A cursor inherited after shrink is normalized modulo n before the first scan.
The argument makes no claim about wall-clock latency, perpetual edits,
scheduler progress or fairness between different callers.
