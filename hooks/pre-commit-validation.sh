#!/bin/bash
# Pre-Commit Hook: Run validation before git commit
#
# Registered as a PreToolUse hook with matcher "Bash" (a matcher is tested against the tool NAME only, so a
# permission-rule pattern like "Bash(git commit:*)" never matched). The command is read from the hook JSON on stdin:
# anything that is not a `git commit` returns 0 at once (a plain bash check, no process). A commit is found with the same
# splitter the blocking hooks use (hooks/lib/commit-scan.mjs): `a && git commit`, `git -C d commit`, `cd d && git commit`,
# `git -c k=v commit` count; `git log --grep commit`, `echo "git commit"`, `git commit-tree` do not. Validation runs in
# the repo the commit targets (hook cwd, followed through cd and -C). Without stdin JSON (direct run, the Copilot port)
# it validates the current directory. FAILURE EXITS 2 (the only code that blocks) and prints the failing command's
# output tail (60 lines, 8 KB) on stderr. A hook timeout is not a block: Claude Code lets the tool call proceed.
#
# FAIL CLOSED ON TIME: a hook that hits its registered timeout (600 s in plugin.json) is cancelled by Claude Code and the
# commit goes through unvalidated. So the validation itself is bounded below that: PCV_LIMIT_MAX = 570 s in TOTAL across
# every check of every repo of the command. On expiry the whole process group of the check is killed (TERM, then KILL after
# 1 s) and the hook exits 2 saying validation did not finish and was NOT passed. SCAFFOLDING_PCV_TIMEOUT=<seconds> lowers
# the limit (tests); it can never raise it above PCV_LIMIT_MAX. No coreutils `timeout` (absent on macOS): bash job control
# (`set -m`) gives each job its own process group; works on bash 3.2.
#
# VALIDATION THAT COULD NOT START IS NOT A RED SUITE: a missing tool or package manager (exit 126/127, make's "Error 127"),
# pytest exit 5 (no tests collected) and npm's own placeholder script (package.json "test" is exactly
# echo "Error: no test specified" && exit 1; output text is never matched) warn on stderr and allow the commit.
# A failing suite blocks. EVERY block message names the per-repo opt-out: git config scaffolding.precommitValidation false
#
# This gate guards against FORGETTING to validate; it is not a security boundary and has no general shell interpreter.
# Where a commit runs is read statically from the command: `cd` (scoped to its ( ) group; an absolute path makes an unknown
# directory known again), `git -C`, and the hook cwd; validation runs in the `git rev-parse --show-toplevel` of that directory.
# The same repo named twice keeps the stricter decision. Comments, heredoc bodies and quoted strings are not commands (a
# `$( )` inside a quoted string is). package.json scripts are read with node.
# Exactly `$PWD`, `${PWD}`, `$(pwd)` and `$(git rev-parse --show-toplevel)` as a target resolve to the current repository;
# every other substitution stays unresolved (see KNOWN LIMITS).
# KNOWN LIMITS (the commit is then ALLOWED, nothing is validated): a target that is not static text (`cd $D`, `git -C $D`,
# `cd -`, `pushd`/`popd`, `--git-dir`/`--work-tree`, `cd "$(...)"`) until an absolute `cd`/`-C` follows; aliases and shell
# functions; a `cd` inside `bash -c`/`eval` followed by a commit outside it; `find -exec git commit`; scripts run from files;
# git hooks calling `git commit`; heredoc/quote edge cases the splitter does not model (an unparsable command that mentions
# git commit is validated in the directory known so far).
#
# Skipped, with a printed reason: branches team/* and team-work/* (the /scaffolding:team workflow commits there while
# rounds are legitimately red; its own check alone decides "done"; also when the same command creates such a branch with
# `git switch -c` / `git checkout -b|-B` team/... or team-work/... and commits on it), and the local opt-out below.
#
# Framework-agnostic variant (scaffolding).
# Detects the project's own validation entrypoint by convention and runs
# the FIRST match only (no stacking). If nothing is detected, warns and
# passes (non-blocking).
#
# Detection priority:
#  1. Makefile target: test / check / validate
#  2. justfile recipe: test / check / validate
#  3. package.json script: validate / test (via pnpm/yarn/bun/npm by lockfile)
#  4. Python: pyproject.toml or pytest.ini/setup.cfg + pytest available
#  5. Rust: Cargo.toml -> cargo test
#  6. Go: go.mod -> go test ./...
#  7. PHP: composer.json "test" script -> composer test
#  8. JVM: ./gradlew test or ./mvnw test
#
# Skipped entirely when the staged changes (deletions included) are only CI
# config under .github/ or .gitea/. Everything else (docs, generic yml) is still
# validated. Nothing staged -> normal behavior.
#
# Per-repo opt-out (local git config, nothing committed):
#   git config scaffolding.precommitValidation false
# Any other value, or unset, leaves validation on.
#
# Additionally: when the repo is the scaffolding plugin itself
# (.claude-plugin/plugin.json present), also runs validators/validate-skill.sh
# and validators/validate-agent-frontmatter.sh.

