#!/usr/bin/env bash
# pre-commit-validation: skips when only .github/.gitea files are staged; otherwise still validates.
# shellcheck source=lib.sh
# shellcheck source-path=SCRIPTDIR
source "$(dirname "${BASH_SOURCE[0]}")/lib.sh" || exit 1
HOOK="$HOOKS_DIR/pre-commit-validation.sh"
SKIP_MSG="[skip] only .github/.gitea changes staged -- skipping validation"
[ "${1:-}" = --inner ] && INNER=1 || INNER=0
T=$(mktmp) || exit 1; trap 'rm -rf "$T"' EXIT

git -C "$T" init -q
git -C "$T" config user.email t@t
git -C "$T" config user.name t
# Failing validation entrypoint (./gradlew is detected by the hook; unlike make it needs no installed tool).
printf '#!/bin/sh\nexit 1\n' > "$T/gradlew"
chmod +x "$T/gradlew"
mkdir -p "$T/.github/workflows" "$T/.gitea/workflows"
echo 'on: push' > "$T/.github/workflows/x.yml"
echo 'on: push' > "$T/.gitea/workflows/y.yml"
echo 'services: {}' > "$T/docker-compose.yml"
echo '# readme' > "$T/README.md"
git -C "$T" add -A
git -C "$T" commit -qm init

run() { (cd "$T" && echo '{}' | bash "$HOOK" 2>&1); }
reset() { git -C "$T" reset -q --hard; git -C "$T" clean -qfd -e gradlew; }

echo "# skip"
git -C "$T" rm -q .github/workflows/x.yml
out=$(run); rc=$?
check "deleting only .github/workflows/x.yml -> exit 0" test "$rc" -eq 0
check "deletion prints skip message" contains "$out" "$SKIP_MSG"
reset
echo 'changed' >> "$T/.gitea/workflows/y.yml"
git -C "$T" add .gitea/workflows/y.yml
out=$(run); rc=$?
check "changing only .gitea/workflows/y.yml -> exit 0" test "$rc" -eq 0
check ".gitea change prints skip message" contains "$out" "$SKIP_MSG"
reset

echo "# validates"
echo 'changed' >> "$T/docker-compose.yml"
git -C "$T" add docker-compose.yml
out=$(run); rc=$?
check "only root docker-compose.yml -> exit 1" test "$rc" -eq 2
check "docker-compose.yml runs validation" contains "$out" "[gradle] running"
reset
echo 'changed' >> "$T/README.md"
git -C "$T" add README.md
out=$(run); rc=$?
check "only README.md -> exit 1" test "$rc" -eq 2
check "README.md runs validation" contains "$out" "[gradle] running"
reset
echo '# doc' >> "$T/README.md"
echo 'x' > "$T/app.js"
git -C "$T" add README.md app.js
out=$(run); rc=$?
check ".md + .js staged -> exit 1" test "$rc" -eq 2
reset
out=$(run); rc=$?
check "nothing staged -> validation runs, exit 1" test "$rc" -eq 2

echo "# local git config opt-out"
CFG_MSG="[skip] local validation disabled for this repo (git config scaffolding.precommitValidation=false)"
echo 'changed' >> "$T/README.md"
git -C "$T" add README.md
git -C "$T" config scaffolding.precommitValidation false
out=$(run); rc=$?
check "config false -> exit 0" test "$rc" -eq 0
check "config false prints skip message" contains "$out" "$CFG_MSG"
git -C "$T" config scaffolding.precommitValidation true
out=$(run); rc=$?
check "config other value -> validation runs, exit 1" test "$rc" -eq 2
check "config other value runs validation" contains "$out" "[gradle] running"
git -C "$T" config --unset scaffolding.precommitValidation
out=$(run); rc=$?
check "config unset -> validation runs, exit 1" test "$rc" -eq 2
reset

