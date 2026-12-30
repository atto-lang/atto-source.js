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

This opt-in compiler handles straight-line single-root programs,
integer and Boolean channels (capacity 0–256), and up to 256 statements. Store a Future
and await it once, or use a direct await. The lane allows 64 outstanding
continuations, including queued results. A full synchronous write or a
wait with no possible producer is a profile error. Main exits through lane
shutdown, including on arithmetic failure. Actor, Proxy, mailbox, distributed
I/O and arbitrary Future sources are outside this source profile.

## Zero-capacity channels

A zero-capacity channel transfers a value directly between two distinct
selections in the same isolate. A send selection may start first and stay
pending. A plain `writech` needs a waiting receiver at the time of the write
or fails with `E_LIVE_WRITE_WOULD_BLOCK`.

```atto
pub susp fnc main(): int {
  val Channel<int> jobs = Channel.new<int>(0);
  val SelectPlan<int> sends = SelectPlan.new<int>();
  sends.put_write(1,jobs,40);
  const Future<Selection<int>> sent = select from sends;
  const int value = await select<int> { case jobs >> val x -> x + 2; };
  await sent;
  return value;
}
```

Both selections commit before losing timers or subscriptions are released.
A live edit that keeps an endpoint preserves its place in the queue.
Removing or disabling the endpoint withdraws the offer. A snapshot still
uses its captured arms. A compound receive can mix buffered and zero-capacity
channels. A buffered input contributes its oldest queued value. Closing
the channel leaves that value available until a winning group consumes it.
A losing group neither advances the queue nor acknowledges a sender.

Each selected zero-capacity input needs a different pending sender.
One sender offering two channels contributes at most one value. The matcher
tries inputs in source order and can reassign an earlier match to another
sender to reach the requested count. A partial match consumes nothing.
Only a complete match spends policy credit. All selected waits become
terminal before cleanup runs. Other senders remain available.

The experimental JS and LLVM emitters support these groups on one owner lane.
Native consumers opt into unbuffered groups with `rendezvous:true` and
`groupRendezvous:true`. Mixed groups also require `mixedGroups:true`.
The runtime releases newly available buffer capacity to blocked writers
only after all participants have detached.

```atto
pub susp fnc main(): int {
  val Channel<int> queued = Channel.new<int>(1);
  val Channel<int> direct = Channel.new<int>(0);
  const Future<int> pair = select<int> {
    upon<all>(queued >> val x,direct >> val y) -> x + y;
  };
  writech queued,40;
  writech direct,2;
  const int result = await pair;
  return result;
}
```

Host code uses `SelectableI64Channel.rendezvous()` and plan operations.
Direct ring probes do not match pending offers. The structured IR API
requires an explicit `{rendezvous:true}` from the consuming emitter.

## Arm identity and live edits

Capture a handle before handing responsibility for cleanup to later code.

```atto
jobs.put(7, old_jobs);
const ArmHandle previous = jobs.arm_handle(7);
jobs.edit {
    jobs.put(7, new_jobs);
    jobs.remove_arm(previous);
};
```

The new arm stays installed. A handle identifies a particular installation,
even if the same key and channel are reused. Removing by handle is harmless
after replacement or removal and when used with another plan. Pausing an
arm with disable and resuming with enable preserves the handle. Capturing
a missing key is a compile error in this straight-line profile.

An edit block publishes its changes together. A failed admission preserves
the old registrations. A snapshot taken before the edit keeps its old
membership. A live wait can follow a clear and subsequent insertion.
Use put_write(key, channel, value) for a send. Calling cancel()
on a pending selection Future still requires joining it. A committed
result survives cancellation.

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

## Compound reads

The experimental CLI accepts a group of 2–64 distinct integer
channels as one logical arm. Up to 256 physical endpoints can be admitted
per plan. A pending live wait sees the group as one edit. A snapshot keeps
the old arm. A failed edit rolls back the new subscriptions across every
affected wait before a ready channel can be consumed.

```atto
const Future<int> pending = select<int> {
  when<all>(orders >> val order, payments >> val payment) -> order + payment;
  case shutdown >> val reason -> reason;
  upon alarm >> val code -> code;
};
```

