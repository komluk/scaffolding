#!/usr/bin/env bash
# Run every hook test and the offline workflow tests; non-zero if any fails.
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
cd "$HERE/hooks" || exit 1
rc=0
for t in test-*.sh; do
    echo "=== $t"
    bash "$t" || rc=1
done
echo "=== workflows/team.test.mjs"
node --test "$HERE/workflows/team.test.mjs" "$HERE/workflows/team.review.test.mjs" "$HERE/workflows/team.review3.test.mjs" "$HERE/workflows/team.review4.test.mjs" "$HERE/workflows/team.review5.test.mjs" "$HERE/workflows/team.review6.test.mjs" "$HERE/workflows/team.prompts.test.mjs" "$HERE/workflows/team.integrate.test.mjs" "$HERE/workflows/team.review7.test.mjs" "$HERE/workflows/team.review8.test.mjs" "$HERE/workflows/team.review9.test.mjs" "$HERE/workflows/team.review10.test.mjs" || rc=1
exit $rc