echo "# hook input: only a real git commit validates; exit 2 blocks; output tail on stderr"
hook() { # <command> [cwd] -> runs the hook with PreToolUse JSON; sets rc and out
    local j; j=$(printf '%s' "$1" | node "$HOOKS_DIR/lib/hook-io.mjs" quote)
    out=$(cd / && printf '{"tool_name":"Bash","tool_input":{"command":%s},"cwd":"%s"}' "$j" "${2:-$T}" | bash "$HOOK" 2>&1); rc=$?
}
echo 'changed' >> "$T/README.md"; git -C "$T" add README.md
printf '#!/bin/sh\necho "TEST-OUTPUT-LINE"\nexit 1\n' > "$T/gradlew"
hook 'git commit -m x'
check "git commit with a failing check -> exit 2" test "$rc" -eq 2
check "failure output reaches the model (stderr tail)" contains "$out" "TEST-OUTPUT-LINE"
check "failure says which command failed" contains "$out" "[gradle] validation failed (exit 1)"
for c in 'git add README.md && git commit -m x' 'cd . && git commit -m x' 'git -c user.name=z commit -m x' "git -C $T commit -m x" 'true; git commit -m x' 'git commit -am x'; do
    hook "$c"; check "blocked: $c" test "$rc" -eq 2
done
for c in 'git log --grep commit' 'echo "git commit"' 'git commit-tree abc' 'git status' 'ls commit' 'echo git commit >> notes'; do
    hook "$c"; check "not a commit, exit 0: $c" test "$rc" -eq 0
    check "not a commit, no validation run: $c" bash -c "! printf '%s' '$out' | grep -qF running"
done
hook 'cd /nonexistent-dir-x && git commit -m x'; check "commit target missing -> skip with a note, exit 0" bash -c "test $rc -eq 0"
echo "# the repo a commit targets, not the hook cwd"
T2=$(mktmp) || exit 1; git -C "$T2" init -q; printf '#!/bin/sh\nexit 0\n' > "$T2/gradlew"; chmod +x "$T2/gradlew"; echo a > "$T2/a"; git -C "$T2" add -A
hook "git -C $T2 commit -m x" "$T"; check "git -C <passing repo> from a failing cwd -> exit 0" test "$rc" -eq 0
hook "cd $T2 && git commit -m x" "$T"; check "cd <passing repo> && commit from a failing cwd -> exit 0" test "$rc" -eq 0
hook "git commit -m x" "$T2"; check "payload cwd decides when there is no cd/-C" test "$rc" -eq 0
echo "# staged detection: 'git add .. && git commit' is not skipped as 'only CI staged'"
reset; printf '#!/bin/sh\nexit 1\n' > "$T/gradlew"; echo 'changed' >> "$T/.github/workflows/x.yml"; git -C "$T" add .github/workflows/x.yml
hook 'git commit -m x'; check "only CI staged, plain commit -> skipped, exit 0" test "$rc" -eq 0
echo 'src' > "$T/app2.js"
hook 'git add app2.js && git commit -m x'; check "add && commit with only CI staged so far -> validation runs, exit 2" test "$rc" -eq 2
hook 'git commit -am x'; check "commit -a (index not trusted) -> validation runs, exit 2" test "$rc" -eq 2
reset; printf '#!/bin/sh\nexit 1\n' > "$T/gradlew"
echo "# team branches skip with a reason; every other branch validates"
echo x >> "$T/README.md"; git -C "$T" add README.md
for b in team/abc team/abc-2 team-work/abc/r1-alpha; do
    git -C "$T" checkout -q -B "$b"; hook 'git commit -m x'
    check "branch $b -> exit 0" test "$rc" -eq 0
    check "branch $b -> reason printed" contains "$out" "workflow branch"
done
for b in teamwork team-x feature/team/a main; do
    git -C "$T" checkout -q -B "$b"; hook 'git commit -m x'; check "branch $b is validated -> exit 2" test "$rc" -eq 2
done
git -C "$T" checkout -q -B master
reset
echo "# review: validation that could not START is not a red suite; real failures name the opt-out"
OPT="git config scaffolding.precommitValidation false"
reset; echo x >> "$T/README.md"; git -C "$T" add README.md
for code in 126 127; do
    printf '#!/bin/sh\necho "tool: not found"\nexit %s\n' "$code" > "$T/gradlew"
    hook 'git commit -m x'; check "exit $code (could not run) -> allowed with a warning" bash -c "test $rc -eq 0 && printf '%s' '$out' | grep -q 'could not run'"
