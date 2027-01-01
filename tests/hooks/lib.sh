#!/usr/bin/env bash
# Tiny assertion helpers for the hook tests. Source this; call finish at the end.
# Tests build throwaway repos with `git -C "$T"`. An inherited GIT_DIR / GIT_WORK_TREE / GIT_INDEX_FILE (exported by
# an outer git: a hook, `git rebase --exec`, `git commit` running pre-commit) overrides -C and points those
# commands at the CALLER's repository. Drop every repo-location variable git itself exports.
unset GIT_DIR GIT_WORK_TREE GIT_INDEX_FILE GIT_OBJECT_DIRECTORY GIT_ALTERNATE_OBJECT_DIRECTORIES GIT_COMMON_DIR \
      GIT_NAMESPACE GIT_CEILING_DIRECTORIES GIT_DISCOVERY_ACROSS_FILESYSTEM GIT_PREFIX GIT_QUARANTINE_PATH
PASS=0
FAIL=0
# shellcheck disable=SC2034  # used by the sourcing test files
HOOKS_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/../../hooks" && pwd)"

ok()   { PASS=$((PASS + 1)); echo "  ok   - $1"; }
bad()  { FAIL=$((FAIL + 1)); echo "  FAIL - $1"; }
check() { local d="$1"; shift; if "$@"; then ok "$d"; else bad "$d"; fi; }

is_link_to() { [ -L "$1" ] && [ "$(readlink "$1")" = "$2" ]; }
has_file()   { [ -f "$1" ]; }
file_is()    { [ "$(cat "$1" 2>/dev/null)" = "$2" ]; }
file_is_str() { [ "$1" = "$2" ]; }
contains()   { printf '%s' "$1" | grep -qF -- "$2"; }

# Every test builds its sandbox with `T=$(mktmp) || exit 1`. The result must be an existing directory directly under the
# temp dir: `git -C ""` does NOT fail, it means "the current directory", so an empty sandbox path would run init/config/
# commit against whatever repository the test was started in.
mktmp() {
    local base="${TMPDIR:-/tmp}" d
    d=$(mktemp -d "$base/scaffolding-test.XXXXXX") || return 1
    case "$d" in "$base"/scaffolding-test.?*) [ -d "$d" ] || return 1 ;; *) return 1 ;; esac
    printf '%s\n' "$d"
}
# Second guard, for every git call of a test: an empty -C argument stops the test at once (in a subshell: that subshell).
git() {
    local a prev=""
    for a in "$@"; do
        if [ "$prev" = -C ] && [ -z "$a" ]; then
            echo "FATAL: git -C with an empty path (it would act on the current repository); the test sandbox is missing" >&2
            exit 1
        fi
        prev="$a"
    done
    command git "$@"
}

finish() {
    echo "passed=$PASS failed=$FAIL"
    [ "$FAIL" -eq 0 ]
}
