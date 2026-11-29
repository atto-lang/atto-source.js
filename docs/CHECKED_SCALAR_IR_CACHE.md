# Exact-source persistent checked scalar IR

The trusted Node-only adapter reuses the actual frontend's canonical scalar IR
after authenticated source, owner/unit, compiler installation, target/profile,
toolchain and authority admission. It validates restored IR and re-emits code.
It does not accept caller-supplied IR or execute source supplied by the cache.
On a miss the full frontend (including unsupported ownership/effect gates) runs.
The strict parser's smaller receipt budget is only a retention limit.

This is exact whole-source reuse, not per-declaration type or ownership checking.
The cache signer and immutable installation are trusted; HMAC does not prove
source/IR correspondence against a malicious signer. The scalar IR is not a
general shared HIR/MIR. There is no proof of no allocation in a JS engine or
machine-code AOT. Keep the existing compile APIs unchanged.