done
printf '#!/bin/sh\necho boom\nexit 1\n' > "$T/gradlew"
hook 'git commit -m x'; check "a failing suite still blocks (exit 2)" test "$rc" -eq 2
check "the block message names the opt-out" contains "$out" "$OPT"
T3=$(mktmp) || exit 1; git -C "$T3" init -q; echo a > "$T3/a"; git -C "$T3" add -A
printf 'test:\n\tno-such-tool-xyz --run\n' > "$T3/Makefile"; git -C "$T3" add -A
hook "git commit -m x" "$T3"; check "make 'Error 127' (missing tool) -> allowed with a warning" bash -c "test $rc -eq 0 && printf '%s' '$out' | grep -q 'could not run'"
printf 'test:\n\tsh -c "exit 1"\n' > "$T3/Makefile"; git -C "$T3" add -A
hook "git commit -m x" "$T3"; check "make with a real failing test -> exit 2 with the opt-out" bash -c "test $rc -eq 2 && printf '%s' '$out' | grep -q 'scaffolding.precommitValidation false'"
rm -f "$T3/Makefile"; printf '{"scripts":{"test":"echo \\"Error: no test specified\\" && exit 1"}}\n' > "$T3/package.json"; git -C "$T3" add -A
hook "git commit -m x" "$T3"; check "npm placeholder 'no test specified' -> allowed with a warning" bash -c "test $rc -eq 0 && printf '%s' '$out' | grep -q 'could not run'"
printf '{"scripts":{"test":"echo real failure && exit 1"}}\n' > "$T3/package.json"; git -C "$T3" add -A
hook "git commit -m x" "$T3"; check "npm test that really fails -> exit 2" test "$rc" -eq 2
echo "# review: where the commit runs"
reset; printf "#!/bin/sh\nexit 1\n" > "$T/gradlew"; echo x >> "$T/README.md"; git -C "$T" add README.md; mkdir -p "$T/sub/dir"
hook 'git commit -m x' "$T/sub/dir"; check "commit from a subdirectory validates the repo top level -> exit 2" contains "$out" "[gradle] running"
hook "(cd $T2 && git status); git commit -m x" "$T"; check "cd inside ( ) does not leave the group: the commit is in the hook cwd (failing repo) -> exit 2" test "$rc" -eq 2
hook "(cd $T2 && git commit -m x)" "$T"; check "commit inside the ( ) group runs in the group's directory (passing repo) -> exit 0" test "$rc" -eq 0
hook "git -C $T commit -m x; git commit -m y" "$T"; check "same repo twice (-C and cwd): validated once, exit 2" bash -c "test $rc -eq 2 && test \$(printf '%s' '$out' | grep -c '\\[gradle\\] running') -eq 1"
reset; printf '#!/bin/sh\nexit 1\n' > "$T/gradlew"; echo x >> "$T/.github/workflows/x.yml"; git -C "$T" add .github/workflows/x.yml
hook 'git commit -m x && git commit -a -m y' "$T"; check "repeated repo: a plain commit would skip (only CI staged) but 'commit -a' in the same command keeps the stricter decision -> exit 2" test "$rc" -eq 2
reset; printf '#!/bin/sh\nexit 1\n' > "$T/gradlew"; echo x >> "$T/README.md"; git -C "$T" add README.md
for c in 'cd $D && git commit -m x' "pushd $T && git commit -m x" "git --git-dir=$T/.git commit -m x" 'git -C $D commit -m x' "cd $T && cd - && git commit -m x" "cd $T/\$D && git commit -m x"; do
    hook "$c" "$T2"; check "known limit, allowed and nothing validated (cwd is a passing repo, a failing repo is named): $c" bash -c "test $rc -eq 0 && ! printf '%s' '$out' | grep -qF 'validation failed'"
