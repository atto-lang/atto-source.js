#!/usr/bin/env bash
set -euo pipefail
test "$#" = 1
printf '%s\n' \
  guard_equivalence unsat \
  negative_never_admitted unsat \
  safe_count_is_in_range unsat \
  admitted_count_preserved unsat \
  arithmetic_shift_sign_complement unsat \
  arithmetic_shift_sign_preserved unsat \
  mutant_mask_invalid_count sat \
  mutant_signed_upper_bound_only sat \
  mutant_logical_instead_of_arithmetic sat \
  mutant_inclusive_64 sat | diff - "$1"
echo 'SHIFT_PROOF_PASS 6 UNSAT 4 SAT'
