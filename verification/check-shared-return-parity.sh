#!/usr/bin/env bash
# Scoped compiler-host lifetime verification, not a guest certification.
set -euo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")/.."
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
node --test tests/shared-return-lifetime-v1.test.mjs | tee "$work/shared.log"
grep -F 'shared-return cases=497664 accepted=139320 infeasible=215496 unproven=142848 coincident-mask-denials=35712' "$work/shared.log"
echo 'SHARED_RETURN_HOST_PARITY_PASS cases=497664'