done
check "commit-scan: an unresolvable target yields no target at all" test "$(node -e "import('$HOOKS_DIR/lib/commit-scan.mjs').then(m=>console.log(JSON.stringify(m.commitTargets('cd \$D && git commit -m x','/w',''))))")" = "[]"
echo "# review: --dry-run / --help / -h are not commits"
for c in 'git commit --dry-run' 'git commit -h' 'git commit --help' 'git commit -m x --dry-run'; do
    hook "$c"; check "not a commit: $c" bash -c "test $rc -eq 0 && ! printf '%s' '$out' | grep -qF running"
done
echo "# review: the team integrator can create its branch and commit in one command; a switch away from a team branch is validated"
git -C "$T" checkout -q -B master; reset; printf '#!/bin/sh\nexit 1\n' > "$T/gradlew"; echo x >> "$T/README.md"; git -C "$T" add README.md
hook 'git switch -c team/t9 && git commit -m x'; check "switch -c team/<id> && commit (on master) -> skipped, exit 0" test "$rc" -eq 0
check "... and says why" contains "$out" "workflow branch"
hook 'git checkout -b team-work/t9/r1-a && git commit -m x'; check "checkout -b team-work/... && commit -> skipped, exit 0" test "$rc" -eq 0
hook 'git switch -c feature/x && git commit -m x'; check "switch -c to another branch && commit -> validated, exit 2" test "$rc" -eq 2
git -C "$T" checkout -q -B team/t9; hook 'git commit -m x'; check "on a team branch, plain commit -> skipped" test "$rc" -eq 0
hook 'git checkout master && git commit -m x'; check "on a team branch, 'git checkout master && git commit' is NOT skipped -> exit 2" test "$rc" -eq 2
git -C "$T" checkout -q -B master; reset
echo "# review 2: M absolute cd resets an unknown dir, comments; N heredocs/quotes are not commands, package.json via node, pytest 5; O exact placeholder; P decimal limit"
reset; printf '#!/bin/sh\nexit 1\n' > "$T/gradlew"; echo x >> "$T/README.md"; git -C "$T" add README.md
hook "echo \$(date) git commit done >> log.txt" "$T"; check "review 3: words after a \$( ) substitution of echo are not a commit (exit 0)" test "$rc" -eq 0
hook "echo \$(date) && git commit -m x" "$T"; check "review 3: a real commit after echo \$(date) && is still validated (exit 2)" test "$rc" -eq 2
hook "git commit -m x \$(true)" "$T"; check "review 3: a real commit with a \$( ) argument is still validated (exit 2)" test "$rc" -eq 2
hook "cd $T && out=\$(git commit -m x)" "$T2"; check "review 4 H: cd X && out=\$(git commit ...) validates X (exit 2)" test "$rc" -eq 2
hook "cd $T && x=\$(date) git commit -m x" "$T2"; check "review 4 H: cd X && VAR=\$(..) git commit validates X (exit 2)" test "$rc" -eq 2
hook "echo \$(a) \$(b) git commit -m a" "$T"; check "review 4 H: two substitutions after echo are still arguments (exit 0)" test "$rc" -eq 0
for pair in 'git -c user.name=$(whoami) commit -m x|git -c user.name="$(whoami)" commit -m x' 'timeout $(echo 60) git commit -m x|timeout "$(echo 60)" git commit -m x'; do
    u="${pair%%|*}"; qd="${pair#*|}"
    hook "$u" "$T"; ur=$rc; hook "$qd" "$T"; check "review 5 S6: unquoted \$( ) behaves like the quoted one and validates (exit 2): $u" bash -c "test $ur -eq 2 && test $rc -eq 2"
done
for c in 'cd "$(git rev-parse --show-toplevel)" && git commit -m x' 'cd $(git rev-parse --show-toplevel) && git commit -m x' 'git -C $(pwd) commit -m x' 'git -C "$PWD" commit -m x' 'cd $PWD && git commit -m x' 'cd "$(pwd)" && git commit -m x'; do
    hook "$c" "$T"; check "review 6: the current repository by \$(pwd) / \$PWD / \$(git rev-parse --show-toplevel) is validated (exit 2): $c" test "$rc" -eq 2
