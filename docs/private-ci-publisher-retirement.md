# Private CI publisher retirement candidate

The repository's existing policy is deny-all: there are no active destinations
and the carrier contract inventory is empty. This change deliberately does
not introduce an alternate runner or broaden source-transfer permissions.

The old v3 publisher and its regression suite are retired from the active
tree, not translated into a functionally equivalent Rust publisher. Their
historical versions remain available in Git at the parent revision
`7f0fa29071d7229e0d20c8410ba48047e21ec203`. The legacy shell entrypoint
now always fails with an explicit denial, without attempting a transfer.
The old Python unit suite is replaced by narrower source-free Rust
regressions for this disabled state. The existing deny-all policy, its tests,
CODEOWNERS, and the repository tooling gate are unchanged.

Restoring a publisher would require a separate reviewed Rust implementation,
equivalent tests for the former supported capabilities, independently
reviewed destination authorization, and verified exact-tree execution.
No such approval or implementation is asserted here. Do not treat a green
source-free denial test as a successful export or compiler qualification.
