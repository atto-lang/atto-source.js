#!/bin/sh
# From the JS checkout pass formal-verification and LLVM checkout paths.
set -eu
formal=$1/experiments/rir1
llvm=$2
d=$(mktemp -d)
trap 'rm -rf "$d"' EXIT
flags='-std=c11 -Wall -Wextra -Werror -O2'
gcc $flags "$formal/check-rir2.c" -o "$d/check"
gcc $flags "$formal/check-rir2-llvm.c" -o "$d/check-llvm"
gcc $flags "$formal/compile-rir2.c" -lLLVM-19 -o "$d/compile"
g++ -std=c++17 -Wall -Wextra -Werror -O2 "$llvm/experiments/rir2.cpp" -o "$d/emit"
printf 'RIR2 64 02\na0001\nx0001\n' > "$d/expected"
node --jitless --input-type=module - > "$d/actor.rir" <<'JS'
import {readFileSync} from 'node:fs';
import {compile_reversible_counter} from './src/transpile-worker.mjs';
process.stdout.write(compile_reversible_counter(readFileSync('tests/reversible-counter.atto','utf8')).rir);
JS
cmp "$d/expected" "$d/actor.rir"
"$d/emit" < "$d/actor.rir" > "$d/step.ll"
"$d/check-llvm" "$d/expected" "$d/step.ll"
"$d/compile" "$d/step.ll" "$d/step.o"
gcc $flags tests/reversible-counter-native.c "$d/step.o" -o "$d/native"
"$d/native"
RIR2_CHECKER="$d/check" node --jitless --test tests/reversible-counter.test.mjs
