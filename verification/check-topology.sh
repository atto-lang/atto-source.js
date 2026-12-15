#!/usr/bin/env bash
set -euo pipefail
export LC_ALL=C
test "$#" = 2
base=$(cat -- "$1")
scratch=$(mktemp -d -- "$2/topology.XXXXXXXX")
trap 'rm -rf -- "$scratch"' EXIT
solve() {
  timeout 40s z3 -T:30 -smt2 "$1" > "$scratch/out" 2> "$scratch/err"
  test ! -s "$scratch/err"
  mapfile -t results < "$scratch/out"
  test "${#results[@]}" = 15
  local v
  for v in "${results[@]}"; do [[ "$v" == sat || "$v" == unsat ]]; done
  printf '%s\n' "${results[@]}" | diff - "$scratch/out"
}
solve "$1"
printf '%s\n' unsat unsat unsat unsat unsat unsat unsat unsat unsat sat sat sat sat sat sat | diff - "$scratch/out"
echo 'TOPOLOGY_BASE_PASS 9 UNSAT 6 SAT'
mutant() {
  local name=$1 old=$2 new=$3 index=$4 before after
  [[ "$base" == *"$old"* && "$old" != "$new" ]]
  before=${base%%"$old"*}
  after=${base#*"$old"}
  [[ "$after" != *"$old"* ]]
  (( index >= 0 && index < 9 ))
  printf '%s%s%s\n' "$before" "$new" "$after" > "$scratch/mutant.smt2"
  solve "$scratch/mutant.smt2"
  test "${results[index]}" = sat
  printf 'TOPOLOGY_MUTANT_DETECTED %s %s\n' "$name" "$((index+1))"
}
mutant duplicate-owner '(= oc 1) ov (= ac 1) av' '(>= oc 1) ov (= ac 1) av' 2
mutant duplicate-attachment '(= ac 1) av))' '(>= ac 1) av))' 3
mutant foreign-owner '(ite (and localOwner canonical) 1 0)' '(ite canonical 1 0)' 5
mutant foreign-attachment '(ite (and localAttachment schemaOK) 1 0)' '(ite schemaOK 1 0)' 6
mutant ignore-owner-kind '(= oc 1) ov (= ac 1) av' '(= oc 1) (= ac 1) av' 2
mutant ignore-pins '(and pinsOK scopeOK complete (= oc 1) ov (= ac 1) av)' '(and scopeOK complete (= oc 1) ov (= ac 1) av)' 4
mutant incomplete-scan '(and pinsOK scopeOK complete (= oc 1) ov (= ac 1) av)' '(and pinsOK scopeOK (= oc 1) ov (= ac 1) av)' 4
echo 'TOPOLOGY_PASS 9 UNSAT 6 SAT 7 MUTANTS'
