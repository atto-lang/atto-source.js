#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")"
test "$(git hash-object finish.smt2)" = 39567e3fc1f4ef88e1a2720d7700c4236c424d45
test "$(git hash-object reference.c)" = 9dbb88adaa4b40fac2186b5226635ff66f99205b
proof_work=$(mktemp -d)
trap 'rm -rf "$proof_work"' EXIT
(
    cd ../..
    rustc --edition=2021 -D warnings --test formal/replay_abstract_model_suite.rs -o "$proof_work/model-tests"
    "$proof_work/model-tests"
    for opt in 0 3; do
        rustc --edition=2021 -D warnings -C opt-level="$opt" formal/replay_abstract_model_suite.rs -o "$proof_work/model-replay"
        "$proof_work/model-replay" q15_finish
    done
)
rm -rf "$proof_work"
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
for cc in gcc clang; do
    for opt in 0 2; do
        "$cc" -std=c11 -Wall -Wextra -Werror -O"$opt" reference.c -o "$work/ref"
        test "$("$work/ref")" = 'MACHINE_FINISH_REFERENCE_PASS checks=1245192'
        echo "MACHINE_FINISH_REFERENCE_PASS $cc O$opt checks=1245192"
    done
done
clang -std=c11 -Wall -Wextra -Werror -O1 -g -fsanitize=address,undefined -fno-sanitize-recover=all reference.c -o "$work/ref"
test "$("$work/ref")" = 'MACHINE_FINISH_REFERENCE_PASS checks=1245192'
echo 'MACHINE_FINISH_REFERENCE_PASS clang ASan/UBSan checks=1245192'
for m in NO_BIAS BIAS_PLUS_ONE LOGICAL_SHIFT NO_CLAMP; do
    gcc -std=c11 -Wall -Wextra -Werror -O2 -DMUTANT_"$m" reference.c -o "$work/mutant"
    set +e
    "$work/mutant" >"$work/$m.log" 2>&1
    rc=$?
    set -e
    test "$rc" = 1
    grep -q '^FAIL ' "$work/$m.log"
    printf 'MACHINE_FINISH_COMPILED_MUTANT_DETECTED %s ' "$m"
    cat "$work/$m.log"
done
echo 'Q15_MACHINE_FINISH_REFERENCE_ONLY_PASS'
