#!/usr/bin/env bash
set -euo pipefail
export LC_ALL=C
test "$#" = 2
base=$(cat -- "$1")
scratch=$(mktemp -d -- "$2/initializer.XXXXXXXX")
trap 'rm -rf -- "$scratch"' EXIT
solve() {
  timeout 60s z3 -smt2 "$1" > "$scratch/out" 2> "$scratch/err"
  test ! -s "$scratch/err"
  mapfile -t results < "$scratch/out"
  test "${#results[@]}" = 16
  local v
  for v in "${results[@]}"; do [[ "$v" == sat || "$v" == unsat ]]; done
  printf '%s\n' "${results[@]}" | diff - "$scratch/out"
}
solve "$1"
printf '%s\n' unsat unsat unsat unsat unsat unsat unsat unsat sat sat sat sat sat sat sat sat | diff - "$scratch/out"
mutant() {
  local name=$1 old=$2 new=$3 index=$4 before after
  [[ "$base" == *"$old"* && "$old" != "$new" ]]
  before=${base%%"$old"*}
  after=${base#*"$old"}
  [[ "$after" != *"$old"* ]]
  (( index >= 1 && index <= 8 ))
  printf '%s%s%s\n' "$before" "$new" "$after" > "$scratch/mutant.smt2"
  solve "$scratch/mutant.smt2"
  test "${results[index-1]}" = sat
  printf 'CHECKED_SCALAR_MUTANT_DETECTED %s %s\n' "$name" "$index"
}
mutant skip-trap '(ite active (ite ssa-ok (- 1) k) first)' '(ite active (- 1) first)' 3
mutant commit-overflow '(ite ssa-ok (store b k w) b)' '(ite active (store b k w) b)' 8
mutant wrong-destination '(ite ssa-ok (store b k w) b)' '(ite ssa-ok (store b l w) b)' 4
mutant replace-prior-trap '(ite active (ite ssa-ok (- 1) k) first)' '(ite active (ite ssa-ok (- 1) k) k)' 7
mutant wrong-right-operand '(define-fun y () Int (raw sub (select b l) (select b r)))' '(define-fun y () Int (raw sub (select b l) (select b l)))' 4
mutant no-wrap-correction '(define-fun w () Int (wrap y))' '(define-fun w () Int y)' 1
echo 'CHECKED_SCALAR_SEQUENCE_MUTATION_PASS 8 UNSAT 8 SAT 6 MUTANTS'
