#!/usr/bin/env bash
set -euo pipefail
test "$(git hash-object --no-filters tests/fixtures/time-index-guest-v1/kernels.atto)" = "6bd600838bff940ea5dd56edfeba5103ab47e637"
test "$(git hash-object --no-filters tests/fixtures/time-index-guest-v1/main-suffix.atto)" = "284f60205de56dcb7637caf8befdc3641ce513fd"
work="$(mktemp -d)"
trap 'rm -rf -- "$work"' EXIT
cat tests/fixtures/time-index-guest-v1/kernels.atto tests/fixtures/time-index-guest-v1/main-suffix.atto > "$work/guest.atto"
node --input-type=module - "$work/guest.atto" <<'JS'
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {compileProgramV2,compileToProgramIRV2,compileProgramIRV2} from './src/program-v2.mjs';
const src=readFileSync(process.argv[2],'utf8');
const code=compileProgramIRV2(compileToProgramIRV2(src));
assert.equal(code,compileProgramV2(src));
const m=await import('data:text/javascript,'+encodeURIComponent(code));
assert.equal(m.main(),42n);
console.log('ATTO_TIME_INDEX_GUEST_PASS cases=32 backend=js');
JS
