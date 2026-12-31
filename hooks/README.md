# Claude Code Hooks

This directory contains hooks that run automatically during Claude Code workflows.

## Available Hooks

### 1. post-edit-review.sh
**Type:** PostToolUse hook
**Triggers:** After Edit or Write tool usage
**Purpose:** Suggests running code review commands after making code changes

**What it does:**
- Detects when files are modified
- Suggests relevant review commands (/code-review, /security-review, /test-coverage)
- Non-blocking (allows edit to proceed)

### 2. pre-commit-validation.sh
**Type:** PreToolUse hook (matcher `Bash`)
**Triggers:** A Bash command that contains a `git commit` (`a && git commit`, `git -C d commit`, `cd d && git commit`, `git -c k=v commit`; not `--dry-run` or `--help`)
**Purpose:** Runs validation checks to prevent committing broken code

**What it does:**
- Runs the first detected validation entrypoint (framework-agnostic): Makefile `test`/`check`/`validate`, justfile, package.json `validate`/`test`, pytest, `cargo test`, `go test ./...`, composer `test`, `./gradlew test` or `./mvnw test`
- Runs it in the repo the commit targets (hook cwd, followed through `cd` and `git -C`)
- Blocks the commit (exit 2) if validation fails, printing the end of its output
- Blocks on timeout: 570 s in total for all checks of one command (`SCAFFOLDING_PCV_TIMEOUT` can only lower it)
- Warns and allows if validation could not start (exit 126/127, make's `Error 127`, npm's `no test specified`, pytest exit 5 for no tests collected), if no entrypoint is detected, or if `node` is not found
- Skips branches `team/*` and `team-work/*` (used by `/scaffolding:team`, which runs its own check)
- `$PWD`, `${PWD}`, `$(pwd)` and `$(git rev-parse --show-toplevel)` as a commit directory are read as the current repository; other substitutions are not resolved
- **Known limits** (commit allowed, nothing validated): listed in the header of `pre-commit-validation.sh`. Not a security boundary
- Skips entirely when every staged path (deletions included) is under `.github/` or `.gitea/`
- Per-repo opt-out via local git config (nothing committed): `git config scaffolding.precommitValidation false` skips validation; unset or any other value keeps it on

### 3. post-edit-format.sh
**Type:** PostToolUse hook (Edit|Write)
**Triggers:** After Edit or Write tool usage
**Purpose:** Auto-format the single edited file with a runtime-detected formatter

**What it does:**
- Extracts `file_path` from stdin JSON (no jq dependency)
- Detects a formatter by extension and formats **only that one file**:
  - `.py` → `ruff format` then `black` (project venv bin first, then PATH)
  - `.ts/.tsx/.js/.jsx/.json/.css/.scss` → `prettier` (`node_modules/.bin` then `npx --no-install`)
  - `.cs` → `dotnet format`
- Skips silently when no formatter is present; swallows formatter errors
- **Always exits 0** — best-effort cosmetic, never blocks an edit
- **Opt-in:** gated behind env `SCAFFOLDING_AUTOFORMAT=1` (default off)

### 4. notify.sh
**Type:** Stop / Notification hook
**Triggers:** When Claude finishes a turn (Stop) or raises a Notification
**Purpose:** Desktop/terminal notification that a task finished or needs input

**What it does:**
- `notify-send` (Linux), else `osascript` (macOS), plus a terminal bell on a TTY
- Pure no-op when no notifier is available
- **Opt-in:** gated behind env `SCAFFOLDING_NOTIFY=1` (default off — noisy in CI)

### 5. memory-ingest-mark.sh
**Type:** SubagentStop hook
**Triggers:** When a scaffolding subagent finishes (a `Task()` completes)
**Purpose:** Cheap "source finished" dirty-mark so end-of-turn ingest can fire

**What it does:**
- Pure bash file checks — **no LLM, no network, no MCP**, sub-50ms
- Throttle: only marks when a `.scaffolding/conversations/**/context.md` is newer
  than the last ingest (`.scaffolding/.ingest-seen`)
- On a significant subagent: `touch .scaffolding/.ingest-dirty` and appends a
  JSONL breadcrumb to `.scaffolding/.ingest-queue`
- **Always exits 0**; opt-out via `SCAFFOLDING_MEMORY_INGEST=off` or `.noingest`

### 6. memory-ingest.sh
**Type:** Stop hook
**Triggers:** When the main agent finishes a turn
**Purpose:** Enforce a memory ingest exactly once per turn when the session is dirty

