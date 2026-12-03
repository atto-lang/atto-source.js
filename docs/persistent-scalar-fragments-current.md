# Persistent scalar fragment forward-port (ATTO-105)

Selective forward-port of #398 on the consolidated #438 stack. The existing
validated scalar emitter is extracted without changing its template or output
logic. The Node-only entry point persists one bounded, authenticated generation
of relocatable templates using the existing trusted artifact store. Current
source and IR validation, current slot substitution and export generation
always run. Identical shape reuse may span declarations. A failed source build
does not publish. Installation closure, owner, unit, target, configuration,
toolchain and current ledger admission bind the generation.

Scope: Linux x86-64 trusted host, closed scalar wrapping arithmetic, no imports,
no persistent semantic/type-checking reuse, no hostile signing host claim.
The host must provide an independently pinned immutable compiler installation
and current ledger, and serialize epoch rotation. A cache receipt is not a
proof of provenance against its own signer. Concurrent builds may replace the
single retained generation; cache misses are legitimate. Cache publication
does not grant executable-loading authority. No new package export.

The separate #401 verified conversion work is not imported here: it depends on
obsolete conversion APIs and needs independent source-relation integration.
The whole-unit cache closure inventory now includes the extracted emitter.