PCV_LIMIT_MAX=570   # must stay below the "timeout" registered for this hook in plugin.json / settings.json (tested)
bounded() { # <dir> <trust-staged 0|1>: run this script's per-repo validation in <dir> under the shared deadline
    local dir="$1" skip="$2" left pid wd flag rc
    left=$((PCV_DEADLINE - SECONDS))
    [ "$left" -ge 1 ] || left=1
    flag="$(mktemp 2>/dev/null)" || flag=""
    set -m
    (cd "$dir" && SCAFFOLDING_PCV_REPO=1 SCAFFOLDING_PCV_BRANCH="${SCAFFOLDING_PCV_BRANCH:--}" SCAFFOLDING_PCV_TRUST_STAGED="$skip" SCAFFOLDING_PCV_LIMIT="$PCV_LIMIT" exec bash "$SELF" </dev/null) &
    pid=$!
    PCV_PID=$pid
    ( sleep "$left"; [ -z "$flag" ] || : > "$flag.expired"; kill -TERM -- "-$pid" 2>/dev/null ) &
    wd=$!
    PCV_WD=$wd
    set +m
    wait "$pid"; rc=$?
    kill -- "-$wd" 2>/dev/null; wait "$wd" 2>/dev/null
    PCV_PID=""; PCV_WD=""
    if [ -n "$flag" ] && [ -e "$flag.expired" ]; then
        sleep 1; kill -KILL -- "-$pid" 2>/dev/null   # stragglers that ignored TERM
        rm -f "$flag" "$flag.expired"
        echo "BLOCKED: pre-commit validation in $dir did not finish within $PCV_LIMIT s (limit for all checks of this command) and was NOT passed. The check was stopped, so the commit is refused. Run the check yourself, or turn the gate off for this repo: git config scaffolding.precommitValidation false" >&2
        return 2
    fi
    [ -z "$flag" ] || rm -f "$flag"
    return "$rc"
}
# --- Dispatcher: decide whether this call is a commit, and where (skipped in the per-repo run below) ---
if [ -z "${SCAFFOLDING_PCV_REPO:-}" ]; then
    SELF="${BASH_SOURCE[0]}"; unset SCAFFOLDING_PCV_BRANCH
    PCV_LIMIT="${SCAFFOLDING_PCV_TIMEOUT:-$PCV_LIMIT_MAX}"
    # digits only and at most 4 of them, read as DECIMAL (08 is not octal); anything else, 0 or above the maximum -> the default (never "no limit")
    case "$PCV_LIMIT" in ''|*[!0-9]*) PCV_LIMIT=$PCV_LIMIT_MAX ;; esac
    [ "${#PCV_LIMIT}" -le 4 ] || PCV_LIMIT=$PCV_LIMIT_MAX
    PCV_LIMIT=$((10#$PCV_LIMIT))
    if [ "$PCV_LIMIT" -gt "$PCV_LIMIT_MAX" ] || [ "$PCV_LIMIT" -lt 1 ]; then PCV_LIMIT=$PCV_LIMIT_MAX; fi
    PCV_DEADLINE=$((SECONDS + PCV_LIMIT)); PCV_PID=""; PCV_WD=""
    trap '[ -z "$PCV_PID" ] || kill -KILL -- "-$PCV_PID" 2>/dev/null; [ -z "$PCV_WD" ] || kill -KILL -- "-$PCV_WD" 2>/dev/null' EXIT
    trap 'exit 2' TERM INT HUP
    INPUT=""
    [ -t 0 ] || INPUT="$(cat)"
    case "$INPUT" in
        *'"command"'*)
            # Hook input with a command: nothing mentioning "commit" can be a commit -> cheap exit, no process started.
            case "$INPUT" in *commit*) ;; *) exit 0 ;; esac
            LIB="${BASH_SOURCE[0]%/*}"; [[ "$LIB" == "${BASH_SOURCE[0]}" ]] && LIB=.; LIB="$LIB/lib"
            command -v node >/dev/null 2>&1 || { echo "scaffolding: node not found, pre-commit-validation not enforced" >&2; exit 0; }
            SCAN="$(printf '%s' "$INPUT" | node "$LIB/hook-io.mjs" commit-scan 2>/dev/null)" || SCAN=""
            [ "${SCAN%%$'\n'*}" = commit ] || exit 0
            # one line per commit: <trust-staged 0|1> TAB <branch -|team|other> TAB <dir>. Resolve each dir to its repo top level,
            # then decide once per repo, keeping the STRICTER decision when a repo appears more than once.
            rc=0; seen=""; ROWS=""
            while IFS=$'\t' read -r skip br dir; do
                [ -n "$dir" ] || continue
                if [ ! -d "$dir" ]; then echo "[skip] commit target $dir does not exist" >&2; continue; fi
                top="$(cd "$dir" && git rev-parse --show-toplevel 2>/dev/null)" || { echo "[skip] $dir is not a git repository" >&2; continue; }
                ROWS="$ROWS$skip"$'\t'"$br"$'\t'"$top"$'\n'
            done <<< "${SCAN#*$'\n'}"
            while IFS=$'\t' read -r _ _ top; do
                [ -n "$top" ] || continue
                case "$seen" in *"|$top|"*) continue ;; esac
                seen="$seen|$top|"
                trust=1; bm=""
                while IFS=$'\t' read -r s2 b2 t2; do
                    [ "$t2" = "$top" ] || continue
                    [ "$s2" = 1 ] || trust=0
                    case "$b2" in
                        other) bm=other ;;
                        team) [ -n "$bm" ] || bm=team ;;
                        *) [ "$bm" = other ] || bm="-" ;;
                    esac
                done <<< "$ROWS"
                SCAFFOLDING_PCV_BRANCH="$bm" bounded "$top" "$trust" || rc=$?
            done <<< "$ROWS"
            exit "$rc"
            ;;
    esac
    # No command in the input (direct run, Copilot port, tests): validate the current directory, bounded the same way.
    top="$(git rev-parse --show-toplevel 2>/dev/null)" || top="$PWD"
    bounded "$top" 1; exit $?