done
for c in 'cd $(mktemp -d) && git commit -m x' 'cd "$(pwd)/x" && git commit -m x' 'cd $(git rev-parse --show-cdup) && git commit -m x' 'cd "$(pwd; ls)" && git commit -m x'; do
    hook "$c" "$T"; check "review 6: every other substitution stays unresolved (allowed, nothing validated, exit 0): $c" test "$rc" -eq 0
done
hook 'cd $(mktemp -d) && git init -q && git commit -m x' "$T"; ur=$rc; hook 'cd "$(mktemp -d)" && git init -q && git commit -m x' "$T"
check "review 5 S6: cd \$(mktemp -d) is an unresolved directory like the quoted form: the commit is not validated against the wrong repository (exit 0, same as quoted)" bash -c "test $ur -eq 0 && test $rc -eq 0"
hook "cd \"\$X\"; ls; cd $T && git commit -m x" "$T2"; check "M: unknown dir then an absolute cd -> the commit is found and validated (exit 2)" test "$rc" -eq 2
hook "cd \$X && ls; git -C $T commit -m x" "$T2"; check "M: unknown dir then git -C <absolute> -> validated (exit 2)" test "$rc" -eq 2
hook "# don't
(cd $T2 && ls); git commit -m x" "$T"; check "M: an apostrophe in a comment does not unbalance the groups (exit 2)" test "$rc" -eq 2
hook "git commit -m x # (note" "$T"; check "M: an open paren in a trailing comment is ignored (exit 2)" test "$rc" -eq 2
hook "cat > notes.md <<'EOF'
Run the thing (see docs)
git commit -m x
EOF" "$T"; check "N: a heredoc body is data, not a commit (exit 0)" test "$rc" -eq 0
check "N: ... and nothing was run for it" bash -c "! printf '%s' \"\$1\" | grep -qF running" _ "$out"
hook "gh pr create --body \"\$(cat <<'EOF'
Say \"hi (x)\"
git commit was wrong
EOF
)\"" "$T"; check "N: a commit mentioned in a heredoc inside \$( ) in quotes is not a commit (exit 0)" test "$rc" -eq 0
hook "git commit -m \"\$(cat <<'EOF'
fix: don't (do \"it\")
EOF
)\"" "$T"; check "N: a real commit with a heredoc message is still validated (exit 2)" test "$rc" -eq 2
for c in "grep -rn 'git commit' ." 'rg "(git commit)" src' "echo '(git commit -m x)'"; do hook "$c" "$T"; check "N: quoted text is not a commit: $c" test "$rc" -eq 0; done
T4=$(mktmp) || exit 1; git -C "$T4" init -q; echo a > "$T4/a"
echo '{"scripts":{"build":"true"},"devDependencies":{"test":"^3"}}' > "$T4/package.json"; git -C "$T4" add -A
hook "git commit -m x" "$T4"; check "N: a 'test' that is only a dependency name is not a script -> exit 0" test "$rc" -eq 0
check "N: ... and no validation failure is reported" bash -c "! printf '%s' \"\$1\" | grep -qF 'validation failed'" _ "$out"
mkdir -p "$T4/fake"; printf '#!/bin/sh\necho "no tests ran"; exit 5\n' > "$T4/fake/pytest"; chmod +x "$T4/fake/pytest"; unlink "$T4/package.json"; echo '[project]' > "$T4/pyproject.toml"; git -C "$T4" add -A
pyhook() { out=$(cd / && PATH="$T4/fake:$PATH" bash -c 'printf "%s" "$1" | bash "$2" 2>&1' _ '{"tool_name":"Bash","tool_input":{"command":"git commit -m x"},"cwd":"'"$T4"'"}' "$HOOK"); rc=$?; }
pyhook; check "N: pytest exit 5 (no tests) allows" test "$rc" -eq 0
check "N: ... with a warning" contains "$out" "could not run"
printf '#!/bin/sh\necho "1 failed"; exit 1\n' > "$T4/fake/pytest"
pyhook; check "N: pytest exit 1 still blocks" test "$rc" -eq 2
unlink "$T4/pyproject.toml"; echo '{"scripts":{"test":"echo \"FAIL prints: no test specified\"; exit 1"}}' > "$T4/package.json"; git -C "$T4" add -A
hook "git commit -m x" "$T4"; check "O: output text 'no test specified' from a real failing script still blocks (exit 2)" test "$rc" -eq 2
echo '{"scripts":{"test":"echo \"Error: no test specified\" && exit 1"}}' > "$T4/package.json"; git -C "$T4" add -A
hook "git commit -m x" "$T4"; check "O: npm's exact placeholder script allows (exit 0)" test "$rc" -eq 0
check "O: ... with a warning" contains "$out" "could not run"
printf '#!/bin/sh\nsleep 1\nexit 1\n' > "$T/gradlew"; echo x >> "$T/README.md"; git -C "$T" add README.md
lim() { out=$(SCAFFOLDING_PCV_TIMEOUT="$1" bash -c 'cd / && printf "%s" "$1" | bash "$2" 2>&1' _ '{"tool_name":"Bash","tool_input":{"command":"git commit -m x"},"cwd":"'"$T"'"}' "$HOOK"); rc=$?; }
for v in 08 09 0010; do lim "$v"; check "P: limit '$v' is decimal: the failing check still exits 2" test "$rc" -eq 2
    check "P: ... without an arithmetic error" bash -c "! printf '%s' \"\$1\" | grep -qi 'value too great\|syntax error\|invalid number'" _ "$out"; done
