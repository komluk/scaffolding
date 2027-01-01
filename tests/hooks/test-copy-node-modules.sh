#!/usr/bin/env bash
# scripts/copy-node-modules.sh: ignored node_modules (nested too) are copied, never linked; the source is never touched.
# shellcheck source=lib.sh
# shellcheck source-path=SCRIPTDIR
source "$(dirname "${BASH_SOURCE[0]}")/lib.sh" || exit 1
S="$(cd "$HOOKS_DIR/../scripts" && pwd)/copy-node-modules.sh"
T=$(mktmp) || exit 1; trap 'rm -rf "$T"' EXIT
R="$T/main"; W="$T/wt"
git init -q -b main "$R"; git -C "$R" config user.email t@t; git -C "$R" config user.name t
printf 'node_modules/\n.scaffolding/\n' > "$R/.gitignore"
mkdir -p "$R/node_modules/pkg" "$R/app/backend/node_modules/dep" "$R/app/backend/node_modules/.bin" "$R/app/web/src" "$R/tracked/node_modules" "$R/node_modules/pkg/node_modules/inner" "$R/.scaffolding/x/node_modules"
echo 'root' > "$R/node_modules/pkg/index.js"; echo 'nested' > "$R/app/backend/node_modules/dep/index.js"; echo 'inner' > "$R/node_modules/pkg/node_modules/inner/i.js"
ln -s ../dep/index.js "$R/app/backend/node_modules/.bin/dep"
echo '{}' > "$R/app/backend/package.json"; echo 'kept' > "$R/tracked/node_modules/t.js"; echo 'src' > "$R/app/web/src/a.js"; echo 'hidden' > "$R/.scaffolding/x/node_modules/h.js"
git -C "$R" add -A -f tracked; git -C "$R" add -A; git -C "$R" commit -qm init
git -C "$R" worktree add -q "$W" -b wt HEAD