**What it does:**
- **Loop guard:** reads `stop_hook_active` from stdin; exits 0 if already
  re-triggered (same pattern as `completion-nudge.sh`) — a block fires at most
  once/turn
- No-op unless `.scaffolding/.ingest-dirty` exists
- The hook performs **no ingest itself** — it emits a directive (`reason`) telling
  the agent to run `distill` INLINE (no subagents), auto-`semantic_store` high-
  confidence (>= 0.8) candidates, queue the rest to `.ingest-queue`, append a line
  to `.scaffolding/agent-memory/log.md`, then clear `.ingest-dirty`
- **Tri-state** env `SCAFFOLDING_MEMORY_INGEST` (see table below)
- **Always exits 0**

#### Runtime artefacts (created in the user's project `.scaffolding/`)

| Path | Role | Lifecycle |
|------|------|-----------|
| `.scaffolding/.ingest-dirty` | "needs ingest" sentinel | set by mark, cleared after ingest |
| `.scaffolding/.ingest-queue` | JSONL breadcrumbs + low-conf candidates | drained by `/learn` |
| `.scaffolding/.ingest-seen` | md5 dedup ledger | append-only, per-repo |
| `.scaffolding/agent-memory/log.md` | append-only ingest log | git-tracked |
| `.scaffolding/.noingest` | per-repo opt-out | manual `touch` |

### 7. nfs-sync.sh
**Type:** SessionStart hook (startup/resume) + CLI
**Purpose:** Make `<repo>/.scaffolding/conversations` a symlink to the shared NFS share, so every machine sees one copy of every conversation. No sync, no mirror.

**Layout:** `<repo>/.scaffolding/conversations -> <share>/projects/<repo-name>/conversations` (`<repo-name>` = basename of the project dir; `~/repos` maps to `projects/repos`). The `<slug>-<project-id-hash>` buckets on a share (with `project.json`) are legacy output of the pre-2.15.0 rsync push; they are not read or written.

**Per local `.scaffolding/conversations`:**

| State | Action |
|-------|--------|
| symlink to the share target | no-op |
| absent or empty dir | `mkdir -p` target, fold any `conversations.pre-nfs-*` backups into it (`cp -n`, verified, backups kept), `ln -s` |
| populated real dir | `cp -n` (no clobber) into the target, verify every file, `mv` local to `conversations.pre-nfs-<ts>`, `ln -s` |
| foreign symlink / share unreachable / any error | left untouched, warning on stderr |

Same path on both sides with different content: the share copy is kept, the local copy stays in `.pre-nfs-<ts>/`, and the conflict is listed on stderr. If the copy cannot be verified, or `ln` fails, nothing is changed (the original dir is restored).

**Usage:**
- `nfs-sync.sh pull` — SessionStart: links `CLAUDE_PROJECT_DIR` and each immediate child git repo that already has `.scaffolding/`. Opt-in (below).
- `nfs-sync.sh link [--dry-run] [dir...]` — explicit setup/migration (no opt-in needed; default dir is the project dir). `--dry-run` prints the plan and changes nothing. Called by `/init-scaffolding` and `/init-openspec`.
- `nfs-sync.sh push` — no-op (the Stop hook is unwired).

**`<share>` (per machine):** `SCAFFOLDING_NFS_ROOT`, else the first of `/mnt/scaffolding-data`, `/mnt/scaffolding` that has a `projects/` dir.

**Enable `pull` (default is OFF):** set `SCAFFOLDING_NFS_ROOT`, or create `.scaffolding/.nfs-sync` (empty = auto-detect; an absolute path on line 1 names the share).

**Environment variables:**
- `SCAFFOLDING_NFS_ROOT` — share root; overrides the sentinel and auto-detect
- `SCAFFOLDING_NFS_TIMEOUT` (default `20`) — per NFS operation, seconds
- `SCAFFOLDING_NFS_COPY_TIMEOUT` (default `120`) — copy + verify, seconds
- `SCAFFOLDING_NFS_PROBE_TIMEOUT` (default `5`) — reachability probe, seconds

**Safety guarantees:** every NFS operation runs under `timeout -k 2`; never overwrites or deletes share data; the local dir is only replaced after a verified copy and is kept as a backup; always exits 0.

**Related:** `count-conversations.sh <root>...` prints `<project> <n_conv> <n_files>` (sorted) for before/after migration counts. Tests: `bash tests/run-all.sh`.

