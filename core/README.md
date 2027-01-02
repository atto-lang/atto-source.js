# core

`perf_policy.atto` is a pinned copy from
[atto-common-source](https://github.com/atto-lang/atto-common-source), and so is
`stdlib/core/cmp.atto`. Change them there; `vendor/atto-stdlib/lock.json` names the version.

The shared modules `slice` and `iter` work on an `Array<int>`. The JavaScript compiler
does not accept array parameters yet, so they are not copied here.
