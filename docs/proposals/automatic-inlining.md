# Automatic inlining (draft)

Preserve receiver binding, argument order, async scheduling and exception behavior; inspect emitted JS independently of engine inlining.

Acceptance: audit existing passes, compare optimized and baseline behavior, require structural evidence, preserve observable effects, reject unsupported cases, bound optimization growth. Coordinate with atto-spec #625 and atto-platform-conformance #1747. No implementation or tests claimed.
