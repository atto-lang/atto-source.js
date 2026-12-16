# SQLite capability mutation port v1

Node-only independent SQLite reference with fixed trusted path/owner/capability and persisted count/payload retention bounds; distinct database format from atto-db, no synchronization or receipt compaction. Replay before quota; atomic fence and publication; strict UTF-8 and private-memory bounds for narrow Wasm import. Test fixture is hand-encoded actual Wasm, NOT Atto compiler output. No browser storage, network, async scheduling or zero-GC claim. Host must authorize path and identity and not expose port or capability object to guest JS. This is distinct from refund ledger PR #860/#855/#863. Proposed profile, not normative contract.

Durable port requires actual WAL and synchronous=FULL readback before owner claim; :memory: fails closed. Additional tests deny shared Wasm memory, oversized identifier/payload and invalid output before any mutation. These tests use a real disk SQLite database, but do not certify power-loss durability or tenant isolation against hostile filesystem access.

Direct C/Node differential compares actual status/version/sequence over every length-four trace of six operations in two count/byte quota configurations. Only the mutation profile before any ACK is compared: native pending quota and Node retained quota diverge after ACK; schemas are not interchangeable. Provider pinned at 72a78b82f57f25788572b9ed740622c277ff281b. No guest/compiler claim.

## Dispatcher admission profile

A separate trusted admission function checks a host grant, module budget, exact import names/kinds and absence of start section, then links with private bounded memory before opening/claiming SQLite. Revocation disables the import before closing. This is a narrow fixture ABI, not a general Wasm sandbox or compiler lowering; function signature validation, full module resource/fuel limits and real actor dispatcher wiring remain future work. Tests require denied grants/link/start to create no database and retained exports to fail after revocation.

The typed import trampoline enforces exactly (i32,i32,i32,i32,i32,i64,i32,i32,i32)->i32 through engine linking. Incompatible revision or return types are rejected before opening SQLite. General module resource/fuel and actor dispatcher remain outside this profile.