The experimental profile treats bare case, when, ready and upon as
readiness arms. The upon spelling is provisional. It has no implied
edge-trigger, broadcast or replay behavior. A once arm in this single-use
expression can commit at most once. Loop activations and general guards
are outside the profile. Each arm ends with a semicolon. A projection
can reference all bound inputs for ALL, or for quorum equal to arity.
For a partial quorum or ANY, use the dynamic result to inspect proven
winners. An unselected binding cannot be read.

```atto
val SelectPlan<int> votes = SelectPlan.new<int>();
const Future<Selection<int>> waiting = select live from votes;
votes.add_quorum(7, 2, replica_a, replica_b, replica_c);
const Selection<int> vote = await waiting;
const int first_source = vote.ordinal_at(0);
const int second_value = vote.value_at(1);
```

The methods add_all(key, ...), add_any(key, ...) and add_quorum(key, n, ...)
insert or replace an arm in the same namespace as put. remove(key) removes
all its constituents. ANY commits one receive. QUORUM commits exactly n.
ALL commits every receive. Chosen payloads are ordered by zero-based
source ordinal. Each winning group spends one FAIR turn. Selection
among eligible constituents within a group uses source order. Access
outside the chosen subset fails with E_SELECTION_MISSING_PART.

At the JS host API, putCombination(key, channels, mode, quorum, config)
accepts ReadyPolicyState limits, rates, periods, bursts and cooldowns.
Use undefined quorum for all or any and limit of 1n for one commitment.
Time units are monotonic milliseconds. Unrelated edits retain the group
history. Replacing the group creates a new activation. When every arm
is permanently exhausted the wait returns an exhausted receipt. An
empty live plan keeps waiting. This policy configuration remains host-only.

## Retirement and failure behavior

A group whose lifetime limit is spent or which can no longer reach quorum
retains its logical index. Its physical registrations are released. A sibling
can continue waiting, and a later live edit can reuse that capacity. A
temporary rate limit preserves the group and its history. An invalid or
unrepresentable policy deadline fails the invocation before another arm
consumes data. It does not mean all inputs have been exhausted.

Timer admission is part of staging. If admission throws, the old live
waits remain installed. A later timer delivery or re-arm failure produces
a failed receipt and retires the wait. The emitted guest propagates that
failure at await. Immediate probes do not schedule timers. Cleanup failures
are observable through the plan's cleanupFailure getter and cannot erase
a committed result.

The straight-line compiler counts physical endpoints across keyed edits.
It diagnoses an empty snapshot or more than 256 endpoints before emission.
A live wait may start empty. Per-channel and per-lane capacity still depend
on outstanding runtime registrations.

Run `z3 verification/compound-select-safety-v1.smt2` and expect
`unsat unsat unsat sat sat unsat`. The model checks ordered candidate
counts, exact quorum, rejection of partial consumption and one terminal
charge under serialized decisions. Two satisfiable controls exercise a
winning quorum and a deliberately incorrect partial commit. Endpoint
distinctness and serialized decisions are assumptions. This does not
establish scheduler progress or a refinement proof for either backend.

## Typed static receives

Static arms in this profile can combine Channel<int> and Channel<bool>.
A Boolean channel accepts Boolean writes only. The backend privately
encodes false and true as zero and one and checks the encoding before
exposing a Boolean binding. No implicit source conversions are admitted.
For example, a typed projection may branch on an acquired flag.

```atto
when<all>(amount >> val n, approved >> val ok) -> {
  if ok then return n + 1; fi
  return n - 1;
};
```

The conditional projection here is a bounded form with two integer
returns. Both branches are type checked. Only the selected branch runs.
Partial quorums and ANY can ignore the acquired inputs but cannot read
unproven bindings. A projected group on SelectPlan<int> can mix bool
and int channels when the projection returns int. Unprojected groups
require integer inputs. This extension does not admit noncopyable payloads.

```atto
votes.add_quorum(7, 2, a >> val x, b >> val y, c >> val z -> {
    if selected(z) then return z; fi
    return 0;
});
```

The true branch can read z because its original source ordinal appears
in the committed subset. A payload of zero or false still counts as present.

compileLiveSelectUnit returns the ESM plus the typed receive descriptors
and lowered operations for static sites. The stable CLI continues to use
compileLiveSelectV1 with the explicit experimental flag. To test the
shared corpus from this backend's root, run Node on the conformance
checkout's fixtures/select-plans/typed-v1/run-js.mjs.