fi

echo ""
echo "Running pre-commit validation (time limit ${SCAFFOLDING_PCV_LIMIT:-?} s in total)..."
echo ""

# Branches the /scaffolding:team workflow commits to between rounds; its own check decides "done". No other bypass.
BRANCH="$(git symbolic-ref --short -q HEAD 2>/dev/null || true)"
# SCAFFOLDING_PCV_BRANCH: team = the same command creates a team/ or team-work/ branch first; other = it switches to some other
# branch (the current one is then irrelevant); - = the current branch decides.
case "${SCAFFOLDING_PCV_BRANCH:--}" in
    team) BRANCH="team/(created by this command)" ;;
    other) BRANCH="" ;;
esac
case "$BRANCH" in
    team/*|team-work/*)
        echo "[skip] branch $BRANCH is a /scaffolding:team workflow branch: the workflow's own check decides, not this gate"
        exit 0
        ;;
esac

OPTOUT="git config scaffolding.precommitValidation false"
run_check() {
    # run_check <label> <cmd...>
    local label="$1"
    shift
    echo "[$label] running: $*"
    local out rc
    out=$(mktemp) || out=/dev/null
    "$@" >"$out" 2>&1
    rc=$?
    if [ "$rc" -eq 0 ]; then
        echo "[$label] validation passed"
    elif [ "$rc" -eq 126 ] || [ "$rc" -eq 127 ] \
        || { [ "$label" = make ] && grep -Eq 'Error 12[67]$' "$out" 2>/dev/null; } \
        || { [ "$label" = pytest ] && [ "$rc" -eq 5 ]; } \
        || [ "${PCV_PLACEHOLDER:-}" = 1 ]; then
        # the validation could not START (tool or package manager missing, npm's placeholder script, pytest found no tests): not a failing suite
        echo "[warn] [$label] validation could not run (exit $rc: a tool is missing, the test script is the npm placeholder, or there are no tests) -- NOT validated, commit allowed. Last lines:" >&2
        tail -n 5 "$out" >&2
    else
        echo "[$label] validation failed (exit $rc) -- fix errors before committing. Last lines of its output:" >&2
        tail -n 60 "$out" | tail -c 8000 >&2
        echo "BLOCKED: $label validation failed. To skip validation for this repo: $OPTOUT" >&2
        [ "$out" = /dev/null ] || rm -f "$out"
        exit 2
    fi
    [ "$out" = /dev/null ] || rm -f "$out"
}

# True only when something is staged and every staged path (deletions included)
# is under .github/ or .gitea/. Runs in the hook's cwd, the same dir the validation uses.
only_ci_config_staged() {
    local f n=0
    while IFS= read -r f; do
        [ -n "$f" ] || continue
        n=$((n + 1))
        case "$f" in
            .github/*|.gitea/*) ;;
            *) return 1 ;;
        esac
    done < <(git diff --cached --name-only 2>/dev/null)
    [ "$n" -gt 0 ]
}

if [ "${SCAFFOLDING_PCV_TRUST_STAGED:-1}" = 1 ] && only_ci_config_staged; then
    echo "[skip] only .github/.gitea changes staged -- skipping validation"
    exit 0
fi

if [ "$(git config --get scaffolding.precommitValidation 2>/dev/null)" = "false" ]; then
    echo "[skip] local validation disabled for this repo (git config scaffolding.precommitValidation=false)"
    exit 0
fi

# --- Detect and run the project's own validation (first match only) ---

detect_and_run() {
    # 1. Makefile targets
    if [ -f "Makefile" ]; then
        for target in test check validate; do
            if make -n "$target" >/dev/null 2>&1; then
                run_check "make" make "$target"
                return 0
            fi
        done
    fi

    # 2. justfile recipes
    if { [ -f "justfile" ] || [ -f "Justfile" ]; } && command -v just >/dev/null 2>&1; then
        for recipe in test check validate; do
            if just --summary 2>/dev/null | tr ' ' '\n' | grep -qx "$recipe"; then
                run_check "just" just "$recipe"
                return 0
            fi
        done
    fi

    # 3. package.json scripts (validate preferred over test)
    if [ -f "package.json" ]; then
        local pm="npm"
        if [ -f "pnpm-lock.yaml" ]; then pm="pnpm"
        elif [ -f "yarn.lock" ]; then pm="yarn"
        elif [ -f "bun.lockb" ] || [ -f "bun.lock" ]; then pm="bun"
        fi
        # the script is read with node (a "test" inside devDependencies or a string is not a script); npm's own placeholder is matched exactly
        for script in validate test; do
            body="$(node -e 'try{const s=require("./package.json").scripts;const v=s&&s[process.argv[1]];if(typeof v==="string"){process.stdout.write(v);process.exit(0)}}catch(e){}process.exit(3)' "$script" 2>/dev/null)" || continue
            PCV_PLACEHOLDER=0
            [ "$body" = 'echo "Error: no test specified" && exit 1' ] && PCV_PLACEHOLDER=1
            run_check "$pm" "$pm" run "$script"
            return 0
        done
    fi

    # 4. Python: pytest by convention
    if [ -f "pyproject.toml" ] || [ -f "pytest.ini" ] || [ -f "setup.cfg" ]; then
        local venv=""
        for candidate in venv .venv app/backend/venv backend/venv; do
            if [ -f "$candidate/bin/activate" ]; then
                venv="$candidate"
                break
            fi
        done
        if [ -n "$venv" ]; then
            # shellcheck disable=SC1090,SC1091
            source "$venv/bin/activate"
        fi
        if command -v pytest >/dev/null 2>&1; then
            run_check "pytest" pytest
            return 0
        fi
    fi

    # 5. Rust
    if [ -f "Cargo.toml" ] && command -v cargo >/dev/null 2>&1; then
        run_check "cargo" cargo test
        return 0
    fi

    # 6. Go
    if [ -f "go.mod" ] && command -v go >/dev/null 2>&1; then
        run_check "go" go test ./...
        return 0
    fi

    # 7. PHP composer
    if [ -f "composer.json" ] && command -v composer >/dev/null 2>&1 \
        && grep -q '"test"[[:space:]]*:' composer.json 2>/dev/null; then
        run_check "composer" composer test
        return 0
    fi

    # 8. JVM wrappers
    if [ -x "./gradlew" ]; then
        run_check "gradle" ./gradlew test
        return 0
    fi
    if [ -x "./mvnw" ]; then
        run_check "maven" ./mvnw test
        return 0
    fi

    return 1
}

if ! detect_and_run; then
    echo "[warn] no validation entrypoint detected (Makefile/justfile/package.json/pytest/cargo/go/composer/gradlew/mvnw) -- skipping (non-blocking)"
fi

# --- Scaffolding plugin self-validation ---
if [ -f ".claude-plugin/plugin.json" ]; then
    echo ""
    echo "[scaffolding] plugin repo detected -- running plugin validators"
    if [ -x "validators/validate-skill.sh" ] && [ -d "skills" ]; then
        for skill in skills/*/SKILL.md; do
            [ -f "$skill" ] || continue
            if ! ./validators/validate-skill.sh "$skill" >/dev/null 2>&1; then
                echo "[validate-skill] FAILED: $skill" >&2
                ./validators/validate-skill.sh "$skill" 2>&1 | tail -n 60 | tail -c 8000 >&2
                echo "BLOCKED: plugin skill validation failed. To skip validation for this repo: $OPTOUT" >&2
                exit 2
            fi
        done
        echo "[validate-skill] all skills passed"
    fi
    if [ -x "validators/validate-agent-frontmatter.sh" ] && [ -d "agents" ]; then
        run_check "validate-agent-frontmatter" ./validators/validate-agent-frontmatter.sh agents/
    fi
fi

echo ""
echo "All applicable validation checks passed."
echo ""

exit 0
