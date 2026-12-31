#!/usr/bin/env bash
# WorktreeCreate hook.
#
# Contract (verified against the `claude` 2.1.207 binary — no public docs
# exist for this event yet): stdin is JSON with base hook fields (session_id,
# cwd, ...) plus hook_event_name="WorktreeCreate" and name=<worktree name>.
# Output is PLAIN TEXT, NOT JSON: create the directory, then echo its
# absolute path as the LAST non-empty stdout line. Claude Code stats that
# path afterwards and errors if it isn't a directory. Exit 0 = success.
#
# Root cause this fixes: native worktree creation requires cwd to be inside a
# git repo. When Claude starts from a parent dir (e.g. ~/repos) whose
# subdirs are the actual repos, cwd itself is not a repo and Claude Code
# hard-errors with "not in a git repository and no WorktreeCreate hooks are
# configured". This hook adds the missing fallback while preserving native
# isolation behavior when cwd IS inside a repo.
set -euo pipefail

INPUT="$(cat)"
LIB="${BASH_SOURCE[0]%/*}"; [[ "$LIB" == "${BASH_SOURCE[0]}" ]] && LIB=.; LIB="$LIB/lib"
if ! command -v node >/dev/null 2>&1; then
  echo "WorktreeCreate hook: node not found (needed to read the hook input)" >&2
  exit 1
fi
# One node process, both fields NUL-terminated ("name" defaults to "worktree" when the key is absent).
CWD=""
NAME=""
{ IFS= read -r -d '' CWD; IFS= read -r -d '' NAME; } < <(printf '%s' "$INPUT" | node "$LIB/hook-io.mjs" get --nul cwd name=worktree 2>/dev/null) || true

if [ -z "$CWD" ]; then
  echo "WorktreeCreate hook: missing cwd in hook input" >&2
  exit 1
fi

REPO_ROOT="$(git -C "$CWD" rev-parse --show-toplevel 2>/dev/null || true)"

if [ -z "$REPO_ROOT" ]; then
  # cwd is not inside a git repo: fall back in-place (no isolation) instead
  # of hard-erroring, per Option A. WorktreeRemove must never touch this
  # path since it is never registered as a git worktree.
  echo "$CWD"
  exit 0
fi

# Worktrees live under .scaffolding/worktrees/<name, / -> +> (local, never on
# NFS) — the same root the platform uses for task/thread worktrees. The branch
# stays worktree-<same> for compatibility with the native mechanism.
SAFE_NAME="${NAME//\//+}"
WORKTREE_DIR="$REPO_ROOT/.scaffolding/worktrees/$SAFE_NAME"
BRANCH="worktree-$SAFE_NAME"

if [ -d "$WORKTREE_DIR" ]; then
  # Resuming an existing worktree (matches native "Resuming existing
  # worktree" behavior).
  echo "$WORKTREE_DIR"
  exit 0
fi

mkdir -p "$(dirname "$WORKTREE_DIR")"
git -C "$REPO_ROOT" worktree add --no-track -B "$BRANCH" "$WORKTREE_DIR" HEAD >&2

# Dependencies: the worktree has no node_modules of its own, so `npm test` would fail in it. Copy the checkout's ignored
# ones (never a symlink; a failure only warns, it never fails worktree creation).
bash "$LIB/../../scripts/copy-node-modules.sh" "$REPO_ROOT" "$WORKTREE_DIR" >&2 || true

# Specs written from inside the worktree must land on the shared conversations
# dir, not be lost when the worktree is removed: point the worktree's
# .scaffolding/conversations at the main checkout's resolved target.
MAIN_CONV="$REPO_ROOT/.scaffolding/conversations"
if [ -L "$MAIN_CONV" ]; then
  CONV_TARGET="$(readlink -f "$MAIN_CONV" 2>/dev/null || true)"
  if [ -n "$CONV_TARGET" ]; then
    mkdir -p "$WORKTREE_DIR/.scaffolding" >&2 || true
    if [ ! -e "$WORKTREE_DIR/.scaffolding/conversations" ] && [ ! -L "$WORKTREE_DIR/.scaffolding/conversations" ]; then
      ln -s "$CONV_TARGET" "$WORKTREE_DIR/.scaffolding/conversations" >&2 || true
    fi
  fi
fi

echo "$WORKTREE_DIR"
