#!/usr/bin/env bash
set -euo pipefail
export LC_ALL=C
test "$#" = 2
model=$1
scratch=$(mktemp -d -- "$2/stride-mutants.XXXXXXXX")
trap 'rm -rf -- "$scratch"' EXIT
# Read source as text; the pinned model is a trusted repository fixture.
base=$(cat -- "$model")
check_mutant() {
  local name=$1 old=$2 new=$3 index=$4 before after
  [[ "$base" == *"$old"* && "$old" != "$new" ]]
  before=${base%%"$old"*}
  after=${base#*"$old"}
  [[ "$after" != *"$old"* ]]
  printf '%s%s%s\n' "$before" "$new" "$after" > "$scratch/$name.smt2"
  timeout 60s z3 -smt2 "$scratch/$name.smt2" > "$scratch/result" 2> "$scratch/errors"
  test ! -s "$scratch/errors"
  local -a results
  mapfile -t results < "$scratch/result"
  test "${#results[@]}" = 11
  local value
  for value in "${results[@]}"; do
    [[ "$value" == sat || "$value" == unsat ]]
  done
  printf '%s\n' "${results[@]}" | diff - "$scratch/result"
  test "${results[index]}" = sat
  printf 'WIDENED_STRIDE_MUTANT_DETECTED %s query=%s\n' "$name" "$((index+1))"
}
check_mutant narrow_negation_bound '(> delta 2147483648)' '(> delta 2147483647)' 0
check_mutant missing_product_lower_bound '(<= q p)' true 2
check_mutant missing_remainder_upper_bound '(< r m)' true 3
check_mutant cap_65 '(<= k 64)' '(<= k 65)' 8
check_mutant narrow_terminal_sum '(> (+ s (* k delta)) 139586437119)' '(> (+ s (* k delta)) 139586437118)' 9
printf '%s\n' 'WIDENED_STRIDE_MUTATION_PASS detected=5'
