# Serial counter DATA replay experiment

The opt-in compile_reversible_counter entry uses the worker lexer and a
restricted preview of a sealed Counter receiver. The exact envelope is in
tests/reversible-counter.atto. The counter starts at one and accepts 1–64
wrapping additions, wrapping subtractions or XOR updates per turn, always
using the same immutable message. The ordinary worker parser is unchanged.
There is no general reversible annotation or automatic supervision.

Run from this checkout with Node 24.

    node --jitless --test tests/reversible-counter.test.mjs

For independent checks and native comparison run on Linux x86-64 with
GCC, G++ and libLLVM-19.

    sh tests/reversible-counter-verify.sh /path/to/atto-formal-verification /path/to/atto-source.llvm

Use formal revision 77eae7bfbfca5c96d27560ed37c1cffbad92cb5f and LLVM
revision abea2484a36a15d5a5e453c9d18bc249902904e0. This command checks
the independently expected RIR2, ESM, inverse certificate and LLVM IR before
running. It trusts the test host and build tools. The JS-only workflow
does not qualify the independent validators or native execution.

The trusted serial host reserves and commits through the existing DATA
Mailbox, then dequeues one message per dispatch. The two-word scratch
array holds candidate state and message. A failed transition retires its
lane, records a host failure and discards queued work. Cancellation is
between turns. Debug recovery copies a quiescent state to a separate lane.
The caller must supply identical inputs in reverse order. The count prevents
over-replay but cannot authenticate message identity. Never publish recovered
state or treat it as a durable transaction. External effects are excluded.

The fixture regenerates the stream from atto-assembly-verification#3. It
uses 32 slots and 480 encoded bytes per mailbox. The test alone retains
8,000,008 bytes of historical state to compare every delivery. The native
test calls the same compiled transition without mailbox dispatch. No claim
is made about process allocation, final machine code, distributed actors,
production syntax or sealed guest AOT.