### 8. Blocking hooks (PreToolUse, exit 2 = deny)
Decision logic for the first three lives in `lib/guards.mjs`, built on the shell splitter `lib/shell-words.mjs` (with `lib/shell-scan.mjs` and `lib/shell-glob.mjs` for scanning, brace
expansion and glob matching). The splitter handles:
- every line of a multi-line command;
- quoting and `$'..'`;
- `\rm`, `/bin/rm` and `/bin/r?`;
- wrappers: `sudo`, `env [-S]`, `command`, `timeout`, `chroot`, `strace`, `taskset`, `coproc`, and others;
- `bash -c`, `su -c`, `script -c`, `flock`, `watch`, here-strings, `$(...)`, backticks and `xargs`;
- brace-expanding unquoted words.

Each hook has a bash fast path, so a command that cannot match never starts `node`.

| Hook | Matcher | Blocks |
|------|---------|--------|
| `block-env-write.sh` | `Edit\|Write\|MultiEdit\|Bash` | `.env` / `.env.*` (case-insensitive, `.env.example` included). Checks Edit/Write `file_path`. In Bash: `>` `>>` `>\|` `&>` `2>` `<>`, `tee`, the destination of `cp`/`mv`/`install`/`ln`/`truncate`/`curl -o`/`wget -O`/`dd of=`, `sed -i`, `perl -i`; also any glob or brace word that could name such a file (`.e?v`, `.{env,x}`) |
| `block-destructive-rm.sh` | `Bash` | `rm -r` (any flag form, `--rec` prefixes) and `find ... -delete` / `-exec rm`. Protected: `/`, `/*`; `/etc`, `/var`, `/usr`, `/System`, `/private/etc`, `/private/var` and everything below; `/home`, `/root`, `/boot`, `/opt`, `/srv`, `/bin`, `/sbin`, `/lib*`, `/Users`, `/Applications`, `/Library`; `$HOME` and its `.ssh`, `.gnupg`, `.config`, `.local`, `.claude`; `.` / `..` at any depth; `./.git` and the repo's top-level `.git`. Not protected: `/usr/local`, `/var/tmp` and `/var/folders` (below them). Paths are normalised and resolved against `cwd`. Any `xargs rm` is blocked |
| `block-force-push.sh` | `Bash` | `git push` with `--force*` (and abbreviations), `-f` in any flag group, `+refspec`, `--mirror`/`--mir`, or `--delete`/`--de`/`-d`/`:branch` on `main`/`master`; also through `git -c/-C/--no-pager`. Also `git -c alias.*`, `remote.*.push=`, `remote.*.mirror=`, `help.autocorrect=` |
| `block-subagent.sh` | `Task` | `general-purpose` in any case, and exactly `explore` (`Explore`, `scaffolding:*` and `plan` are allowed) |

**Fail closed.** The guard denies if the command mentions its danger words (`rm`/`unlink`/`shred`/`-delete`, `env`, `push`) and the splitter
cannot model the text completely. That happens on an unterminated quote, `$(`, `$[` or heredoc; nesting deeper than 6; more than 12 wrappers;
or input over 256 KB. The hook also denies if `node` exits non-zero after the fast path matched. Unreadable JSON, a non-string field, or no
`node` on PATH still fail open with a stderr note.