lim 08; check "P: 08 means 8 seconds" contains "$out" "time limit 8 s in total"
for v in -5 1e3 ' ' 99999; do lim "$v"; check "P: invalid limit '$v' falls back to 570, never to no limit" contains "$out" "time limit 570 s in total"; done
reset
echo "# direct run without stdin JSON (Copilot wrapper, tests) still validates the cwd; exit 2 on failure"
echo x >> "$T/README.md"; git -C "$T" add README.md
out=$(cd "$T" && bash "$HOOK" </dev/null 2>&1); rc=$?
check "no stdin -> validates cwd, failure exits 2" test "$rc" -eq 2
out=$(cd "$T" && echo '{}' | bash "$HOOK" 2>&1); rc=$?
check "stdin without a command -> validates cwd" test "$rc" -eq 2
reset
echo "# fail closed on time: a slow check is refused (exit 2), killed with its children, never passed"
slow() { SCAFFOLDING_PCV_TIMEOUT="$1" bash -c 'cd / && printf "%s" "$1" | bash "$2"' _ '{"tool_name":"Bash","tool_input":{"command":"git commit -m x"},"cwd":"'"$T"'"}' "$HOOK" 2>&1; }
# The slow checks record the PIDs of their own sleeps; "survives" looks only at those PIDs (an unrelated sleep 30 on the machine must not matter).
PIDS="$T.pids"; : > "$PIDS"; trap 'rm -rf "$T" "$PIDS"' EXIT
alive() { local p; while read -r p; do case "$(ps -o stat=,comm= -p "$p" 2>/dev/null)" in Z*) ;; *sleep) echo "$p" ;; esac; done < "$PIDS"; }
printf '#!/bin/sh\nsleep 30 &\necho $! >> %s\nsleep 31 &\necho $! >> %s\nwait\n' "$PIDS" "$PIDS" > "$T/gradlew"
echo x >> "$T/README.md"; git -C "$T" add README.md
s=$(date +%s%N); out=$(slow 2); rc=$?; e=$(date +%s%N); el=$(( (e - s) / 1000000 ))
check "slow check -> exit 2" test "$rc" -eq 2
check "refused within limit + 1 s grace (took ${el} ms)" test "$el" -lt 6000
check "message: did not finish in time" contains "$out" "did not finish within 2 s"
check "message: NOT passed" contains "$out" "was NOT passed"
check "message names the per-repo opt-out" contains "$out" "git config scaffolding.precommitValidation false"
sleep 1
check "the check recorded its sleeps (30 and 31)" test "$(wc -l < "$PIDS")" -eq 2
check "no child process survives (the check's sleep 30 / sleep 31)" test -z "$(alive)"
printf '#!/bin/sh\nexit 0\n' > "$T/gradlew"
for v in 99999 571 abc 0 ""; do
    out=$(slow "$v"); check "override '$v' cannot raise the limit above 570 s" contains "$out" "time limit 570 s in total"