out=$(bash "$S" "$R" "$W" 2>&1); rc=$?
check "exit 0" test "$rc" -eq 0
check "root node_modules copied" file_is "$W/node_modules/pkg/index.js" root
check "nested ignored node_modules copied (app/backend)" file_is "$W/app/backend/node_modules/dep/index.js" nested
check "node_modules inside node_modules is part of the copy, not a second copy" file_is "$W/node_modules/pkg/node_modules/inner/i.js" inner
check "copied, not symlinked" bash -c "! [ -L '$W/node_modules' ] && ! [ -L '$W/app/backend/node_modules' ]"
check "symlinks inside the tree are preserved as symlinks (cp -a)" is_link_to "$W/app/backend/node_modules/.bin/dep" ../dep/index.js
check "not descended into .scaffolding" test ! -e "$W/.scaffolding"
check "tracked node_modules is not touched (already there from git)" file_is "$W/tracked/node_modules/t.js" kept
check "git status in the worktree is clean" test -z "$(git -C "$W" status --porcelain)"
check "reports the count" contains "$out" "copied 2 node_modules directories"
echo changed > "$W/node_modules/pkg/index.js"; echo new > "$W/app/backend/node_modules/dep/new.js"; rm "$W/app/backend/node_modules/dep/index.js"
check "changing the copy leaves the source unchanged (content)" file_is "$R/node_modules/pkg/index.js" root
check "changing the copy leaves the source unchanged (new/deleted files)" bash -c "test ! -e '$R/app/backend/node_modules/dep/new.js' && test -f '$R/app/backend/node_modules/dep/index.js'"
check "source is not a hard-link farm of the copy (inode differs)" test "$(stat -c %i "$R/node_modules/pkg/index.js")" != "$(stat -c %i "$W/node_modules/pkg/index.js")"
echo "# existing target is skipped"
out=$(bash "$S" "$R" "$W" 2>&1)
check "second run copies nothing, says nothing, keeps the worktree's own files" bash -c "test -z '$out' && test \"\$(cat '$W/node_modules/pkg/index.js')\" = changed"
echo "# failure only warns"
mkdir -p "$R/app/web/node_modules"; echo w > "$R/app/web/node_modules/w.js"; chmod 000 "$R/app/web/node_modules/w.js"
out=$(bash "$S" "$R" "$W" 2>&1); rc=$?
check "an unreadable file -> exit 0" test "$rc" -eq 0
chmod 644 "$R/app/web/node_modules/w.js"
out=$(bash "$S" "$R" "$T/nope" 2>&1); rc=$?
check "missing worktree dir -> warning, exit 0" bash -c "test $rc -eq 0 && printf '%s' '$out' | grep -q 'no such worktree'"
out=$(bash "$S" 2>&1); rc=$?
check "no arguments -> usage, exit 2" test "$rc" -eq 2
echo "# a directory the worktree's commit does not have is not invented"
mkdir -p "$R/gone/node_modules"; echo g > "$R/gone/node_modules/g.js"; bash "$S" "$R" "$W" >/dev/null 2>&1
check "no parent dir in the worktree -> skipped" test ! -e "$W/gone"
echo "# opt-out through git config (like precommitValidation)"
W2="$T/wt2"; git -C "$R" worktree add -q "$W2" -b wt2 HEAD
git -C "$R" config scaffolding.copyNodeModules false
out=$(bash "$S" "$R" "$W2" 2>&1); rc=$?
check "config false -> exit 0, nothing copied, silent" bash -c "test $rc -eq 0 && test -z '$out' && test ! -e '$W2/node_modules'"
git -C "$R" config scaffolding.copyNodeModules true
bash "$S" "$R" "$W2" >/dev/null 2>&1
check "any other value leaves the copy on" file_is "$W2/node_modules/pkg/index.js" root
git -C "$R" config --unset scaffolding.copyNodeModules
check "the opt-out is documented in the script header" bash -c "head -20 '$S' | grep -q 'git config scaffolding.copyNodeModules false'"
echo "# disk: skipped when free space is below twice the size; no other limit"
W3="$T/wt3"; git -C "$R" worktree add -q "$W3" -b wt3 HEAD
mkdir -p "$T/bin"; cat > "$T/bin/df" <<'DF'
#!/bin/sh
printf 'Filesystem 1024-blocks Used Available Capacity Mounted\nx 100 90 %s 90%% /\n' "$FAKE_FREE_KB"
DF
chmod +x "$T/bin/df"
out=$(PATH="$T/bin:$PATH" FAKE_FREE_KB=4 bash "$S" "$R" "$W3" 2>&1); rc=$?
check "free space below 2x the size -> exit 0, nothing copied" bash -c "test $rc -eq 0 && test ! -e '$W3/node_modules'"
check "... and a warning says why" contains "$out" "warning: skipped node_modules"
out=$(PATH="$T/bin:$PATH" FAKE_FREE_KB=100000000 bash "$S" "$R" "$W3" 2>&1); rc=$?
check "plenty of free space -> copied" file_is "$W3/node_modules/pkg/index.js" root
echo "# BSD cp (no --reflink): plain cp -a, and a failed copy leaves no partial target"
W4="$T/wt4"; git -C "$R" worktree add -q "$W4" -b wt4 HEAD
mkdir -p "$T/bsd"; cat > "$T/bsd/cp" <<'CPSTUB'
#!/bin/sh
for a in "$@"; do case "$a" in --reflink*) echo "cp: illegal option -- -" >&2; exit 64 ;; esac; done
exec /bin/cp "$@"
CPSTUB
chmod +x "$T/bsd/cp"
out=$(PATH="$T/bsd:$PATH" bash "$S" "$R" "$W4" 2>&1); rc=$?
check "cp without --reflink: exit 0, no warning, copied" bash -c "test $rc -eq 0 && test -z \"\$(printf '%s' '$out' | grep -i warning)\" && test -f '$W4/node_modules/pkg/index.js'"
check "cp without --reflink: nested copy too" file_is "$W4/app/backend/node_modules/dep/index.js" nested
check "the stub really rejects --reflink" bash -c "! PATH='$T/bsd':\$PATH cp --reflink=auto /dev/null '$T/x' 2>/dev/null"
W5="$T/wt5"; git -C "$R" worktree add -q "$W5" -b wt5 HEAD
cat > "$T/bsd/cp" <<'CPSTUB'
#!/bin/sh
for a in "$@"; do case "$a" in --reflink*) exit 64 ;; esac; done
for last; do :; done; mkdir -p "$last"; echo half > "$last/partial"; exit 1
CPSTUB
out=$(PATH="$T/bsd:$PATH" bash "$S" "$R" "$W5" 2>&1); rc=$?
check "a failing cp: exit 0 with a warning" bash -c "test $rc -eq 0 && printf '%s' '$out' | grep -q 'could not copy'"
check "a failing cp leaves no partial target (a later run can copy it)" bash -c "test ! -e '$W5/node_modules' && test ! -e '$W5/app/backend/node_modules'"
out=$(bash "$S" "$R" "$W5" 2>&1); check "and the next run copies it" file_is "$W5/node_modules/pkg/index.js" root
echo "# worktree-create.sh calls it"
check "hook calls the script" grep -q 'scripts/copy-node-modules.sh' "$HOOKS_DIR/worktree-create.sh"
finish