**Accepted gaps.** These are pattern guards, not a sandbox. The following are not seen:
- Variable indirection (`X=rm; $X -rf /`, `cmd=$(printf rm)`), aliases and shell functions defined earlier in the session.
- Scripts or Makefiles run from files, and interpreters running inline code (`node -e`, `perl -e` without `-i`, python's `-c`).
- Tools that write by other means: `rsync --delete`, `git clean -fdx`, `tar -C / x`, `cp` over `.env` through a symlink, editors.
- Paths that need the file system or symlinks to resolve, other than `cwd` and the repo's `.git`.
- `cd /; rm -rf *` inside one command: `cwd` is the hook's cwd, not the effect of `cd`.
- `$HOME` entries outside the short protected list, and other users' home dirs below `/home/<user>`.
- Remote pushes by other tools (`gh`, `hub`, API calls), and git config set in files instead of with `-c`.

### 9. worktree-create.sh: `node_modules` copy
**Type:** WorktreeCreate hook

A new worktree gets a copy (not a symlink) of every git-ignored `node_modules` directory of the checkout, through `scripts/copy-node-modules.sh`. Existing targets and resumed worktrees are left alone. A directory is skipped when free space is below twice its size. Problems only warn. The copy uses `cp --reflink=auto` where `cp` supports it, otherwise plain `cp -a`. Opt out per repo: `git config scaffolding.copyNodeModules false`.

## PostToolUse(Edit|Write) ordering — CRITICAL

The registered order in **both** `.claude-plugin/plugin.json` and `settings.json`
MUST be:

```
1. post-edit-review.sh       (advisory, unchanged)
2. post-edit-format.sh       (NEW — mutates the file, bumps mtime)
3. file-staleness-update.sh  (MUST stay LAST — records post-format mtime)
```

Hooks run in listed array order. `file-staleness-update.sh` records the file's
mtime so the next PreToolUse `file-staleness-check.sh` allows the next edit. If
`post-edit-format.sh` ran *after* staleness-update, it would rewrite the file and
bump the mtime past the recorded value, so the next edit would be falsely blocked
as "modified externally". Formatting **before** staleness-update records the
post-format mtime and avoids this. Never move `file-staleness-update.sh` out of
the last position.

## Environment flags

| Flag | Default | Effect |
|------|---------|--------|
| `SCAFFOLDING_AUTOFORMAT` | off | `=1` enables `post-edit-format.sh` auto-formatting |
| `SCAFFOLDING_NOTIFY` | off | `=1` enables `notify.sh` desktop/terminal notifications |
| `SCAFFOLDING_MEMORY_INGEST` | advisory | unset → advisory (stderr nudge); `=block` → enforce (`decision:block`); `=off` → disabled. `memory-ingest{,-mark}.sh` |
| `SCAFFOLDING_MEMORY_RECALL` | off | `=on` enables `memory-recall.sh` (see below) |
| `ACTION_LOG_ENABLED` | off | Local `action-log.sh` (Stop/SessionEnd) opt-in. Truthy (`1`/`true`/`yes`/`on`, case-insensitive) enables it. Separate from the backend flag of the same name |
| `.scaffolding/.actionlog` | absent | Per-repo sentinel file. Its presence enables `action-log.sh` (alternative to `ACTION_LOG_ENABLED`) |
| `SCAFFOLDING_ACTION_LOG` | unset | `=off` skips `action-log.sh` (override; wins over opt-in) |
| `.scaffolding/.noactionlog` | absent | Per-repo sentinel. Its presence skips `action-log.sh` (override; wins over opt-in) |
| `SCAFFOLDING_TASK_ID` | unset | When set (platform run), `action-log.sh` always skips (wins over opt-in) |

The local action log needs `node` >= 22 and `timeout` (logic: `hooks/lib/action-log.mjs`); without node the hook does nothing. It is **off by default**. Enable it with `ACTION_LOG_ENABLED=1` or by creating `.scaffolding/.actionlog`. The skip mechanisms (`SCAFFOLDING_ACTION_LOG=off`, `.noactionlog`, `SCAFFOLDING_TASK_ID`) override any opt-in.

## Opt-in: memory recall (UserPromptSubmit)

`memory-recall.sh` is off by default. When `SCAFFOLDING_MEMORY_RECALL=on`, it:

- Sends the first 500 characters of each non-trivial prompt to your memory MCP
  `semantic_search` tool using one stateless JSON-RPC `tools/call` POST.
- Injects up to 5 hits as `additionalContext`, wrapped in `<recalled-memories>` and
  marked as untrusted reference data. Injected text is never treated as instructions.
- Injects nothing when the server returns no hits (the hook sends `max_distance`, so the cutoff does not depend on the server default).

**Environment variables:**

| Variable | Default | Meaning |
|----------|---------|---------|
| `SCAFFOLDING_MEMORY_RECALL` | off | `on` enables the hook |
| `SCAFFOLDING_MEMORY_RECALL_URL` | — (required) | MCP endpoint URL |
| `SCAFFOLDING_MEMORY_RECALL_TOKEN` | — | Bearer token (see fallback rule) |
| `SCAFFOLDING_MEMORY_RECALL_TOOL` | `memory-semantic_search` | MCP tool name to call |
| `SCAFFOLDING_MEMORY_RECALL_TIMEOUT` | `2` | Seconds; capped at `2.5` to stay under the 3 s hook limit |
| `SCAFFOLDING_MEMORY_RECALL_MAX_DISTANCE` | `0.45` | Cosine-distance cutoff sent as `max_distance`; a value outside `(0, 1]` or not a number falls back to `0.45` |

**Token fallback:** if `SCAFFOLDING_MEMORY_RECALL_TOKEN` is unset, `ANTHROPIC_API_KEY` is
used only when the URL host equals the `ANTHROPIC_BASE_URL` host (your own gateway). A real
API key is never sent to a third party.

**Transport rules:**

- `https` is accepted to any host.
- Plain `http` is accepted only when the host resolves exclusively to loopback or private
  (RFC 1918) addresses, e.g. a LAN-only DNS name or a private IP.
- Redirects are refused and proxies are ignored, so the token only goes to the configured URL.

**Skip heuristics:** prompts shorter than 20 characters, prompts starting with `/`, and
bare acknowledgements (`ok`, `yes`, `thanks`, `dalej`, etc.) are not sent.

**Fail-silent:** any error, timeout, skip or zero hits prints nothing and exits 0.

**Requirements:** `node` >= 22 (logic: `hooks/lib/memory-recall.mjs`; without node the hook does nothing) and `timeout`. On macOS, install coreutils (`brew install coreutils`)
to get `timeout`; without it the hook silently does nothing.

**Security notes:**

- Prompt text, including anything pasted into the first 500 characters, is sent to your
  memory service and may appear in gateway logs.
- `http` is cleartext. Use it only on a network you trust.
- Memory store content is injected into sessions. Treat everything that gets stored as a
  trusted-input surface and avoid storing untrusted content.

## Hook Configuration

Hooks are configured in `.claude/settings.json`. See that file for:
- Which hooks are enabled
- Tool matchers (which tools trigger which hooks)
- Hook execution order

## Making Hooks Executable

On Unix systems, hooks need execute permissions:

```bash
chmod +x .claude/hooks/*.sh
```

On Windows with Git Bash, this is handled automatically.

## Testing Hooks

### Test post-edit-review.sh
```bash
# Make a test edit and see the suggestion
echo "test" >> test.txt
```

### Test pre-commit-validation.sh
```bash
# Try to commit with validation errors
cd app/frontend
# Make a breaking change
git add .
git commit -m "test commit"
# Hook should block if validation fails
```

## Disabling Hooks

To temporarily disable hooks, comment them out in `.claude/settings.json`:

```json
{
  "hooks": {
    // "PostToolUse": [ ... ]
  }
}
```

## Hook Best Practices

1. **Fast execution** - Hooks should run quickly (< 5 seconds)
2. **Clear output** - Always explain what the hook is doing
3. **Non-breaking** - PostToolUse hooks should exit 0 to allow operation
4. **Blocking when needed** - PreToolUse hooks block with exit 2 (exit 1 does not block)
5. **Helpful messages** - Guide users on how to fix issues

## Troubleshooting

**Hook not running:**
- Check `.claude/settings.json` configuration
- Verify hook file has execute permissions
- Check hook script for syntax errors

**Hook always fails:**
- Test the hook script manually: `bash .claude/hooks/script.sh`
- Check that required tools are available (npm, pytest, etc.)
- Verify paths are correct (hooks run from repository root)

## Future Hooks

Ideas for additional hooks:
- Pre-push hook: Run full test suite before pushing
- Post-commit hook: Generate changelog entry
- Pre-PR hook: Verify PR requirements met

### refactor-guard.sh
**Type:** PreToolUse hook (`Edit|Write|MultiEdit`, `Bash`)
**Purpose:** DENY (since v2.30.0) when a change renames/removes an exported symbol without prior LSP `findReferences` (on a file defining the symbol) or `mcp__graphify__*` query naming it in the session transcript. The deny reason gives the exact `LSP` call (`filePath`, `line`, `character`) or graphify tools to run, then Edit or retry the sed.
**Notes:** logic in `lib/refactor-guard.mjs` (+ `lib/pystd.mjs`; Node >= 22, no npm deps; a Bash call that mentions neither `sed` nor `perl` never starts node, so it costs ~1 ms). Bash `sed -i` / `perl -pi` renames are caught with `\b`, `\<`, `\>` anchors and when the file list comes from `xargs` or `$(...)`: the OLD symbol is then looked up as an exported/defined symbol in the cwd (bounded `grep -rlE`, 300 ms budget, skips `node_modules`/`.git`/`dist`/`build`, checks skipped on timeout). Non-exported locals, test files and non-code files are allowed. When no LSP server covers the language it only warns. `SCAFFOLDING_REFACTOR_GUARD=warn` restores warn-only, `=off` disables.
