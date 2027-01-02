#!/usr/bin/env bash
# Use the installed JS compiler CLI. The adapter translates only command
# line flags for the shared guest runners, leaving the source untouched.
set -euo pipefail
root="$(cd "$(dirname "$0")/.." && pwd)"
tensor="$(cd "${1:?atto-tensor}" && pwd)"
autograd="$(cd "${2:?atto-autograd}" && pwd)"
work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT
export ATTO_JS_CLI="$root/bin/oreslang-jsc.mjs"
cat > "$work/compiler" <<'SH'
#!/usr/bin/env bash
set -euo pipefail
[[ $# == 4 && $2 == -o && $4 == --emit=js ]]
exec node "$ATTO_JS_CLI" --dense-fp64 "$1" --out="$3"
SH
chmod +x "$work/compiler"
(cd "$root" && node --test tests/dense-fp64.test.mjs tests/bounded-fp64.test.mjs tests/ownership-bang-admission.test.mjs)
(cd "$tensor" && node tests/fp64-dense.mjs "$work/compiler" esm)
(cd "$autograd" && node test/fp64-tape.mjs "$work/compiler" esm "$tensor")
echo 'ATTO_JS_DENSE_PASS frontend=atto-source.js dense=74 tape=6'