done
check "script maximum is 570" grep -q '^PCV_LIMIT_MAX=570' "$HOOK"
out=$(slow 2); rc=$?
check "fast passing check under the same limit -> exit 0" test "$rc" -eq 0
check "banner states the total limit" contains "$out" "time limit 2 s in total"
printf '#!/bin/sh\nexit 1\n' > "$T/gradlew"
out=$(slow 2); rc=$?
check "fast failing check still exits 2 and is not reported as a timeout" bash -c "test $rc -eq 2 && ! printf '%s' '$out' | grep -q 'did not finish'"
echo "# the limit is TOTAL across checks: a repo that already used it leaves the next one nothing"
printf '#!/bin/sh\nsleep 2\nexit 0\n' > "$T/gradlew"; printf '#!/bin/sh\nsleep 2\nexit 0\n' > "$T2/gradlew"; git -C "$T2" add -A
out=$(SCAFFOLDING_PCV_TIMEOUT=3 bash -c 'cd / && printf "%s" "$1" | bash "$2"' _ '{"tool_name":"Bash","tool_input":{"command":"git -C '"$T2"' commit -m a; git commit -m b"},"cwd":"'"$T"'"}' "$HOOK" 2>&1); rc=$?
check "two 2 s checks under a 3 s total limit -> the second is stopped, exit 2" bash -c "test $rc -eq 2 && printf '%s' '$out' | grep -q 'did not finish within 3 s'"
echo "# direct run without stdin JSON is bounded too"
: > "$PIDS"; printf '#!/bin/sh\nsleep 30 &\necho $! >> %s\nwait\n' "$PIDS" > "$T/gradlew"
out=$(cd "$T" && SCAFFOLDING_PCV_TIMEOUT=1 bash "$HOOK" </dev/null 2>&1); rc=$?
check "no-stdin run with a slow check -> exit 2 and the not-passed message" bash -c "test $rc -eq 2 && printf '%s' '$out' | grep -q 'was NOT passed'"
sleep 1; check "no child left after the direct run either" test -z "$(alive)"
reset
echo "# plain non-commit Bash calls stay cheap"
j='{"tool_name":"Bash","tool_input":{"command":"ls -la"},"cwd":"/tmp"}'
s=$(date +%s%N); for _ in 1 2 3 4 5 6 7 8 9 10; do printf '%s' "$j" | bash "$HOOK" >/dev/null 2>&1; done; e=$(date +%s%N)
check "10 non-commit calls under 1 s (no node started)" test $(( (e - s) / 1000000 )) -lt 1000

[ "$INNER" = 1 ] && { finish; exit; }
echo "# isolation: git env exported by an outer git (hook, rebase --exec) must not leak into the sandbox"
# A throwaway outer repo stands in for the caller's checkout; lib.sh unsets the GIT_* location variables.
O=$(mktmp) || exit 1; git -C "$O" init -q; echo keep >"$O/keep.txt"; git -C "$O" add keep.txt
out=$(GIT_DIR="$O/.git" GIT_WORK_TREE="$O" GIT_INDEX_FILE="$O/.git/index" bash "$0" --inner 2>&1)
check "suite passes with an outer GIT_DIR/GIT_WORK_TREE/GIT_INDEX_FILE" contains "$out" "failed=0"
check "outer repo index untouched" test "$(git -C "$O" diff --cached --name-only)" = keep.txt
check "outer repo has no commit" test -z "$(git -C "$O" rev-parse -q --verify HEAD)"
rm -rf "$O"

finish
