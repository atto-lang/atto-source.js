#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")"
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
proof_work=$(mktemp -d)
trap 'rm -rf "$work" "$proof_work"' EXIT
(
    cd ../..
    rustc --edition=2021 -D warnings --test formal/replay_abstract_model_suite.rs -o "$proof_work/model-tests"
    "$proof_work/model-tests"
    for opt in 0 3; do
        rustc --edition=2021 -D warnings -C opt-level="$opt" formal/replay_abstract_model_suite.rs -o "$proof_work/model-replay"
        "$proof_work/model-replay" q15_neon
    done
)
rm -rf "$proof_work"
cc=aarch64-linux-gnu-gcc
for opt in 0 2; do
    "$cc" -std=c11 -march=armv8-a+simd -Wall -Wextra -Werror -static -O"$opt" reference.c -o "$work/ref"
    aarch64-linux-gnu-objdump -d "$work/ref" > "$work/dis"
    grep -Eq '\b(saddlp|sadalp)\b' "$work/dis"
    test "$(qemu-aarch64 "$work/ref")" = 'NEON_REFERENCE_PASS checks=487144'
    echo "NEON_REFERENCE_PASS GCC AArch64 QEMU O$opt checks=487144"
done
for m in NARROW UNSIGNED; do
    "$cc" -std=c11 -march=armv8-a+simd -Wall -Wextra -Werror -static -O2 -DMUTANT_"$m" reference.c -o "$work/mutant"
    set +e
    qemu-aarch64 "$work/mutant" > "$work/$m.log" 2>&1
    rc=$?
    set -e
    test "$rc" = 1
    grep -q '^FAIL pair' "$work/$m.log"
    printf 'NEON_COMPILED_MUTANT_DETECTED %s ' "$m"
    cat "$work/$m.log"
done
echo Q15_NEON_REFERENCE_ONLY_PASS
