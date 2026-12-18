# Draft: Measure ESM emission and host execution separately

Pin Node or other supported JS host, module mode and compiler tree. Measure source parsing/checking, ESM generation, process start and warm guest execution independently; record process RSS and artifact size. Reuse scalar differential adapter in parity-testing #62. Compare checked i64 overflow and observable actor ordering with common guest fixtures, preserve actual JS host GC boundaries. Run cold process versus persistent compilation explicitly; no hidden interpreter or fallback. Reject unsupported profile or permissions, record actual execution before publishing timings.

## Dependencies and gates
See [benchmark protocol](https://github.com/atto-lang/atto-benchmarks/pull/16), [syntax agreement](https://github.com/atto-lang/atto-spec/pull/522) and [evidence admission](https://github.com/atto-lang/atto-platform-conformance/pull/1264). Reconcile existing Atto and legacy work before coding. Exact-head execution required; this is a draft design, not tested support.
