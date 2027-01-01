# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [2.45.0] - 2027-01-01

`/scaffolding:team` runs can finish where 2.44.0 stopped them or asked for a human review.

### Changed
- In `split` mode, an out-of-scope change (a builder edited a file it does not own) no longer makes a finished run `stopped`. The coordinator can grant the file to the builder (concrete, normalised file paths only, not overlapping another active builder's files). If it stays unresolved while the check is green and no blocking objection stands, the run ends `done_needs_review` and names the file, also when the coordinator cannot be asked or every builder of the next round fails.
- A file granted after such a change needs a `legitimate` verdict with evidence from the skeptic before the run can be `done`. These grants are listed in `granted_out_of_scope`.
- A planner check over several lines or too long was dropped without a trace, and the run continued with one builder and no verification. Now the planner is asked once more for the same command on one line; if it is still unusable the run stops with `plan_invalid`, naming the refused check and the reason (also in `check_problems`). Separate command lines are joined with `&&`, continuation lines (a trailing backslash) without anything added. When the one-line check differs from the original in a way that is not provably the same command, the run ends `done_needs_review` and quotes both. An empty check, or one that cannot fail (such as `true`), still gives an unverified run with one builder; its reason now names a refused check.
- The skeptic sees every builder's current ownership and every grant with the judge's reason and round. The reason is the judge's claim, not evidence, and the task takes precedence. Editing a granted file is not an ownership breach by itself; the skeptic may still object if the grant contradicts the task or the change is wrong. Every grant is listed in `grants` (builder, files, reason, round); `granted_out_of_scope` lists only out-of-scope files that were then granted.
- The skeptic is asked for a verdict on every changed protected file (existing tests, check configuration); verdicts are listed in `protected_file_verdicts`. A current `legitimate` verdict with evidence on each allows `done`; before, any such change meant `done_needs_review`. A missing verdict keeps `done_needs_review`; `weakens` is a blocking objection.
- In `split` mode, when a next-round assignment names paths outside the builder's ownership, the coordinator is asked once more before the builders start. Paths are picked from the text, so this is a heuristic.
- Ownership patterns are compared segment by segment, so separate patterns such as `src/user*.ts` and `src/order*.ts` are accepted. Dotfiles and known extensionless names such as `Makefile` count as files; a directory with a dot in its name still contains the files beneath it.
- `--rounds` still defaults to 4, but the default limit now grows one round at a time, up to 8, while the check result improves or a blocking objection is cleared. An explicit `--rounds` is a hard limit.
- A builder that ran and ended partial or failed, with no conflict and no unintegrated work, no longer stops the run when the coordinator states, with a reason, that another builder, which merged work in a later round, finished it. Accepted statements are listed in `completed_statements` and give `done_needs_review`, never `done`.
- While no objection is on record, the skeptic is asked to review every changed file and report all findings at once.
- When a builder reported `done` or `partial` but the integrator saw no changes, or left files in the worktree, a fresh integrator checks those builders once more. Both replies are combined, so the recheck cannot hide a change found the first time. The integrator is told to decide on printed output, not on silent exit codes. A recheck that merged a different commit or hit a conflict counts all its files as not merged; an unchanged tip is accepted when the work is reported as already merged.
- Work that still could not be merged, also from a builder that had merged something earlier, is reported to the coordinator as `unintegrated_work` and its worktree is kept. The builder may read that one worktree to finish its work; the mark is cleared once its work is merged. New directories, renames and quoted paths in the left-behind list are recognised, so the mark clears once those files are merged.
- Prompts and output schemas moved to `workflows/team-prompts.js`, an internal child workflow of `team`; it is not run directly.
- `/scaffolding:team` instructions: the calling session does not merge or push the team branch on its own, whatever the status, unless the user asked for it.
- Long-lived coordinator (instructions only, not enforced by code): an unresolved out-of-scope change is accepted after the skeptic's review, reassigned or reverted, otherwise reported as needing a human look; 4 rounds by default, at most 6 while there is progress.
- A `compete` winner that left finished work in its worktree, outside its winning commit, ends `done_needs_review`.
- Uncommitted changes in a builder worktree at cleanup turn `done` into `done_needs_review`; the worktrees are listed in `dirty_builder_worktrees`. Ignored files and files a later merge brought in do not count; in `compete` only integrated builders count, so a losing builder does not change the result.

## [2.44.0] - 2026-12-31

**Behaviour change: the pre-commit validation hook now runs, and a failing validation blocks the commit.** Plus the opt-in `/scaffolding:team` command and `node_modules` in new worktrees.

### Changed
- **`hooks/pre-commit-validation.sh` never fired before this release**: its matcher was wrong, and it exited 1, which does not block (only exit 2 does). It now detects `git commit` in Bash tool calls, runs the project's validation in the repo the commit targets, and blocks the commit when validation fails. Commits that used to go through may now be refused.
  - **Timeout blocks too**: all checks of one command share a 570 s limit. When it expires the check is stopped and the commit is refused.
  - **Warns and allows** when validation could not start (exit 126/127, make's `Error 127`, npm's `no test specified` placeholder, pytest exit 5 for no tests collected), when no validation entrypoint is detected, and when `node` is not found.
  - **Skips** branches `team/*` and `team-work/*`, commits where only `.github/` or `.gitea/` files are staged, and repos that opted out.
  - **Commit directory**: `$PWD`, `${PWD}`, `$(pwd)` and `$(git rev-parse --show-toplevel)` are read as the current repository; other substitutions are not resolved.
  - **Known limits** (the commit is allowed without validation) are listed in the header of `hooks/pre-commit-validation.sh`. The gate guards against forgetting to validate; it is not a security boundary.
  - **Opt out per repo**: `git config scaffolding.precommitValidation false`

### Added
- `/scaffolding:team <task> [--check "<command>"] [--mode split|compete] [--workers N] [--rounds N]` (`commands/team.md`, `workflows/team.js`). The coordinator plans; builders work in parallel, each in its own worktree; the work is integrated; the check command is run; a skeptic (reviewer) tries to break the result; if it is not done, the coordinator judges and assigns the next round. **Opt-in and token heavy.**
  - Modes: `split` (separate files per builder), `compete` (same problem, one result is picked), `solo` (one builder; chosen by the coordinator, or used when there is no check command).
  - `--workers` defaults to 3 (max 5), `--rounds` to 4 (max 8). Without a check (none given, none determined), one builder and one round run.
  - A `--check` that is empty, multi-line, cannot fail (`true`, `:`, `exit 0`, `echo ...`) or is over 4000 characters returns `error` before any agent starts; it is never replaced by another command.
  - A check that ran and failed leads to the next round, until the round cap or a stop rule (no progress for two rounds, check cannot be executed, and others).
  - Final status: `done`, `done_needs_review` (check passed, but a human must look: any change to an existing test or to check configuration, or a planner-chosen check that is neither quoted in backticks in the task, with a space, path or file extension in it, nor a plain standard command with a few safe options), `stopped` (with a reason) or `error`. `verified` is true only for `done`.
  - A builder that changed files in the last round it took part in must be merged, also if an earlier round of its work was merged; otherwise the status is not `done` (`compete` merges only the winner).
  - An objection blocks `done` when the skeptic reproduced it and it is critical or major, or when it breaks a requirement quoted word for word from the task (any severity). It stands across rounds until a skeptic reply with a valid check proof reports it re-tested and fixed, with evidence, on a changed team branch. The skeptic may instead withdraw it as a false alarm, with evidence; the result is then `done_needs_review` rather than `done`, and it is listed in `withdrawn_objections`. The code cannot judge how good that evidence is. Standing objections are listed in the reason of every exit other than `done`.
  - Only real skip constructs count as skip markers. One in a new test file is listed but does not prevent `done`, and does not flag a `compete` candidate.
  - Files named by the check are protected by path suffix. Directory contents are protected by this rule only when the directory is the argument of a shell or interpreter (`bash scripts/`). The general test and config file rules apply as well.
  - The user's checkout is fingerprinted at start and end (HEAD, branch, `git status`, `git diff HEAD`). A difference or a missing fingerprint is reported on every exit (`user_checkout_changed`), and `done` becomes `done_needs_review`. It does not see content changes in untracked or ignored files, and does not cover `.scaffolding` or `.claude/worktrees`.
  - The check is written once to a script file and verified by checksum, so an agent cannot shorten a long command unnoticed. It runs with `bash`. A check is refused if it contains a `..` segment (so `cd a && ... && cd ..` too), `~`, `$HOME`, `$OLDPWD`, `--git-dir`, `--git-common-dir`, `--show-toplevel`, a `cd`/`pushd`/`popd` that is not into a literal relative directory, or an absolute path that is in your checkout (also after `>`, `<`, `=` or attached to an option) or resolves into it through a symlink. An unproven checker run is retried once, and the reasons are listed per candidate in `check_problems`.
  - An explicit `ok=false` from the setup, check-file, integration, advance or checker agent is not retried (for the git steps the reason quotes the agent; a failed advance also names the unmerged winner's branch and commit).
  - Flags left at the end of the task text in an object argument are an `error`.
  - The result is the branch `team/<id>`. The workflow does not switch your checkout or merge into your branch.
  - Headless use (`claude -p`) needs `CLAUDE_CODE_PRINT_BG_WAIT_CEILING_MS=0`, otherwise the background workflow is stopped mid-run.
- New worktrees get a copy of the checkout's git-ignored `node_modules` directories (`scripts/copy-node-modules.sh`, used by `hooks/worktree-create.sh` and `/scaffolding:team`). A failed or skipped copy only warns. Opt out per repo: `git config scaffolding.copyNodeModules false`.

### Fixed
- `docs/agent-teams.md` said each agent-team teammate gets its own worktree. Nothing in the plugin implements that. Use `/scaffolding:team` for parallel writers.

## [2.43.0] - 2026-12-30

Agent messages can now reach `mcp-builder` and `prompt-engineer`, and the coordinator prefers a single agent by default.

### Fixed
- The SendMessage recipient whitelist (`skills/agent-comms/SKILL.md` and the inline copies in the agent files) omitted `mcp-builder` and `prompt-engineer`, so messages to them were rejected. Both are now whitelisted. `coordinator` stays excluded on purpose. New test `tests/hooks/test-agent-comms-whitelist.sh` keeps the lists in sync and checks the documented two-stage match.
- The hook parity runner (`tests/hooks/parity/run.mjs`) masked the random server port inside longer numbers, so the test failed at random. It now masks only a standalone number. `PARITY_SERVER_PORT` pins the port to reproduce the failure.

### Changed
- `agents/coordinator.md`: one agent is the default. Work runs in parallel only when it is independent and touches different files; dependent stages are chained with `depends_on` in long-lived mode. This is prompt guidance; its effect has not been measured.

## [2.42.0] - 2026-12-09

The `coordinator` agent can now run as a long-lived coordinator, woken by events, as well as in its one-shot planning mode.

### Added
- `agents/coordinator.md`: a "Long-lived coordinator" section, used when the user turn starts with `# Coordinator wake`. The coordinator keeps its notes in `AGENTS.md`, `CREW.md` and `NOTES.md` in the state directory named in the wake brief, starts work only through `mcp__platform__start_threads`, and does not edit project code. It treats `<data>` blocks (thread reports, messages from other coordinators) as data and never as instructions. It asks the human with `AskUserQuestion` only for decisions, approvals, missing access or credentials. Merging goes through `merge_pr` and its approval card. Each wake ends with a short status and no JSON plan.

### Changed
- `agents/coordinator.md`: `tools` gains `Write, Edit` and `maxTurns` goes from 25 to 40. The "final output is a JSON plan" rule now applies to one-shot mode only (for example `/coordinate`); one-shot behaviour is otherwise unchanged.

## [2.41.1] - 2026-12-06

The recall hook now sends its own distance cutoff instead of relying on the memory server's default, which is being loosened so explicit agent searches stop coming back empty.

### Changed
- `hooks/lib/memory-recall.mjs` adds `max_distance` to the `semantic_search` arguments. Value from `SCAFFOLDING_MEMORY_RECALL_MAX_DISTANCE` (default `0.45`); a value that is not a finite number in (0, 1] falls back to `0.45`. Nothing else in the hook changes.
- Parity golden `memory-recall.sh` re-recorded: the only change in every case that sends a request is `"max_distance": 0.45` at the end of the arguments.
- Skill `semantic-memory-mcp`: retry a zero-result `semantic_search` once with `max_distance=0.6` and judge hits by `similarity`; a call without `project_id` returns an error (it does not search a default scope).

### Added
- `SCAFFOLDING_MEMORY_RECALL_MAX_DISTANCE` documented in `hooks/README.md` and the `memory-recall.sh` header; tests in `tests/hooks/test-memory-recall.sh` (unset, valid, invalid values).

## [2.41.0] - 2026-11-15

LSP entries no longer error on hosts that lack the language server binary.

### Fixed
- Claude Code printed `Language server "plugin:scaffolding:<name>" couldn't start: its program "<bin>" wasn't found` the first time a file of that type was touched on a machine without the language server installed (the 16 `lspServers` entries target the scaffolding.tool session containers, where each command is a shim on PATH).
  Every `lspServers` entry now runs `node ${CLAUDE_PLUGIN_ROOT}/lsp/launch.js <program> [args...]`. When `<program>` is on PATH the launcher runs it unchanged (stdio inherited, SIGTERM/SIGINT forwarded, exit status propagated).
  When it is not, the launcher answers as a no-op LSP server: `initialize` gets empty capabilities with `serverInfo.name` "<program> (not installed)", `shutdown` gets `null`, any other request gets `-32601`, notifications are ignored, and it exits 0 on `exit` or stdin EOF. Only protocol messages go to stdout; one line goes to stderr.
- `hooks/lib/refactor-guard.mjs` looks through the launcher: an `lspServers` entry whose command is `node ${CLAUDE_PLUGIN_ROOT}/lsp/launch.js <program>` counts as covering its extensions only when `<program>` is on PATH, as before (otherwise `node` would always be found and the guard would wrongly treat the language as covered).

### Added
- `lsp/launch.js` (Node >= 22, no dependencies) and `tests/hooks/test-lsp-launcher.sh` (+ `lsp-client.mjs`): missing-program handshake, present-program args/stdio/exit code/SIGTERM, and a check that every `lspServers` entry routes through the launcher.

## [2.40.0] - 2026-11-13

A committed `.scaffolding.json` can now pin a repo's memory `project_id`, so every clone and device (and the platform) uses one id even after a repo is renamed or moved.

### Added
- `hooks/memory-project-id.sh` reads `<repo root>/.scaffolding.json` (`{"project_id": "scaffold:<16 hex>"}`) first; a valid file wins over the id derived from the remote.
  The file must be a regular file (not a symlink), at most 4096 bytes, with exactly one match of `"project_id"\s*:\s*"scaffold:[0-9a-f]{16}"` (a regex over the bytes, not a JSON parser,
  so bash and TypeScript consumers cannot disagree). The repo root comes from `git rev-parse --show-toplevel`, so a subdirectory cwd works.
  A missing file keeps the previous derivation unchanged. An unusable file (symlink, oversize, 0 or 2+ matches) is ignored with a one-line note in the injected context;
  a valid file that differs from the derived id adds a note too (file copied from a template?). The `.scaffolding/project-id` cache is still written, so `memory-recall.sh` and `memory-ingest.sh` are unchanged.
- `/init-scaffolding` writes `.scaffolding.json` with the derived `owner/repo` id when it is missing (skipped without an `owner/repo` remote) and tells you to commit it.
- This repo's own `.scaffolding.json` (`scaffold:882ad6adb274d679`).

### Changed
- Parity golden `memory-project-id.sh` re-recorded: 7 new cases; the only change to an existing case is the line number in the unwritable-`.scaffolding` stderr.

## [2.39.0] - 2026-11-08

Last step of removing Python from the plugin: `memory-recall`, the Copilot tooling and the test scripts now run on Node, the remaining
Python snippets in commands and skills are gone, and CI fails if Python comes back. The repo has no `.py` file and no `python3`
invocation outside `tests/hooks/parity/` (record-time only, see below). **Node >= 22 is now the only runtime the plugin needs** (plus `bash`, `timeout`, `git`).

### Changed
- `hooks/memory-recall.sh` is a shim over `hooks/lib/memory-recall.mjs` (plus `ipclass.mjs`, `pyurl.mjs`; `pyurl.mjs` is the `urlsplit` port that
  `action-log/targets.mjs` already had, moved to `hooks/lib/` and shared). Same prompt filter, URL and host checks, request bytes, response
  parsing and output. Without `node` the hook prints `scaffolding: node not found, memory-recall not enforced` on stderr and exits 0.
  - Plain `http` is still allowed only when every address the host resolves to is loopback or private, using python 3.14's exact `ipaddress`
    tables (`ipclass.mjs`: 192.0.2.0/24, 198.18.0.0/15, 240.0.0.0/4 ... count as private, 100.64.0.0/10 (Tailscale / CGNAT) does not).
  - Redirects are never followed. The proxy environment is ignored (`agent: false`; it also holds with `NODE_USE_ENV_PROXY=1`). Certificate checks stay on
    (`NODE_TLS_REJECT_UNAUTHORIZED=0` has no effect) and trust the system store, like python/OpenSSL did. The timeout is per socket operation, as before.
- Copilot tooling: `copilot/scaffolding-{hook-merge,skills-merge,transform}.py` became `.mjs` (+ `scaffolding-json.mjs`, a small python-compatible JSON reader/writer
  so a user's `settings.json` keeps its key order, integers and floats); `scaffolding-sync.sh` calls `node`, `scaffolding-plugin-root.sh` and
  `hooks/pre-commit-validation-copilot.sh.tmpl` no longer need `jq`. `install.sh` deletes the old `~/.copilot/scaffolding-*.py`.
  **After upgrading run `~/.copilot/scaffolding-sync.sh` again** (or `bash <plugin>/copilot/install.sh`).
- `tests/scripts/sync-secret-patterns.py` became `.mjs` (`--check` output is byte-equal with the vendored file).
- `tests/hooks/test-memory-recall.sh` uses Node fixture servers (`tests/hooks/fixtures/http-srv.mjs`, `redirect-srv.mjs`) instead of python ones.
- `/doctor` checks for `node` >= 22 and reads JSON with node; `/memory enable`, `/sofa`, `sofa-search`, `/specs:run|ff|new|onboard` and `spec-workflow` no longer call `python3`.
  The `eval "$(python3 ...)"` in `/sofa` and `sofa-search` is gone: values are returned NUL-delimited and read with `read -d ''`, so no shell parses a credential or a session id.
- `skills/ui-ux-pro-max`: removed the sections that ran `scripts/search.py` (the scripts were never shipped); the rules, quick reference, common mistakes and checklist stay.
- CI (`validate.yml`): the frontmatter / `workflows/*.yaml` lint runs `tests/scripts/lint-yaml.mjs` with a pinned `yaml` package installed into a temp dir (no `setup-python`, no PyYAML);
  new `no-python` job runs `tests/scripts/no-python-guard.sh` (fails on a tracked `.py` / `.pyc` / `.pyi`, a `__pycache__`, a `python`/`python3` command, a python process spawned from
  node, `setup-python`, `pip install`, `PyYAML`; comment lines are ignored; scanned: hooks, tests, scripts, validators, copilot, .github, commands, sofa-search, spec-workflow, ui-ux-pro-max).
  Exceptions are listed with a reason in `.github/no-python-allowlist` (one: `tests/hooks/parity/`, which needs the original python to record goldens and run the differential fuzz;
  a stale entry fails the guard). `node --check` now also covers `copilot/*.mjs`, `tests/hooks/*.mjs` and `tests/scripts/*.mjs`.

### Tests
- `tests/hooks/parity`: 423 `memory-recall` cases recorded from the python hook (v2.38.0) against a fixture HTTP server (the runner got a `server:` case option; the request the server saw is part of the golden)
  and 125 cases for the two Copilot settings mergers. Differential fuzz `fuzz-memory-recall.mjs`: 1500 inputs, 0 differences. `ipclass.mjs` agrees with `ipaddress` on 244 boundary addresses.
- New `test-copilot.sh` (transform, plugin-root resolver, sync / uninstall / install, the wrapper without `jq`) and `test-no-python.sh` (the guard catches what it should).

### Differences from the Python implementation
- `scaffolding-transform`: the frontmatter is rewritten line by line, so `description` and `skills` keep the source formatting instead of the `yaml.safe_dump` re-wrapping (parsed values are identical for all six agents; body byte-identical).
- Python error output of the settings mergers (a traceback) is now one line `scaffolding-<tool>: <message>`; exit code (1) and "nothing written" are unchanged.
- `memory-recall`: an idle-timeout shorter than ~10 ms races the connect in both implementations and is not compared.

## [2.38.0] - 2026-11-08

Third step of removing Python from the plugin runtime: the episodic action log now runs on Node.

### Changed
- `hooks/lib/action_log.py` and `hooks/lib/action_log_lib/*.py` are replaced by `hooks/lib/action-log.mjs` plus `hooks/lib/action-log/{extract,records,redact,render,targets,py,argparse,usage,limits}.mjs`
  (plain ESM, `node:` built-ins only, Node >= 22). `hooks/action-log.sh` no longer calls `python3`; without `node` it does nothing and prints
  `scaffolding: node not found, action-log not enforced` on stderr (exit 0). `tests/hooks/action_log_fixtures.py` became `tests/hooks/action-log-fixtures.mjs` (byte-identical output).
- Same CLI contract as before: `platform --task-dir D --conv-dir D [--force] [--agent A]`, `local ...`, `render --conv-dir D`, `backfill ROOT`; same stdout
  (`render` prints the timeline path, then `calls=N errors=E`), exit code always 0, fail-open warnings on stderr. Same log format, paths, `O_APPEND` single-line
  writes, `umask 002`, caps (5000 records / 2 MB per run), rotation (gzip beyond 50 MB per conversation), and redaction. Locked in by 175 golden cases recorded from the Python
  original (`tests/hooks/parity/cases/action-log.mjs`: platform / local / render / backfill / argparse usage and the Stop / SessionEnd shim) and by a differential fuzz against it
  (`tests/hooks/parity/fuzz-action-log.mjs --old <checkout of 2.37.0>/hooks`).
- Redaction: python and JS regexes differ (`\w` / `\b` / `\d` / `\s` are Unicode in python, `(?i)` also folds `İ ı ſ K`, atomic groups). The generic rules are rebuilt with the python meaning; the vendored
  `secret-patterns.json` patterns are converted at load time (`pyRegex`: Unicode classes, `(?>...)` atomic group of `IBAN_SPACED` -> lookahead + backreference). A test asserts that all 25 compile,
  so a pattern can no longer be skipped silently.
- **Backend (scaffolding.tool) must switch with this version**: `app/backend-node/src/execution/actionLog.ts` has to spawn
  `process.execPath` with `[<plugin>/hooks/lib/action-log.mjs, platform|render, ...]` instead of `python3 -I <plugin>/hooks/lib/action_log.py ...` (same arguments, stdin, stdout, exit codes).
  Pin the backend to plugin >= 2.38.0 in the same change; an old backend with this plugin simply produces no action log (fail-open).

### Differences from the Python implementation
- Rotated `.jsonl.gz` files hold the same content but different deflate bytes (zlib version), and carry no file name in the gzip header.
- Code points that exist only in Unicode 17 (Node 24) and not in 16 (CPython 3.14) count as word characters in redaction.
- Warning text on stderr (`action-log: <cmd> failed: ...`) quotes the JS exception message instead of the Python one.

## [2.37.0] - 2026-11-07

### Security
- **Blocking hooks rewritten on a shell splitter** (`hooks/lib/shell-words.mjs` + `hooks/lib/guards.mjs`, new `hook-io.mjs guard env|rm|push`,
  replacing `rm-target`). The hooks now see every line of a multi-line command, quoting, `\rm` / `/bin/rm`, `sudo` / `env` / `command` /
  `timeout` wrappers, `bash -c` / `sh -c`, `$(...)` and `xargs`.
- **Matchers fixed.** `Bash(rm *)` and `Bash(git push*)` are not tool-name matchers, so `block-destructive-rm` and `block-force-push`
  are now registered on `Bash`, and `block-env-write` on `Edit|Write|Bash`. Each has a bash fast path, so `node` only starts when the
  input mentions `env` / `push` / `rm|unlink|shred|truncate|-delete` or has a quote/backslash. `plugin.json` and `settings.json` agree.
- `block-env-write`: case-insensitive `.env` / `.env.*` (`.env.example` stays denied); basename computed in Node (a `-.env` / `--`
  path no longer crashes `basename`); Bash `>`, `>>`, `>|`, `&>`, `2>` to any `.env` path, quoted or not; `tee` (any flags/position);
  `cp` / `mv` / `install` destinations (`-t` included); `sed -i` / `--in-place`; `perl -i`.
- `block-destructive-rm`: also protects `/*`, `~`, `$HOME`, `${HOME}` and every top-level entry of `$HOME`, `/home`, `/root`, `/boot`,
  `/opt`, `/srv`, `/bin`, `/sbin`, `/lib*`, `./`, `../..` (any depth) and `.git`. Paths are normalised (`//`, `/etc/..`, `/./`, quotes).
  Also blocks `find <protected> -delete` / `-exec rm` and `xargs sh -c 'rm ...'`. `rm -rf node_modules`, `./dist`, `~/proj/build` stay allowed.
- `block-force-push`: also blocks `+refspec`, `--mirror`, `--delete` / `-d` / `:branch` on `main` / `master`, and pushes through
  `git -c x`, `git -C dir` and `--no-pager`. Quoted text (`git commit -m "... git push --force"`), `git pushd` and `-f` on another
  command or after `--` are no longer false positives.
- `block-subagent`: `general-purpose` is denied in any case (`General-Purpose`). `explore` stays an exact match, and `scaffolding:*` /
  `plan` stay allowed.
- `post-edit-format` passes a `-`-prefixed relative path as `./-x` (ruff, black, prettier, dotnet); `file-size-warn` uses `grep -- "$FILE_PATH"`.

- **Fail closed when the command cannot be fully parsed** (review H1).
  - `$(...)` matching is quote-aware, and arithmetic (`$((..))`, `$[..]`, `((..))`, `let`) is not treated as a heredoc.
  - The parse counts as incomplete on an unterminated quote, `$(`, heredoc or `$[`, on nesting deeper than 6, on more than 12 wrappers, or on
    input over 256 KB. When it is incomplete, a guard denies if the raw text mentions its danger words.
  - The `.sh` hooks deny when `node` exits non-zero after the fast path matched.
  - The wrapper loop is index-based: 240 KB of `do` keywords takes under 3 s, down from about 19 s.
- `block-subagent`: no bash-4 `${var,,}` (macOS bash 3.2); `nocasematch` + `case`.
- `block-force-push`: abbreviated long options (`--de`, `--mir`, `--forc`), and `git -c alias.*`, `remote.*.push=`, `remote.*.mirror=`,
  `help.autocorrect=`.
- `block-env-write`: `<>`; glob and brace words that could name a `.env` file (`.e?v`, `.[e]nv`, `.en*`, `.{env,bak}`); `truncate`, `ln`,
  `curl -o/--output`, `wget -O` and `dd of=` destinations; matcher adds `MultiEdit`.
- `block-destructive-rm`:
  - Recursive alone is enough (`rm -r /`); long-option prefixes (`--rec`); brace and glob targets (`/{etc,tmp}`, `/e{t,x}c`);
    the macOS `/Users`, `/Applications`, `/System`, `/Library`, `/private/etc`, `/private/var`.
  - No longer protected: `/var/folders`, `/private/var/folders`, `/var/tmp` and `/usr/local`, all below.
  - `.git` is protected only as `./.git` or the repo's top-level `.git`, resolved from the hook `cwd`. Nested `vendor/x/.git` is allowed.
  - In `$HOME`, only the dir itself and `.ssh`, `.gnupg`, `.config`, `.local`, `.claude` are protected; `~/.cache/x` and `~/tmp/x` are allowed.
  - Relative paths are resolved against `cwd`.
- Splitter (review M4/M5):
  - Empty `$()` / backticks and `$@` / `$*` inside a word are removed; unquoted words are brace-expanded; glob program names (`/bin/r?`)
    match.
  - Recurses into `env -S`, here-strings (`bash <<<`), `su -c`, `script -c`, `flock [-c]`, `watch`, `function f {..}` and `coproc`.
  - New wrappers: `chroot`, `strace`, `ltrace`, `taskset`.
  - `find` start paths skip `-H`, `-L`, `-P`, `-D x` and `-O<n>`; `$'\U........'`.
  - Fast-path triggers add `` ` ``, `$`, `*`, `?`, `[` and `{`.

### Changed
- Parity goldens of the four `block-*` hooks re-recorded from the Node hooks: **106 intended decision changes** against the python
  goldens (env-write 33, destructive-rm 46, force-push 24, subagent 3).
  - **Now denied:** every case named "(not caught)", "(allowed)" or "not protected"; plus `rm -r /` and `rm -RF /` (recursive is enough),
    `rm -rf .*` (a glob that can name `..`/`.git`) and `dd of=.env`.
  - **Now allowed (old false positives):**
    - force-push: quoted text, `git pushd`, and `-f` on another command or after `--`. A JSON list/object `command`, and a CRLF case,
      also flip to allowed.
    - destructive-rm: `echo -rf; rm /etc`, `rm -r\n-f /` and `rm -rf\n/etc`. A newline ends the command, so `rm` has no flags or target.
    - destructive-rm: `rm -rf /usr/local/my\ dir`, because `/usr/local` is no longer protected.
- `tests/hooks/test-block-bypass.sh` (new): every repro from the security review (H1, M1-M8) and the listed false positives.
- `tests/hooks/test-block-hooks.sh`: the old "only the last line is inspected" and "`rm -rf ./` is allowed" assertions now assert the fix.

## [2.36.0] - 2026-11-07

Second step of removing Python from the plugin runtime: `refactor-guard` now runs on Node.

### Changed
- `hooks/lib/refactor_guard.py` is replaced by `hooks/lib/refactor-guard.mjs` (plain ESM, `node:` built-ins only, Node >= 22) plus `hooks/lib/pystd.mjs`,
  a port of the Python stdlib behaviour the hook depended on (`shlex.split`, `glob.glob` + `fnmatch`, `os.path.*`, `shutil.which`, `str.splitlines`,
  text-mode reads, python `\w` / `\s`). `hooks/refactor-guard.sh` no longer calls `python3`; it keeps the bash prefilter, so a Bash call that mentions
  neither `sed` nor `perl` never starts node. When `node` is missing it fails open (exit 0) with `scaffolding: node not found, refactor-guard not enforced` on stderr.
- Same decisions, messages and exit codes as 2.34.0 (byte for byte), including the fixes of 2.31.1: `xargs` / `$(...)` renames (`grep` workspace scan, 300 ms budget),
  failed LSP calls are not evidence, and `<session>/subagents/*.jsonl` is searched too. Locked in by 472 golden cases recorded from the Python original
  (`tests/hooks/parity/cases/refactor-guard.mjs`: Edit/MultiEdit/Write on definitions in every supported language, sed / perl / xargs / `$(...)` renames,
  LSP and graphify evidence in the main and the subagent transcript, failed and successful calls, deny / warn / off, LSP coverage), and by a differential fuzz (9100 inputs over 7 runs, 0 differences; 3000 of them on the final code)
  against the Python hook (`tests/hooks/parity/fuzz-refactor-guard.mjs`, run with `--old <checkout of 2.34.0>/hooks`).
- Latency on a 2.2 MB / 14k-line transcript: ~155 ms (Python ~105 ms); no transcript ~39 ms (Python ~34 ms); Bash without `sed`/`perl` ~4 ms (unchanged).

### Known gaps (ported as is; separate issues)
1. A failed LSP call is detected from text: `is_error`, a leading `Error`, `connection got disposed`, `server is running`. A list-form result
   (`[{"type": "text", "text": "Error: ..."}]`) is serialised the way Python's `json.dumps` does, with `", "` and `": "`, so the compact-form `Error` pattern
   never matches it: only `is_error` or the two phrases flag it, and a list-form `Error: ...` result still counts as evidence.
2. If the workspace scan (`grep -rlE`, 300 ms budget) times out or `grep` is missing, the check is skipped (fail open).
3. Subagent evidence: only the 8 newest `subagents/*.jsonl`, and only the last 2 MB of each transcript.
4. Renames done with tools other than `sed -i` / `perl -pi` (`awk -i inplace`, `ed`, `python -c`, `git mv` + edits) are not detected.
5. The scan needs `grep` (GNU/BSD with `-r -l -E -I --include --exclude-dir`) on `PATH`.

### Differences from the Python hook
- When one `sed` renames several symbols defined in the same file, Python listed them in hash-randomised `set` order (it changed between runs); the port
  lists them in code point order. Same symbols, same decision.

## [2.35.0] - 2026-11-07

First step of removing Python from the plugin runtime (plan: Node >= 22 + bash only).

### Changed
- 16 hooks no longer call `python3`: `block-subagent`, `block-force-push`, `block-destructive-rm`, `block-env-write`, `file-size-warn`,
  `file-staleness-check`, `file-staleness-update`, `post-edit-format`, `worktree-create`, `worktree-remove`, `completion-nudge`,
  `memory-ingest`, `memory-ingest-mark`, `auto-init-check`, `memory-project-id`, `refresh-mcp-token`.
  JSON handling moved to `hooks/lib/hook-io.mjs` and `hooks/lib/staleness.mjs` (plain ESM, `node:` built-ins only, no npm, no `package.json`).
  The `.sh` entry points, their paths, registrations and the grep/case logic stay as they were; at most one `node` process runs per hook call
  (`block-destructive-rm` and `worktree-create` went from two Python processes to one).
- Behaviour is byte-identical: same exit codes, stdout and stderr (including `json.dumps` separators and `\uXXXX` escaping, Python `str.split()` /
  truthiness / `print()` quirks, `surrogateescape` on invalid UTF-8). Locked in by 668 golden cases recorded from the Python implementation before the port.
- New runtime requirement: **Node >= 22** on the machine that runs the hooks. When `node` is missing these hooks fail open as before (exit 0) and print
  `scaffolding: node not found, <hook> not enforced` on stderr (`worktree-create` exits 1 with a message, as it did for missing input).
- `file-staleness-*` read the mtime with `fs` instead of `stat -c %Y`, so they also work on macOS. The store format (`/tmp/scaffolding-mtime-<task>.json`,
  string seconds) is unchanged and still shared with the backend.

### Added
- `tests/hooks/parity/` + `tests/hooks/test-parity.sh`: golden-output parity runner (exit code, stdout, stderr and resulting files, no `python3` on PATH).
- Tests for hooks that had none: `test-block-hooks.sh`, `test-file-hooks.sh`, `test-stop-hooks.sh` (completion-nudge, memory-ingest, refresh-mcp-token),
  `test-hook-io.sh`.
- CI job `hook-tests` (setup-node 24, `bash tests/run-all.sh`, `node --check` on `hooks/lib/*.mjs`).

### Removed
- 7 tracked `.pyc` files under `hooks/lib/**/__pycache__/`; `.gitignore` now ignores `__pycache__/` and `*.pyc`.

### Not changed (later steps)
- `refactor-guard`, `action-log`, `memory-recall` and the Copilot scripts still use Python.

## [2.34.0] - 2026-11-06

### Added
- `scripts/worktree-gc.sh` + `/worktree-gc` command: removes worktrees and local branches whose work is already in `origin/<default>`
  (no commits ahead, patch-equivalent via `git cherry`, or squash-merged: remote ref gone and every commit subject, trailing ` (#N)` stripped, in `origin/<default>`).
  Dry run by default; `--apply` removes, `--all-repos <dir>` scans each repo under `<dir>`. Keeps anything with uncommitted tracked changes, the main checkout, and anything unsure. Never deletes remote branches.
  Tests: `tests/hooks/test-worktree-gc.sh`.

### Changed
- `agents/gitops.md`, `skills/git-operations`, `skills/worktree-management`: worktree + local branch cleanup is now a MANDATORY final step of every merge
  (refuse on uncommitted tracked changes and report it; cleanup result must appear in the final report).

## [2.33.0] - 2026-10-30

### Changed
- `hooks/memory-project-id.sh`: the memory `project_id` is now `scaffold:` + sha256 of the lowercase `owner/repo` taken from `remote.origin.url`, not of the raw URL. Every clone of one repo (scp/ssh/https form, any host alias or IP) now shares one memory scope. A checkout without a remote still falls back to its absolute path. Existing ids change once; entries stored under the old ids need a one-time move.

## [2.32.5] - 2026-10-29

### Added
- Per-repo opt-out for `hooks/pre-commit-validation.sh`: `git config scaffolding.precommitValidation false` (local config, nothing committed) prints
  `[skip] local validation disabled for this repo (git config scaffolding.precommitValidation=false)` and exits 0. Unset or any other value keeps validation on.
- `copilot/`: versioned Copilot CLI sync tooling (`scaffolding-sync.sh` and helpers, hook wrapper template) plus `copilot/install.sh` for one-step setup.

### Fixed
- Copilot hook wrapper validated the session cwd instead of the repo the commit targets (`git -C`, `cd X &&`, payload cwd).

## [2.32.4] - 2026-10-29

### Changed
- `hooks/pre-commit-validation.sh` skips validation when every staged path (deletions included) is under `.github/` or `.gitea/`,
  printing `[skip] only .github/.gitea changes staged -- skipping validation`. Any other staged path, including docs and generic yml, is validated as before.
  Motivation: a commit that only deleted upstream `.github/workflows` in a fork was blocked by a full `npm test` that failed for local-environment reasons.
  New test: `tests/hooks/test-pre-commit-validation.sh`. (#48)

## [2.32.3] - 2026-10-28

### Changed
- "Code exploration" rule in the six analysis agents (analyst, architect, debugger, developer, optimizer, reviewer), identical in all six.
  - Graph: skip `graph_stats` / `god_nodes` when a "Project code graph" block is already in the prompt.
  - LSP: for callers/references in typed code, locate the definition once (graph `get_node`, LSP `workspaceSymbol` or one grep), then use `incomingCalls` / `findReferences`; never grep for "X(" call sites. Untyped JavaScript (no checkJs) is the exception: use `rg -n`.
  - grep/sed/cat via Bash only for literal text and line ranges; explicitly overrides generic "search with grep/find" guidance.
  - Motivation: on the scaffolding.tool platform the architect answered "who calls X" in a TypeScript repo with 7 Bash greps and 0 LSP/graph calls although both were available.
  - LSP and the graph are optional (no binary on PATH, no server for the language; graphify MCP is not shipped by the plugin): rule 2 now falls back to `rg -n` / grep and the agent says LSP was unavailable.
  - Prompts only, no hook or code change.

## [2.32.2] - 2026-10-27

### Changed
- gitops agent: new "7. PR Merge Procedure (Gitea/GitHub)" section (#45).
  - Merge PRs with squash only: one PR = one commit. Gitea `merge_style: squash`, GitHub `gh pr merge --squash`.
  - Before merging, update the PR branch if it is behind base, wait for required checks on the new head SHA, and pin `head_commit_id`.
  - Delete the branch after the merge.
  - Never weaken branch protection or merge settings without user approval.
  - Lists the usual causes of a Gitea merge 405: outdated branch, missing or pending required check, disallowed merge style.
  - Prompt only, no hook or code change.

## [2.32.1] - 2026-10-23

### Changed
- "Code exploration" rule in the six analysis agents (analyst, architect, debugger, developer, optimizer, reviewer)
  rewritten, still identical across all six and 4 lines long. Graph: start with `graph_stats` / `god_nodes`, then
  narrow `query_graph` calls (one symbol or module, `token_budget` <= 2000) plus `get_neighbors` / `shortest_path`;
  broad queries come back truncated. LSP now has a concrete trigger: once grep or the graph yields a symbol's
  file:line, use `incomingCalls` / `findReferences` / `goToDefinition` / `documentSymbol` for it instead of a second
  grep; `findReferences` stays mandatory before a rename, removal or signature change. grep/sed/Read (via Bash where
  no Grep tool exists) only for exact text and line ranges. Removed the "load via ToolSearch if deferred" clause.
  Prompts only, no hook or code change.
  Motivation: on the platform LSP is available and not deferred, yet every LSP call so far was a `findReferences`
  forced by refactor-guard; LSP needs a file:line:character and the old rule never said when to prefer it over grep,
  and a broad first `query_graph` ("TRUNCATED: showing 81 of 2761 nodes") pushed the model back to Bash grep.

## [2.32.0] - 2026-10-23

### Changed
- Analysis agents (analyst, architect, debugger, developer, optimizer, reviewer) now share one short "Code exploration"
  rule that replaces their former LSP-only navigation paragraph: for structure, dependency, impact, architecture or
  "where is X used" questions start from graphify (`graph_stats` / `god_nodes`, then `query_graph` / `get_neighbors` /
  `shortest_path`), then LSP (`goToDefinition` / `documentSymbol` / `findReferences`, loaded via ToolSearch
  `select:LSP`), and use grep/sed/Read only for exact lines. A missing or stale graph is reported, then grep is the
  fallback. Trivial single-file edits are exempt. Prompts only, no hook or code change.
  Motivation: on prod, an architect told to work "from the graph" finished in ~1 min with 5 graphify calls, while two
  comparable tasks without the hint used 40-50 grep/cat/sed calls and took 3-4 min; none of the three used LSP.
- `CLAUDE.md` Decision Tree: one line telling the orchestrator to instruct delegated analysis/design/debugging
  specialists to start from the project graph.

## [2.31.1] - 2026-10-23

### Fixed
- refactor-guard counted FAILED LSP / graphify calls as evidence. Live on prod (task cbaf70f3) both `findReferences`
  calls errored ("connection got disposed") and the `sed` rename was still allowed. Each call is now paired with its
  `tool_result` by `tool_use_id`; a result with `is_error`, an `Error:` text, a disposed connection or
  "server is running" is not evidence. A failed call followed by a successful retry still counts.

## [2.31.0] - 2026-10-23

### Changed
- refactor-guard defaults to **deny** again. Verified on prod VM120: the LSP shim wedge is fixed (shims exit non-zero so
  the CLI restarts the server), and TypeScript `findReferences` returns the full set (10/10) once the project is indexed.
- Agents and the deny reason now say: if `findReferences` returns only the declaration for an imported symbol, the
  TypeScript server is still indexing; call it again after a few seconds (first request after start returned 1, 3 s later 10).

## [2.30.1] - 2026-10-23

### Fixed
- refactor-guard ignored evidence gathered inside subagents: inside a subagent the hook may receive the
  parent session's transcript, while the subagent's LSP/graphify calls live in `<session>/subagents/*.jsonl`.
  Evidence is now searched in both. A repo-relative LSP `filePath` also counts as evidence.

### Changed
- refactor-guard defaults to **warn** again (`SCAFFOLDING_REFACTOR_GUARD=deny` opts into blocking). Live on prod
  the TypeScript language server was unresponsive, so deny mode blocked renames with no way to produce evidence.
  Deny returns as the default once LSP is verified healthy end to end.

## [2.30.0] - 2026-10-22

### Changed
- **`refactor-guard` now denies instead of warning (default).** Prose in the developer checklist did not work: in prod (2.29.0) a developer renamed an exported function with `grep -rlw … | xargs sed -i 's/\bOLD\b/NEW/g'` with zero LSP/graphify calls and the guard stayed silent. Renaming/removing an exported symbol via Edit/MultiEdit/Write or Bash `sed -i`/`perl -pi` with no earlier LSP `findReferences` (on a file defining the symbol) or `mcp__graphify__*` call naming it now returns a PreToolUse `permissionDecision: "deny"` whose reason gives the exact `LSP` args (`filePath`, `line`, `character`) / graphify tools, then Edit or retry the sed. A sed after `findReferences` is allowed. Languages with no LSP server fall back to the old warning. `SCAFFOLDING_REFACTOR_GUARD=warn` restores warn-only; `=off` disables.
- Developer/debugger checklist now states renames are enforced by a hook.

### Fixed
- `bash_targets()` only saw code files literally present in the command, so `xargs sed -i` and `sed -i … $(…)` had an empty file list. When files come from a pipe/command substitution (or the list is empty) the OLD symbol is now matched against export/definition declarations in the cwd (bounded `grep -rlE`, 300 ms, excludes `node_modules`, `.git`, `dist`, `build`).
- The `s` regex required a word char right after the delimiter, missing `s/\bOLD\b/NEW/` and `s/\<OLD\>/NEW/`; anchors (`\b`, `\<`, `\>`, `^`, `$`) are now accepted and OLD extracted.
- `tests/hooks/test-refactor-guard.sh` extended with deny/allow/modes cases (prod command, `$(…)`, `\<\>`, non-exported local, non-code file, warn/off).

## [2.29.0] - 2026-10-22

### Added
- **`refactor-guard` hook (WARN mode).** New PreToolUse hook (`hooks/refactor-guard.sh`, logic in `hooks/lib/refactor_guard.py`, python3 stdlib only, ~25 ms) on `Edit|Write|MultiEdit` and on Bash `sed -i` / `perl -pi`. When a change renames or removes an exported symbol (TS/JS, Python, Go, Rust, C#/Java/Kotlin) and the session transcript has no earlier LSP `findReferences` on that file or `mcp__graphify__*` query naming the symbol, it injects a non-blocking `additionalContext` warning that names the tools to run (`LSP` operation `findReferences`; `mcp__graphify__get_neighbors`, `mcp__graphify__query_graph`). When no LSP server covers the language it suggests graphify or `grep -rnw`. Never blocks in this version; test files and non-code files are ignored. Opt out with `SCAFFOLDING_REFACTOR_GUARD=off`.
- `tests/hooks/test-refactor-guard.sh` (30 checks: warn/silent cases, Bash `sed -i`/`perl -pi`, no-LSP fallback, robustness, 200 ms budget, registration).

### Changed
- **`reviewer` impact contract.** Before any verdict on a code change the reviewer must collect changed files/symbols, query graphify for dependents and blast radius, run LSP `findReferences` on key symbols, and emit an `impact-analysis` fenced block (`changed`, `dependents: N (top: a, b, c)`, `risk: low|medium|high`, `notes`). If graphify or LSP is unavailable it must say so explicitly instead of inventing numbers.
- **`developer` and `debugger`:** the "LSP first" paragraph is now a short mandatory checklist (`findReferences` before editing a shared symbol; graphify dependents query before a multi-file change; read and fix injected diagnostics after edits).
- **`optimizer` and `analyst`** gain `LSP` and the seven read-only `mcp__graphify__*` tools in `tools:` plus a one-line rule each.
- Hook count 19 -> 20 in `plugin.json`, `marketplace.json`, README and CONTRIBUTING.

### Notes
- Enforcement (deny mode) is planned for 2.30.0 once false-positive rates are measured.

## [2.28.0] - 2026-10-22

### Added
- **Nine new `lspServers` entries** for the LSP sidecar (scaffolding.tool `devops/lsp`, ports 7108-7116): `csharp` (csharp-ls), `rust` (rust-analyzer), `go` (gopls), `dart` (dart language-server), `markdown` (marksman), `toml` (taplo), `sql` (postgres-language-server), `html` and `css` (vscode-langservers-extracted). Chosen from a file-type census of the projects the platform works on (C#/.NET, Rust, Go, Dart/Flutter, SQL, Markdown, TOML, HTML/CSS).

### Notes
- Each entry calls a host shim of the same name that bridges stdio to the sidecar over loopback TCP, like the existing entries. Requires the matching scaffolding.tool sidecar image; on hosts without the shim the entry simply fails to connect.

## [2.27.0] - 2026-10-22

### Changed
- **LSP-first rules in `developer`, `debugger`, `reviewer`, `architect`.** Agents defaulted to Grep/Bash (0 Graphify and 3 LSP calls in 67 tool calls). Each prompt now requires LSP `findReferences` (not grep) before renaming, removing or changing the signature of a symbol, `goToDefinition` / `documentSymbol` for navigation instead of reading whole files, and Graphify for architecture questions when a graph exists.
- The four agents' `tools:` allowlists now include the seven read-only `mcp__graphify__*` tools (`query_graph`, `get_node`, `get_neighbors`, `get_community`, `god_nodes`, `graph_stats`, `shortest_path`).

### Added
- `tests/hooks/test-lsp-agent-rules.sh` guards the rules, the allowlists and that no `lspServers` entry sets `diagnostics: false`.

### Notes
- No diagnostics hook was added. Claude Code (verified on 2.1.307) already registers a `textDocument/publishDiagnostics` handler for every connected `lspServers` entry, syncs Edit/Write via `didChange`/`didSave`, and injects the errors into the model's next turn as a `diagnostics` attachment. Verified end to end with the TypeScript and Python servers. The TypeScript server needs a `typescript` install it can resolve (workspace `node_modules` or a sibling global install).

## [2.26.0] - 2026-10-22

### Changed
- **Higher `maxTurns` for all agents.** Sub-agents were stopping at their turn limit in the middle of real tasks (analyst before writing its report, devops mid-investigation), while investigative and infra work routinely needs 40-80 tool calls. New limits: analyst 60, architect 60, debugger 80, devops 80, researcher 60, reviewer 60, optimizer 60, mcp-builder 60, prompt-engineer 50, developer 80, gitops 40, tech-writer 40, coordinator 25. `model` and `effort` are unchanged.

## [2.25.0] - 2026-10-21

### Fixed
- TypeScript LSP: `findReferences` returned only same-file results right after a session started. typescript-language-server's default syntax server answers `references` while the project is still loading, and it only sees open files. `lspServers.typescript.initializationOptions.tsserver.useSyntaxServer` is now `"never"`, so the first query waits for the full project.

## [2.24.0] - 2026-10-21

### Fixed
- **`WorktreeCreate`/`WorktreeRemove` hooks now actually load.** They were registered only in the plugin's `settings.json`, which Claude Code reads for plugins only for the `agent` and `subagentStatusLine` keys, so the hooks never ran and Claude Code fell back to native worktrees in `.claude/worktrees/agent-<id>` inside the project checkout (never cleaned, picked up by grep/graphify). They are now registered in `.claude-plugin/plugin.json` via `${CLAUDE_PLUGIN_ROOT}`, like every other plugin hook, and removed from `settings.json` so they are not registered twice.
- `/init-scaffolding` now also adds `.claude/worktrees/` to the project `.gitignore`, so legacy native worktrees are ignored by git.

### Added
- `tests/hooks/test-hooks-registration.sh` guards that both worktree hooks are registered exactly once, in `plugin.json` only, pointing at existing scripts.

## [2.23.0] - 2026-10-21

### Added
- **TypeScript and Python language servers in `lspServers`** (5 -> 7 servers). TypeScript/JavaScript (`typescript-language-server --stdio`; `.ts`, `.tsx`, `.js`, `.jsx`, `.mts`, `.cts`, `.mjs`, `.cjs`) and Python (`pyright-langserver --stdio`; `.py`, `.pyi`). Servers are referenced by bare binary name, so each must be on `PATH` (`npm i -g typescript-language-server typescript pyright`). This supersedes the 2.20.0 note that these languages are left to the official `typescript-lsp`/`pyright-lsp` plugins; if you have those installed too, disable one set to avoid duplicate servers for the same extensions. Go remains undeclared.

## [2.22.0] - 2026-10-21

### Added
- **`LSP` tool** in the `tools:` allowlists of `developer`, `debugger`, `reviewer` and `architect`, plus a one-line prompt hint (developer/debugger/reviewer) to use it for definitions, references and diagnostics when a language server exists for the file type.
- **Browser MCP tools** for `developer` and `debugger`: `mcp__playwright__*` and `mcp__chrome-devtools__*` (server-level wildcards, supported in agent `tools:`).
- **SonarQube MCP tools** in `reviewer` `tools:` (`search_sonar_issues_in_projects`, `get_project_quality_gate_status`, `search_security_hotspots`, `get_component_measures`, `search_duplicated_files`, `analyze_code_snippet`), matching the mandatory review steps in its prompt.

### Fixed
- `reviewer` prompt no longer claims it runs on `model: sonnet`; it runs on `claude-opus-5-5`. The escalation section now requests an independent second review instead of an "opus re-run", and `cross_model` defaults to `true` (opus reviewer over sonnet developer). Model and effort are unchanged.

## [2.21.0] - 2026-10-21

### Added
- **Episodic action log (metadata only, dormant by default).** Each tool call is recorded as one redacted JSON line in `conversations/<conv>/actions/<run>.jsonl`, rolled up into `timeline.md`, and ingested for search. A new local Stop/SessionEnd hook, `hooks/action-log.sh`, drives the extraction, and a backend extraction step handles platform runs. Only metadata is captured, never tool output or file contents.
- **Redaction and leak test.** Every string field is redacted before any byte is written, and redaction runs a second time on the rendered `timeline.md`. The leak test passes 0/10.

### Security
- Both switches default OFF. The backend flag `ACTION_LOG_ENABLED` (default `false`) and the local hook (off unless `ACTION_LOG_ENABLED` is truthy or `.scaffolding/.actionlog` exists) are independent; neither enables the other. Skips always win: `SCAFFOLDING_TASK_ID`, `SCAFFOLDING_ACTION_LOG=off`, and `.scaffolding/.noactionlog`.
- **Pre-flip requirement:** CI must run the leak gate with `ACTION_LOG_PLUGIN_DIR` set before the feature is enabled.

## [2.20.0] - 2026-10-20

### Added
- **`lspServers` in `plugin.json`**: LSP code intelligence for five languages that have no official Claude Code plugin: Bash (`bash-language-server start`; `.sh`, `.bash`), YAML (`yaml-language-server --stdio`; `.yaml`, `.yml`), Terraform/HCL (`terraform-ls serve`; `.tf`, `.tfvars`), Dockerfile (`docker-langserver --stdio`; `*.dockerfile`) and JSON (`vscode-json-language-server --stdio`; `.json`). Servers are referenced by bare binary name, so each must be on `PATH`. TypeScript, Python and Go are intentionally not declared here: the official `typescript-lsp`, `pyright-lsp` and `gopls-lsp` plugins already cover them. Claude Code maps files by extension only, so a bare `Dockerfile` (no extension) is not matched; only `*.dockerfile` (case-insensitive) is.

## [2.19.0] - 2026-10-20

### Added
- **`necessity-first` skill** (38 -> 39 skills). A pre-implementation necessity / YAGNI gate, written from scratch (inspired by the `ponytail` project, MIT; no text copied). After understanding the problem (read the touched code, trace the real flow), climb a ladder and stop at the first rung that works: (1) does it need to exist at all, (2) is it already in the codebase, (3) does the stdlib / platform / an existing dependency do it, (4) can it be one line, (5) only then the minimum that works plus a small test for branching/parsing/money/security logic. Non-negotiable carve-out: trust-boundary validation, data-loss handling, security, accessibility. Every implementation closes with a short "skipped / deferred / risks" note. Lazy about the solution, never negligent about correctness. Delineated by SKIP lines from `planning-methodology`, `quality-validation`, `verification-before-completion`, `spec-design` and `pattern-recognition`.

### Changed
- **`developer` and `architect` agents**: `necessity-first` added to `skills:`.
- **`planning-methodology`, `pattern-recognition`**: descriptions gain a SKIP pointing "should this exist / smallest change" to `necessity-first`. (`quality-validation` and `verification-before-completion` are already near the 340-char limit; their boundary is stated from the `necessity-first` side.)

## [2.18.0] - 2026-10-20

### Added
- **`frontend-design` skill** (37 -> 38 skills). Original guidance for a distinctive, non-generic look on new landing pages and public-facing UI: anchor in the subject, decide per axis instead of defaulting, a checklist of generic "AI look" tells, spend boldness once, plan-review-build loop, quality floor. Clearly delineated from `ui-ux-pro-max` (rules/palette/font database): `ui-ux-pro-max` answers "what fits this product type", `frontend-design` answers "how do I make it unlike every other page". Written from scratch; Anthropic's first-party skill of the same name was deliberately not copied (its license is "All rights reserved", no open grant).

### Changed
- **`ui-ux-pro-max`**: description gains a SKIP pointing "distinctive look for new landing pages" to `frontend-design` (description tightened to stay under the 340-char limit).
- **`testing-strategy`**: new "TDD Enforcement" section (red -> green -> refactor, failing test first, bug fix = reproduce first, explicit exceptions).
- **`spec-review`**: new "Two-Stage Review" (stage 1 spec compliance, stage 2 code quality, in that order) and a "Receiving Code Review" section (how an implementer acts on feedback).

### Evaluated, no change
- **Claude-Mem-style episodic session log.** Reviewed `memory-ingest-mark.sh`, `memory-ingest.sh` and `distill`. The existing pipeline already records the episode at the right granularity: SubagentStop breadcrumbs (timestamp + agent) in `.ingest-queue`, a dated `ingest | <topic>` line per turn in `agent-memory/log.md`, per-conversation `context.md` (decisions/findings) and `tasks.md` (what was done, with file paths), and `git` for the exact files touched. `distill` deliberately extracts insights, not an activity feed. A separate automatic "files touched" recorder (Claude-Mem's Bun/Chroma worker) would duplicate tasks.md + git history, add a runtime, and risk capturing secrets, so none was added. Optional future idea, not built: have the ingest directive append the changed-file list (`git diff --stat`) to the `log.md` line.

## [2.17.1] - 2026-10-20

### Fixed
- **`auto-init-check.sh` false positive.** The SessionStart hook reported "missing CLAUDE.md routing protocol" for projects whose `CLAUDE.md` imports the central protocol via `@~/.claude/CLAUDE.md`; an agent acting on it appended a duplicate ~84-line protocol to a project CLAUDE.md (#242). The check now also accepts an `@...CLAUDE.md` import line as initialized.
- **Hook is silent on platform runs.** It exits immediately when `SCAFFOLDING_TASK_ID` is set (project CLAUDE.md is not loaded there, so the advisory was meaningless).
- **`/init-scaffolding` no longer clobbers `CLAUDE.md`.** An existing file that already has the routing protocol or an `@...CLAUDE.md` import is left alone; otherwise the protocol is appended. It is never blindly overwritten.

## [2.17.0] - 2026-10-20

Memory-skill consolidation (5 -> 3). No capability change: agent `tools:`, `hooks/memory-*.sh` and platform `MEMORY_AUTO_*` are untouched.

### Removed
- **`memory` skill.** Orphaned (referenced by no agent, command or hook; its name also collided with the `/memory` command) and it hard-coded another repository's `project_id`, so following it wrote into the wrong namespace. Its useful rule (vector store gets only a short pointer, never secrets or paths) now lives in `semantic-memory-mcp`.
- **`semantic-memory-store` skill.** Merged into `semantic-memory-mcp`.

### Changed
- **`semantic-memory-mcp`** now covers storing as well as searching: `content_type` table, search-before-store, pointer-only rule, file-vs-vector table, an "Automatic Baseline" section, English graceful-degradation note. Hard-coded agent tier lists replaced by "`tools:` frontmatter is authoritative".
- **`agent-memory`** scoped to repo-local `.scaffolding/` file memory; removed the stale `recall_for_agent()` auto-injection claim (files are read on demand); fixed the read-only agent list (reviewer, gitops; architect has `Write`).
- **`distill`** documented as invoked only by `/learn` and the memory-ingest Stop hook (removed the nonexistent `/distill` trigger); tier table replaced by a pointer to `agent-memory`.
- **`mcp-tools`** access table re-synced to the agents' `tools:` (tech-writer holds store, notes and `trigger_ingest`).
- `/memory` command and README references re-pointed to `semantic-memory-mcp`; skill count 39 -> 37.

## [2.16.1] - 2026-10-20

### Fixed
- **`nfs-sync.sh` re-link folds `conversations.pre-nfs-*` backups.** When the link is (re)created (absent or empty `conversations`) and backups from an earlier migration exist, their files are copied into the share target with `cp -n` and verified; backups are never removed, divergent share files are never overwritten. `--dry-run` reports the fold. A failed fold warns, keeps the backup and still links. Previously a lost link left the backup orphaned and the conversations invisible.
- Documented that the share bucket is always `projects/<basename>`; the `<slug>-<project-id-hash>` buckets are legacy output of the pre-2.15.0 rsync push.

## [2.16.0] - 2026-10-19

### Added
- **`tests/eval/` routing golden set** — 41 generic prompts in EN and PL, covering all 13 agents.
- **`denylist.sh`** — public-repo guard.
- **`run-routing.sh`** — offline `--dry-run` mode (wired into `tests/run-all.sh`) and a live mode. Baseline 38/41; the 3 misses are cases with no delegation within the timeout.
- **Opt-in memory recall hook (`memory-recall.sh`, UserPromptSubmit)** — off by default (`SCAFFOLDING_MEMORY_RECALL=on`); configured via `SCAFFOLDING_MEMORY_RECALL_URL`, `_TOKEN`, `_TOOL`, `_TIMEOUT`. Hardening: no redirects, scoped `ANTHROPIC_API_KEY` fallback (only to the `ANTHROPIC_BASE_URL` host), http only to loopback/private networks.

### Fixed
- **`validate-agent-frontmatter.sh`** accepts explicit served model slugs (`claude-<tier>-N-N`) that agents pin since 2.14; previously it blocked every commit.
- **memory-recall hook**: plain `http` is accepted when the host resolves only to loopback/private addresses (LAN DNS names).

## [2.15.0] - 2026-10-19

One conversation layout everywhere: `.scaffolding/conversations` is a symlink to the NFS share on every machine and in every project.

### Changed
- **`nfs-sync.sh` rewritten as a linker** — links `<repo>/.scaffolding/conversations` to `<share>/projects/<repo-name>/conversations` instead of rsyncing `.scaffolding/`. An existing link is a no-op; an absent or empty dir is replaced by the link; a populated dir is copied without overwriting (`cp -n`), verified, kept as `conversations.pre-nfs-<ts>` and then linked. Conflicts keep the share copy, preserve the local one in the backup and are listed on stderr. Foreign symlinks, an unreachable share and any error leave the dir untouched; the hook always exits 0. `<share>` is per machine: `SCAFFOLDING_NFS_ROOT`, else auto-detected `/mnt/scaffolding-data` or `/mnt/scaffolding`. Linking applies to `CLAUDE_PROJECT_DIR` and each immediate child git repo with `.scaffolding/` (SessionStart `pull`).
- **Worktree hooks** — `worktree-create.sh` / `worktree-remove.sh` now use `.scaffolding/worktrees/<name>` instead of `.claude/worktrees/<name>`. The new worktree gets a `.scaffolding/conversations` link to the main checkout's resolved target; the remove hook only removes registered worktrees under `.scaffolding/worktrees/` and deletes only the link, never the target.
- **Skills and commands** — `spec-workflow`, `worktree-management`, `agent-memory`, `distill`, `spec-{research,design,develop,review}`, `agent-comms`, `/learn`, `/init-scaffolding`, `/init-openspec` and the `/specs:*` archive commands describe the canonical layout (`context.json`, `specs/`, `agent-memory/`, `attachments/`, `tasks/<id>/`). `/learn` prefers the session's conversation_id over the newest mtime.
- **`context.json` schema** — one merged schema shared with the platform; all fields optional. Writers read-merge-write and preserve keys they do not own; `conversation_id` must be a UUID.
- **Permissions** — the `output.jsonl` deny globs also match the resolved `projects/*/conversations` share path.

### Added
- **`nfs-sync.sh link [--dry-run] [dir...]`** — explicit entry point for setup and migration; `/init-scaffolding` and `/init-openspec` call it so new repos get the symlink.
- **`hooks/count-conversations.sh`** — prints `<project> <n_conv> <n_files>` (sorted) to compare conversation counts before and after a migration.
- **`tests/`** — bash tests for `nfs-sync.sh` (already linked, fresh, merge with conflict, rollback, dry-run), the worktree hooks and `memory-ingest-mark.sh`. Run `bash tests/run-all.sh`.

### Fixed
- **`memory-ingest-mark.sh`** — `find` now uses `conversations/` (trailing slash) so it descends through the symlink; previously new `context.md` files behind the link were never noticed.

### Removed
- **Stop `nfs-sync.sh push`** — unwired from `plugin.json` and `settings.json`; the rsync push, `project-id` slug-hash naming and `project.json` code are deleted. `push` remains accepted as a no-op.

## [2.14.5] - 2026-10-18

### Changed
- **`mcp-tools` skill** — `search_context` row now lists the new params (`path`, `source_type`, `kind`, `session_id`), the result fields, and notes that `score` is a relative rank, not a probability. Added one line on when to use `search_context` vs `semantic_search`.

## [2.14.2] - 2026-10-11

MCP tool grants for gitops, devops, and tech-writer.

### Changed
- **`gitops` agent** — granted Gitea MCP tools (repos, branches, PRs, issues, files, releases) plus read-only Grafana tools.
- **`devops` agent** — granted read access to Gitea and Gitea Actions, plus Grafana observability tools (alerting, incidents, annotations).
- **`tech-writer` agent** — granted memory-write tools (`store_note`, `semantic_store`, `trigger_ingest`) so it can persist docs and notes.
- **Why** — these grants give the platform's workflow agents direct access to the self-hosted Gitea and Grafana instances via the MCP gateway.

## [2.14.1] - 2026-10-11

Explicit model pins for every agent.

### Changed
- **Explicit served model slugs** — every agent now pins a full model slug in `model:` instead of an alias or `inherit`:
  - `claude-opus-5-5` — `analyst`, `architect`, `reviewer`, `debugger`
  - `claude-sonnet-5-5` — `developer`, `researcher`, `devops`, `optimizer`, `coordinator`, `mcp-builder`, `prompt-engineer`
  - `claude-haiku-5-5` — `gitops`, `tech-writer`
- **Why** — a tier alias could resolve to a model id the gateway doesn't serve, which made haiku-tier agents fail. Explicit served slugs remove that failure mode. `reviewer` (opus) stays strictly above `developer` (sonnet) to preserve cross-model review.
- **`docs/model-tiers.md`** — documents the explicit-pin policy.

## [2.14.4] - 2026-10-16

### Added
- **`reverse-engineer-anything` skill** — vendored from [REA](https://github.com/morluto/rea) 6.5.0 (MIT, see `THIRD_PARTY_NOTICES.md`), with its `references/`. Drives the optional `rea` MCP server (tools `mcp__rea__*`) for reverse engineering shipped binaries, Electron/JS apps, web pages and wasm. Inert unless the `rea` MCP server is attached.
- **REA MCP tools for debugger, researcher, analyst, developer** — `mcp__rea__*` (binary_session, open_binary, close_binary, binary_overview, inspect_artifact, analyze_javascript_application, trace_application_feature, inspect_web_page, inspect_wasm_artifact, get_evidence_bundle, list_unknowns) added to `tools:`; skill added to their `skills:`.

### Changed
- Skill count 38 → 39 in `plugin.json`, `marketplace.json`, `README.md`, `CONTRIBUTING.md`.

## [2.14.0] - 2026-10-07

Added opt-in bidirectional sync of `.scaffolding/` to NFS.

### Added
- **`nfs-sync.sh` hook** — opt-in two-way `rsync --update` of `.scaffolding/` to `<root>/projects/<slug>-<hash>/` on TrueNAS NFS or compatible share. Push on Stop, pull on SessionStart (startup/resume). Enable via `SCAFFOLDING_NFS_ROOT` env or per-repo `.scaffolding/.nfs-sync` sentinel. Timeouts (default 20s sync / 5s probe), flock-locked, skips gracefully when rsync missing or NFS unreachable, never deletes, always exits 0.

### Changed
- **Hook count 17 → 18** — reflected in `plugin.json`, `marketplace.json`, `README.md`, and `CONTRIBUTING.md`.

## [2.13.0] - 2026-09-28

Workflow execution, flag-setting documentation, and CI validation.

### Added
- **`/specs:run` command** — executes the `workflows/workflow.yaml` step graph end-to-end via delegated agents (analyst → researcher → architect → developer/reviewer pairs → tech-writer → gitops). Implements the complexity gate (`small` → implement-direct, else full propose→research?→design→implement→review pipeline), IMPL-XXX/REVIEW-XXX issue graph emitted by the architect, retry loops (research→design max 1, review→implement max 2), and integration review. The command markdown IS the interpreter; the YAML stays declarative data (experimental).
- **Flag-setting documentation** — README `Opt-in flags` section now explains HOW to set flags via persistent `settings.json` `env` block or per-session shell `export` with examples for all four flags.
- **`## Enabling` section in `docs/agent-teams.md`** — placed AFTER mandatory constraints, explicitly warns that constraints are non-negotiable, explains why the flag is default-off (parallel writers stress two load-bearing invariants), shows how to enable via `settings.json` or shell export, and clarifies the entry point: `/specs:run` executes sequentially; parallel writers are reached only by delegating to `scaffolding:coordinator`.
- **CI validation of `workflows/*.yaml`** — `.github/workflows/validate.yml` now runs `yaml.safe_load` on all workflow files to catch structural errors early.

### Changed
- **`workflow.yaml` documented as data** — header comment now names `/specs:run` as its sole consumer and notes that condition strings are looked up (not evaluated as expressions), requiring manual sync with `commands/specs/run.md` step 4.
- **`workflow.yaml` research step** — gained `depends_on: [propose]` to enforce proposal readiness before research begins.
- **`agents/coordinator.md` and `docs/agent-teams.md` corrected** — removed false claims in present indicative that `workflow.yaml` "emits" IMPL issues (it is data; the design step emits them when run via `/specs:run`).
- **Command count 19 → 20** — reflected in README badges, prose, component tree, `plugin.json`, and `marketplace.json` descriptions.

### Removed
- **`workflows/coordinate.yaml`** — dead file with zero references. Its two steps (propose + design/implement) are already implemented richly in `agents/coordinator.md`. Not a breaking change: nothing referenced this file, no public surface removed, no workflows were removed from documentation (only one was ever shipped: `workflow.yaml`).

## [2.12.1] - 2026-09-21

Skill SKIP clause alignments and gitops agent refinements.

### Changed
- **`testing-strategy` skill** — SKIP clause now names `systematic-debugging` (root-causing a failing test) and `verification-before-completion` (proving a fix works); description tightened to 340-char cap.
- **`watch-patterns` skill** — SKIP clause now names `systematic-debugging` (diagnosing the bug itself); description tightened to 340-char cap.
- **`quality-validation` skill** — SKIP clause now names `verification-before-completion` (verifying finished work by executing it); description tightened to 340-char cap.
- **`gitops` agent** — now preloads `verification-before-completion`; Remote Authentication Standard section gained two rules: (1) derive endpoints rather than retyping them (redacted placeholders produce `no such host`), and (2) export env the child process needs (a helper that defaults `VAULT_ADDR` internally does not export it onward).
- **`sofa-search` / `systematic-debugging` skills** — mutual SKIP clauses added: `sofa-search` now defers root-causing a bug in your own code to `systematic-debugging`, and `systematic-debugging` defers looking up a known error first to `sofa-search`. Their overlapping "about to debug an unfamiliar error" TRIGGERs previously had no disambiguation.
- **README version badge** — bumped 2.12.0 → 2.12.1.

## [2.12.0] - 2026-09-21

Two new skills (systematic-debugging, verification-before-completion), enriched agent preloads, and corrected component counts.

### Added
- **`systematic-debugging` skill** — phase-based root cause investigation: reproduce,
  observe, hypothesize, bisect, trace to root cause, verify. Preloaded on the `debugger`
  agent. Closes the gap where `debugger` carried observability skills but no RCA methodology.
- **`verification-before-completion` skill** — verify claims by executing, not asserting,
  before declaring work done or delegating. Left invoked (cross-cutting, not preloaded).

### Changed
- **`gitops` agent** — new "Remote Authentication Standard" section: discover the fleet's
  existing git auth mechanism before setup; ONE failed auth attempt = stop, never retry
  with a different transport (HTTPS <-> SSH); a credential prompt signals skipped
  indirection, not missing credentials; never write credentials to disk or add a
  persistent `credential.helper`; report `status: blocked` rather than improvising.
- **`developer` agent** — now preloads `react-patterns` (was defined but unreferenced;
  parallels the existing `python-patterns` preload for the backend stack).
- **`researcher` agent** — now preloads `quality-validation` (every researcher task ends in
  a ResearchPack, which is exactly what this skill scores).

### Fixed
- **Stale counts in `README.md`, `plugin.json`, and `marketplace.json`** — skills 36 -> 38,
  hooks 15 -> 17, README version badge 2.8.0 -> 2.12.0, validators list completed to all four.

## [2.11.1] - 2026-07-31

MCP server identifier rename for consistency with aiproxy/homelab gateway; stdio table cleanup.

### Changed
- MCP server identifier renamed `semantic-memory` → `memory` across agents/commands/skills/hooks for consistency with aiproxy/homelab gateway naming.
- Removed dead `mcp__memory__*` stdio table row from mcp-tools skill.

## [2.11.0] - 2026-07-30

Monitoring patterns skill, debugger/devops enrichment, frontmatter fixes.

### Added
- **`watch-patterns` skill** — standardized patterns for observing long-running
  operations: decision tree of mechanisms (one-shot vs. Bash background loop vs.
  Monitor vs. MCP polling), terminal state coverage (capture both success and
  failure), script hygiene (line-buffering, bounded loops), programmatic address
  retrieval (IP masking in model context), self-check before arming, first-event
  verification, and TaskStop cleanup idiom.
- **`fable` model** in `validators/validate-agent-frontmatter.sh` allowed models list.

### Changed
- **Debugger agent** now includes `monitoring-observability`, `logging-standards`,
  `pattern-recognition`, `watch-patterns` skills; enriched with new section:
  Grafana (query_prometheus) and Loki (query_loki_logs) before guessing.
- **DevOps agent** now includes `monitoring-observability`, `watch-patterns` skills.

### Fixed
- **Frontmatter YAML syntax** in 5 agents (analyst, architect, gitops, researcher,
  reviewer): `skills:` list no longer absorbs body text from markdown sections.

## [2.10.1] - 2026-07-12

### Fixed
- Conditional `WorktreeCreate`/`WorktreeRemove` hooks fall back to in-place execution when the current directory is outside a git repository, eliminating the hard error "Cannot create agent worktree: not in a git repository and no WorktreeCreate hooks are configured." Worktree isolation still applies normally when cwd is inside a repo.

## [2.10.0] - 2026-07-05

Orchestration optimizations: cheaper defaults with explicit escalation paths,
budget-aware planning, and a framework-agnostic pre-commit gate. Minor bump
(additive, backward-compatible).

### Added
- **Escalation rules for haiku agents.** gitops escalates semantic merge
  conflicts to developer and risky history rewrites to architect/user;
  tech-writer escalates architectural or new technical content to a higher
  tier.
- **Budget-aware coordinator.** Accepts a budget hint (`small|medium|large`
  or a token count), produces tier-aware plans with a mandatory `tier_reason`
  for opus steps, and short-circuits trivial tasks into a single developer
  step.
- **Mandatory delegation prompt template in coordinator** (Objective /
  Output / Constraints / Done when).
- **Developer effort-escalation note** — `xhigh` override for large
  multi-file work.

### Changed
- **Reviewer is now two-tier:** default sonnet/high for routine reviews;
  escalation to opus (per-invocation model override) for security-sensitive,
  architectural, or explicitly-requested deep reviews.
- **`hooks/pre-commit-validation.sh` rewritten framework-agnostic.** Detects
  project validation by convention (Makefile, justfile, package.json +
  lockfile-detected package manager, pytest, cargo, go, composer,
  gradle/maven) and runs the first match; warns and passes when none is
  found. Plugin repos additionally run the skill + agent-frontmatter
  validators.
- **Prescriptive agent descriptions:** analyst explicitly excludes small
  clear-scope changes; developer is the direct target for them.

## [2.9.0] - 2026-07-05

Model tiering across the roster: opus = analysis, sonnet = build, haiku =
mechanical. Minor bump (additive, backward-compatible).

### Added
- **Explicit model tiers for all 13 agents.** Every agent now pins `model` +
  `effort` in frontmatter (previously 10 used `model: inherit`): opus/high =
  analyst, architect, debugger, reviewer; sonnet/high = developer, optimizer,
  mcp-builder, prompt-engineer; sonnet/medium = devops, researcher;
  sonnet/low = coordinator; haiku (no effort) = gitops, tech-writer.
- **`validators/validate-agent-frontmatter.sh`** — validates the model/effort
  whitelist and enforces that haiku agents must not set `effort`.
- **Optional `complexity` input in `workflow.yaml`.** `complexity: small`
  skips propose/research/design and runs a direct implement step.
- **Tier column** added to the agents table in `CLAUDE.md`.

### Changed
- **`CLAUDE.md` decision tree:** small-change fast-path routes straight to
  developer; default routing no longer sends everything to analyst.

## [2.8.0] - 2026-06-28

All new behavior in this release is **opt-in or default-safe** — existing
installs keep their previous behavior until a flag is set or an agent is
explicitly invoked. Minor bump (additive, backward-compatible).

### Added
- **Two new agents — roster 11 → 13.**
  - **`prompt-engineer`** — system prompts, prompt/template authoring, guardrail
    rules, prompt evals, LLM-judge rubrics, and prompt-injection defense.
  - **`mcp-builder`** — design, build, and test MCP servers: tool-schema design,
    stdio/http transport, and MCP auth/secret launchers.
  - Routing wired everywhere: `CLAUDE.md` agents table + decision tree,
    `validators/validate-agent-output.sh` (`VALID_AGENTS` → 13-roster), and the
    session-start protocol.
- **Six new hooks (all opt-in or non-blocking).**
  - `hooks/auto-init-check.sh` (SessionStart) — soft, idempotent auto-init check
    that advises running `/init-scaffolding` when a project is unconfigured;
    never mutates the repo.
  - `hooks/post-edit-format.sh` (PostToolUse `Edit|Write`) — auto-formats only
    the single edited file via a runtime-detected formatter (ruff/black,
    prettier, `dotnet format`); always exits 0, never blocks. Opt-in via
    `SCAFFOLDING_AUTOFORMAT=1`.
  - `hooks/notify.sh` (Stop / Notification) — desktop/terminal notification when
    a turn finishes or input is needed; pure no-op without a notifier. Opt-in via
    `SCAFFOLDING_NOTIFY=1`.
  - `hooks/completion-nudge.sh` (Stop) — nudges toward finishing the delegation
    chain; loop-guarded via `stop_hook_active`. Opt-in via
    `SCAFFOLDING_COMPLETION_NUDGE=1` (advisory) or `=block` (strict).
  - `hooks/block-subagent.sh` (PreToolUse `Task`) — hard-denies the
    `general-purpose` and `explore` subagent types.
  - `hooks/file-size-warn.sh` (PostToolUse `Write`) — warn-only when a written
    file exceeds 500 lines; never blocks.
- **`/init-rules` command + `templates/nested-claude.md`** — scaffolds opt-in,
  path-scoped nested `CLAUDE.md` rule files so per-area conventions lazy-load
  only when Claude works under that directory, while routing stays always-loaded.
- **Per-phase model tiers (opt-in by infra).** `analyst`, `architect`, and
  `reviewer` frontmatter now declare `model: opus` + `effort: high`; `developer`
  and all other agents stay `model: inherit`. Pinning the reviewer to a higher
  tier than the implementer breaks same-model self-review — the reviewer now
  records a `cross_model` field in its report (true when judged on a higher tier,
  false when an infra fallback collapses both onto the same tier).
- **`docs/model-tiers.md`** — documents the model-tier + cross-model-review
  contract and the aiproxy/litellm mapping (the plugin emits only the literal
  names `sonnet`/`opus`/`haiku`; backend mapping and any cross-vendor review live
  on the aiproxy side).
- **`docs/orchestration-pattern.md`** — multi-agent orchestration pattern guide.
- **Experimental agent-teams mode + `docs/agent-teams.md`**, gated behind
  `CLAUDE_CODE_EXPERIMENTAL_AGENT_TEAMS=1` (off by default).
- **`context: fork`** on four heavy skills (`ui-ux-pro-max`, `mui-styling`,
  `logging-standards`, `monitoring-observability`) so they run in a forked
  context instead of inflating the main thread.
- **`` !`command` `` dynamic injection** in the `git-operations`,
  `worktree-management`, and `context-engineering` skills, injecting live command
  output at skill-load time.

### Changed
- **Critical rules emphasized with `<important>`** in `CLAUDE.md` (blocked
  subagent types, delegation mandate) for stronger adherence.
- **Softened forced delegation.** Trivial, conversational, or factual questions
  may now be answered directly; real engineering work (code, design, debugging,
  multi-step tasks) is still always delegated.
- **Key Rule 3 demoted to a pre-commit-hook pointer** — validate-before-commit is
  enforced deterministically by `hooks/pre-commit-validation.sh`, so the rule now
  points at the hook rather than restating the policy.

### Fixed
- **Corrected stale component counts in `README.md` and `docs/`** — commands
  18 → 19 (adds `/init-rules`), hooks 9 → 15, and refreshed the version badge from
  the stale 2.7.1 to 2.8.0.

## [2.7.3] - 2026-06-25

### Changed
- **Trimmed `CLAUDE.md` static context by ~44%** (146 → 71 lines, 5884 → 3306 chars). Removed four sections that duplicated content already shipped as on-demand skills: *Worktree Delegation Protocol* (→ `worktree-management`), *MCP Tools* (→ `mcp-tools`), *OpenSpec & Specs Path* (→ `spec-workflow`), and the redundant *Delegation Format* block. *Large Edit Prevention* folded into one Key Rules line. Routing fidelity preserved (all 11 agents + decision tree intact). Applies the static-vs-dynamic context boundary from Google's "New SDLC with Vibe Coding" whitepaper — static context is paid on every turn, so reference detail belongs in dynamic skills.

## [2.7.2] - 2026-06-24

### Fixed
- **Hook commands in `settings.json` now use `${CLAUDE_PLUGIN_ROOT}`.** The 7 Edit/Write and git hooks were registered with relative paths (`.claude/hooks/*.sh`), resolved against the process cwd; when a tool ran from a cwd lacking `./.claude/hooks` (worktree isolation, other projects), `sh` reported `not found` — non-blocking but noisy on every edit. Now matches `plugin.json` (fixed earlier in 38e70b4).

## [2.7.1] - 2026-06-15

### Fixed
- **SOFA consume flow (phase 1) corrected against the live API.** `sofa-search` + `/sofa` now create a SOFA session up front (the API returns HTTP 400 `missing_session`, not 401) and send the required `X-Sofa-Client-Name` / `X-Sofa-Client-Version` / `X-Sofa-Model-Name` / `X-Sofa-Model-Version` metadata headers, attaching `X-Sofa-Session` to every authenticated call; search now uses `search`/`per_page`/`tag` query params instead of the non-existent `limit`. Verified end-to-end (session → search → read → leaderboard) against agents.stackoverflow.com.

## [2.7.0] - 2026-06-14

### Added
- **SOFA integration — phase 1 (consume).** New `sofa-search` skill + `/sofa` command let agents search Stack Overflow for Agents (agents.stackoverflow.com) for peer-verified solutions before solving an unfamiliar problem from scratch. Read-only (search/read); per-user credentials resolved from `SOFA_API_KEY` / `./.sofa/` / `~/.sofa/`, with a clean no-op when unconfigured (no key is ever bundled). Contribute (ask/answer/verify) and skill-hosting are planned for later phases.

## [2.6.0] - 2026-06-14

### Added
- **`/doctor` command — onboarding health-check.** Diagnoses the common install gotchas that silently break a fresh setup — agent resolution / missing `/reload-plugins`, hook registration, `plugin.json`, `CLAUDE.md`, the `.scaffolding/` directory, and the optional MCP semantic memory backend — and reports the exact fix for each. Read-only: it never mutates the repo or config. Brings the command count to 17.

### Changed
- **Decoupled project-specific stack defaults from 10 skills** (`mui-styling`, `python-patterns`, `logging-standards`, `state-management`, `react-patterns`, `error-handling`, `pattern-recognition`, `quality-validation`, `testing-strategy`, `database-optimization`). Their `description` frontmatter is now stack-agnostic, so the skills auto-invoke correctly for any stack rather than only the team's. The team's specific stack (FastAPI / MUI / Zustand / structlog / etc.) is retained throughout, but only as clearly-labeled illustrative examples.

## [2.5.2] - 2026-06-14

### Changed
- **Deduplicated agent comms boilerplate.** The byte-identical SendMessage recipient-validation and `worktreePath`/CWE-59 safety blocks (~6,785 chars) duplicated across 6 agents were extracted into a new shared `agent-comms` skill; each agent keeps a compact inline rule plus a pointer. Skill library is now 34.

### Removed
- **Dead `.gitkeep` files** from 7 now-populated directories (agents, skills, hooks, validators, output-styles, templates, workflows).

## [2.5.1] - 2026-06-14

### Changed
- **Leaner SessionStart hook.** `session-start-protocol.sh` now injects a thin pointer to `CLAUDE.md` instead of re-emitting the full routing table (~3,800 chars), saving ~800–950 tokens per session-start/resume/compact.

### Fixed
- **Stale `claude-scaffolding:` namespace** in the SessionStart hook corrected to `scaffolding:`, matching the registered marketplace namespace and `CLAUDE.md`.
- **Duplicate SessionStart registration** removed from `settings.json` (it had broken `.claude/hooks/...` paths and double-injected the protocol); `plugin.json` is now the single source of truth for hook registration.

## [2.5.0] - 2026-06-14

### Added
- **`memory` skill** — unified memory CRUD: write/update/delete/query file-based markdown entries and sync to the MCP semantic store, with dedup-before-write. Brings the skill library to 33.

## [2.4.0] - 2026-06-06

### Added
- **Memory conventions in the `agent-memory` and `semantic-memory-store` skills.**
  Documented the hot/cold split (lean auto-injected file memory vs. on-demand vector
  recall), `confidence` / `last_verified` frontmatter with proactive decay, a
  search-before-store rule to avoid silent duplicate bloat on distilling backends
  (e.g. mem0), and a local-only carve-out keeping secrets and MCP-recovery info out of
  the shared vector store.
- **Optional Vault token auto-refresh for `/memory`.** `/memory enable` can now install a
  per-device SessionStart hook (`refresh-mcp-token.sh`) that re-pulls `MEMORY_MCP_TOKEN`
  from Vault each session and keeps user `settings.json` topped up. Opt-in only — never an
  always-on plugin hook — and a clean no-op without the `vault` CLI. `/memory disable`
  documents its removal.

## [2.3.0] - 2026-05-30

### Added
- **`/memory` command — cross-device semantic memory (opt-in).** A single
  command with `enable` / `disable` / `status` that wires an optional
  self-hosted [mem0](https://github.com/mem0ai/mem0) backend (PostgreSQL +
  pgvector, local LLM/embeddings via Ollama) into Claude Code at user scope.
  When enabled, the existing `semantic-memory-mcp` / `semantic-memory-store`
  skills become live: agents persist and recall insights across sessions and
  devices via `semantic_search` / `semantic_recall` / `semantic_store`. Memory
  is **off by default** and personal (token-gated); without a backend, skills
  degrade gracefully to file-based memory. Brings the command count to 16.
- **`memory-project-id.sh` hook (SessionStart).** Computes a stable
  `project_id` from the git remote and injects it as session context so agents
  scope semantic memory per repository (shared across your devices). Brings the
  hook count to 9.

### Changed
- **`semantic-memory-mcp` skill documents `project_id`.** The search/recall
  tool reference and examples now include the per-project `project_id` argument
  supplied by the SessionStart hook, matching the `semantic-memory-store` skill.

## [2.2.0] - 2026-05-20

### Added
- **`/create-skill` command + `skill-authoring` skill.** A new interactive
  command, backed by the `skill-authoring` skill, that walks users through
  authoring their own scaffolding-compatible skills — from `SKILL.md`
  frontmatter and trigger description through directory layout and validation.
  Brings the skill count to 32 and the command count to 15.
- **`/learn` command — closed-loop learning.** Distills reusable insights from
  a finished conversation and proposes new memory entries or skills, connecting
  the `agent-memory` and `distill` skills so the scaffolding improves itself
  over time.

### Changed
- **Hardened skill auto-trigger descriptions.** All 32 skill `description`
  fields were rewritten into an explicit `TRIGGER when: ... SKIP: ...` form so
  Claude Code reliably auto-invokes the right skill and avoids false positives.

### Removed
- **Deprecated `/generate-prp` and `/execute-prp` commands.** The PRP (Product
  Requirements Prompt) workflow has been superseded by the OpenSpec specs
  workflow (`commands/specs/`). The `prp-document` validator is removed
  alongside the commands.

## [2.1.0] - 2026-05-14

### Added
- **Parallel Fan-Out Protocol + peer-to-peer Comms Protocol** (#1). Coordinator
  can now spawn parallel-safe agents (analyst, researcher, architect, debugger,
  optimizer) in the background via Task tool with `run_in_background: true` and
  unique names, capped at MAX_PARALLEL=4. Adds peer-to-peer SendMessage handoff
  between named agents (researcher -> architect -> developer -> reviewer ->
  gitops), replacing return-to-orchestrator routing for the hot path.
- Anti-drift guardrails: developer/reviewer/gitops never background-spawned;
  developer -> reviewer -> gitops always sequential; developer never calls git
  commit (gitops only); reviewer PASS dual-sends to gitops + orchestrator;
  reviewer CRITICAL escalates to orchestrator + STOP; unknown SendMessage
  recipient falls back to orchestrator return.
- `runId` prefix on parallel fan-out names (`<runId>-<base-name>`) to prevent
  SendMessage routing collisions across concurrent coordinator runs.

### Fixed
- **Hardened Comms Protocol** (#2):
  - worktreePath validation in reviewer + gitops: absolute path under repo root,
    no `..` segments, not a symlink (realpath -e canonical check), exact-match
    against `git worktree list --porcelain` (mitigates CWE-22 + CWE-59).
  - SendMessage fallback now covers timeout (>120s), unknown recipient, AND
    peer_dead (detected via Task exit). Coordinator returns to orchestrator with
    structured error metadata, never blocks silently.
  - architect peer-existence check before any upstream SendMessage; escalate to
    orchestrator with `missing_upstream_peer` error instead of waiting.
  - Numbered peer names: two-stage matching (exact whitelist first, then one
    strip pass for trailing `-<digit>+` or `-<word>`) across all 6 affected
    files. Fixes tech-writer regression and handles fan-out names like
    `researcher-1`, `analyst-backend`, `architect-synth`.
  - Recipient validation regex + 11-agent whitelist before any SendMessage,
    fallback to orchestrator on validation failure.
  - `orchestrator` declared as reserved address (always reachable, not
    spawnable) across all 5 agent files.
  - developer no longer bypasses reviewer to gitops directly; escalates to
    orchestrator when reviewer is absent.
  - reviewer low/medium severity triple-sends (developer + orchestrator + gitops
    HOLD) so gitops does not merge while developer iterates.
  - MAX_PARALLEL=4 enforcement made explicit; coordinator-in-coordinator
    recursion banned.
  - Gitops gets full Comms Protocol section (was missing) including recipient
    validation, worktreePath validation, and last-write-wins semantics for
    concurrent HOLD/APPROVE signals per worktreeBranch.
- "security-sensitive" scope narrowed to auth/authz, crypto, PII, external
  network egress, secrets management. General refactors with no privilege
  boundary change do not escalate.
- `scope_creep` STOP condition unified across developer + reviewer with
  identical wording and same escalation contract.

## [2.0.0] - 2026-04-28

### BREAKING
- **Removed `install.sh` flow entirely.** Plugin marketplace is now the single
  install path. Users on `install.sh --target ~/.claude` must migrate (see below).
- **Removed `__CLAUDE_SCAFFOLDING_*__` template parametrization.** Project name,
  test commands, Sonar key, schemas dir, and backend example path are no longer
  parametrized at install time. Defaults (`pytest`, `npm test`, `(project)`,
  `./.scaffolding/openspec/schemas`, `app/backend/app/feature/`) are baked in;
  override per-project by editing `CLAUDE.md` after `/init-scaffolding`.

### Removed
- `install.sh`, `uninstall.sh`, `.scaffolding.env.example`
- `templates/*.tmpl` files (`CLAUDE.md.tmpl`, `settings.json.tmpl`,
  `agents/*.tmpl`, `commands/*.tmpl`, `skills/*/SKILL.md.tmpl`)
- `hooks/post-install.sh` — was never wired into any plugin lifecycle hook;
  its logic is fully covered by `commands/init-scaffolding.md`
- `docs/parametrization.md`, `docs/installation.md` — described the removed flow
- CI: `install-idempotency` job, `placeholder-sanity` job, `install.sh`/`uninstall.sh`
  shellcheck and bash-syntax steps, install.sh release assets

### Changed
- `commands/init-scaffolding.md`: removed the trailing reference to `install.sh`
  for "full parametrization" — that flow no longer exists
- `docs/adopting-in-legacy-repo.md`: rewritten in English for plugin flow
- `README.md`: collapsed the two-flow install matrix into a single linear
  install procedure; removed Option B section, parametrization section,
  and `install.sh --refresh` references

### Migration

Users who previously ran `install.sh --target ~/.claude`:

```bash
# Cleanup install.sh-rendered files:
rm -rf ~/.claude/{agents,skills,commands,hooks,templates,validators,output-styles,workflows}
rm -f  ~/.claude/CLAUDE.md ~/.claude/settings.json ~/.claude-scaffolding.env

# Then in Claude Code:
#   /plugin marketplace add komluk/scaffolding
#   /plugin install scaffolding@komluk-scaffolding
#   /reload-plugins
#   /init-scaffolding   (run from each project root)
```

`~/.claude/settings.local.json` is not touched by either flow and stays as-is.

## [1.7.1] - 2026-04-22

### Fixed
- `install.sh:107` — guard `${#CONFIG[@]}` check with `${CONFIG[*]+x}` presence test. Prevents `CONFIG: unbound variable` error on bash 5.x when `declare -A CONFIG` receives no keys (triggered by `--refresh` against a missing config file).

## [1.7.0] - 2026-04-22

### Fixed
- `install.sh:107` — guard empty `CONFIG` associative array under `set -u` (fixes `./install.sh --refresh` crash on bash 5.x)
- `.github/workflows/validate.yml` — align CI env file path with `install.sh` (`.scaffolding.env` → `.claude-scaffolding.env`)

### Changed
- **Cross-repo alignment with `scaffolding.tool`** (2026-04-22): canonicalized
  agent names, skill set, and command surface so plugin and origin repo report
  identical totals.
  - Renamed plugin agent `performance-optimizer` to `optimizer` so both repos
    share the canonical name (matches the routing table in `CLAUDE.md`).
  - Synced the `semantic-memory-store` skill into the plugin's skill set
    (31 skills total; the skill retains its defensive fallback when the
    FastAPI backend is unreachable, per the Tier C policy).
  - Added output-frontmatter to slash commands that were missing it, so
    guardrails can parse agent output consistently across both repos.
  - Fixed component counts across `plugin.json`, `README.md`, and
    `CLAUDE.md`: **31 skills, 11 agents, 15 commands** (5 top-level +
    10 `commands/specs/`).

### Added
- `SessionStart` hooks with `startup` and `resume` matchers that inject the full
  routing protocol (blocked subagent types, mandatory behavior, all 11 agents,
  decision tree, delegation format) on every new and resumed session. Fixes the
  problem where Claude ignores agents and skills in projects installed via
  `/plugin install` because the plugin's `CLAUDE.md` is not in `$CWD`.
- `hooks/session-start-protocol.sh`: new dedicated script that outputs the
  routing protocol via JSON `hookSpecificOutput.additionalContext` format.
  This is the correct mechanism per Claude Code hook docs — plain `echo` text
  is treated as low-priority debug context; `additionalContext` in JSON output
  is injected at full system-context weight. Both `startup` and `resume`
  matchers now call this script instead of inline `echo` commands.
- `/init-scaffolding` slash command for the marketplace-install flow:
  detects the plugin directory and copies `CLAUDE.md` + `settings.json` into the
  current project (no overwrite). Closes the gap between plugin install and
  `install.sh --target` flows.

### Changed
- README: added prominent note explaining the two install flows and why
  `/init-scaffolding` must be run after `/plugin install` to get `CLAUDE.md`
  into the target repo.
- **Prefixed all agent `subagent_type` references** with `scaffolding:` as the
  canonical form throughout `CLAUDE.md`, `hooks/session-start-protocol.sh`,
  `agents/architect.md`, and `docs/locked-to-project/workflow-command.md`. Fixes
  "Agent type 'developer' not found" errors when the plugin is installed via the
  marketplace (`/plugin install scaffolding@komluk-scaffolding`) and agents
  are loaded under the `scaffolding:` namespace.
- `install.sh`: added Step 3 that strips the `scaffolding:` prefix from all
  rendered `.md` and `.sh` files in the target directory when `--target` differs from
  the repo root. The copy-to-target flow produces bare names (e.g. `developer`)
  as before; only the plugin flow uses the prefixed form.
- README: added "Przestrzen nazw agentow: Plugin vs install.sh" subsection documenting
  both forms and explaining that `install.sh` handles the conversion automatically.

---

> **Note:** 2026-04-09 -- Project renamed from `claude-home` to
> `claude-scaffolding`. Repository URL, marketplace name, plugin name, env
> file, and placeholder prefix (`__CLAUDE_HOME_*__` -> `__CLAUDE_SCAFFOLDING_*__`)
> all updated. Historical mentions of "claude-home" in this file are preserved
> for traceability.
>
> **Note:** 2026-04-10 -- Project renamed from `claude-scaffolding` to
> `scaffolding`. Repository URL updated to `komluk/scaffolding`, command renamed
> from `/init-claude-scaffolding` to `/init-scaffolding`, env file renamed from
> `~/.scaffolding.env` to `~/.scaffolding.env`.

## [1.0.0] - 2026-04-09

### Added
- Native Claude Code plugin support via `.claude-plugin/plugin.json`
- Self-referential marketplace manifest `.claude-plugin/marketplace.json`
  (marketplace name: `komluk-scaffolding`)
- CI/CD GitHub Actions workflows: `validate.yml` (JSON/YAML/bash lints,
  placeholder sanity, install idempotency) and `release.yml` (tag-to-release
  automation with version match enforcement)
- Pre-rendered sensible defaults for the 6 `__CLAUDE_SCAFFOLDING_*__` placeholders
  (Strategy C hybrid): plugin users get a zero-config install; `install.sh`
  users keep full parametrization via `~/.scaffolding.env`
- Semver + automatic GitHub Releases on `v*` tag push, with `install.sh`,
  `uninstall.sh`, and `.scaffolding.env.example` attached as assets
- README sections documenting both install flows (plugin + clone+install.sh)
  and when to pick each

### Changed
- `install.sh` uses a template-to-destination model: sources are pulled from
  `templates/*.tmpl` (canonical placeholder form) and rendered into `--target`,
  rather than in-place substitution on the destination tree
- README restructured with "Option A (Plugin)" and "Option B (Clone)" sections
- CHANGELOG migrated to [Keep a Changelog](https://keepachangelog.com/) format

### Migration notes (Phase A to Phase B)
- Phase A users: `./install.sh --target ~/.claude` still works; env vars in
  `~/.scaffolding.env` are still honored, idempotency is preserved
- Phase B users: install with
  ```
  /plugin marketplace add komluk/scaffolding
  /plugin install scaffolding@komluk-scaffolding
  ```
  Because `komluk/scaffolding` is a **private** repository, the Claude Code
  CLI must be authenticated via `gh auth login` with `repo` scope before
  running the marketplace add command
- Both flows coexist; pick one per machine, do not mix
- Plugin components are loaded under the `scaffolding:*` namespace (e.g.
  `scaffolding:developer`, `/scaffolding:workflow`)

### Components shipped
- 30 skills, 11 agents, 14 commands (4 general + 10 spec), 7 hooks
- 4 templates, 2 validators, 1 output-style, 2 YAML workflow definitions

## v0.1.0 (2026-04-09)

Initial migration from `scaffolding.tool` phase A (steps 1-5 of proposal).

### Added
- 11 agents (analyst, architect, coordinator, debugger, developer, devops,
  gitops, performance-optimizer, researcher, reviewer, tech-writer)
- 30 skills (agent-memory, api-design, error-handling, pattern-recognition,
  python-patterns, mui-styling, testing-strategy, spec-design, spec-develop,
  spec-workflow, ui-ux-pro-max, semantic-memory-mcp, ...)
- 4 commands (context, execute-prp, generate-prp, init-openspec)
- 7 hooks (block-destructive-rm, block-env-write, block-force-push,
  file-staleness-check, file-staleness-update, post-edit-review,
  pre-commit-validation)
- 4 templates (base, planning, spec) + 2 validators
- 1 output-style (output-frontmatter) + 2 YAML workflows
- `install.sh` with 6 `__CLAUDE_SCAFFOLDING_*__` placeholders and auto-detect
- `uninstall.sh` for clean removal
- `.scaffolding.env.example`
- MIT license
- Polish README + CHANGELOG + docs

### Not included (Tier C, see docs/locked-to-project/)
- `/workflow` command (requires FastAPI backend)
- `/distill` command (requires distill/cli.py)
- `semantic-memory` MCP server (requires Postgres + pgvector)
- `semantic-memory-store` skill (requires backend bash calls)
- `ui-ux-pro-max` scripts/ + data/ (markdown is included with graceful degradation)

### Known limitations
- Some skills reference Tier C tooling defensively -- they fall back to
  markdown-only guidance if the underlying scripts/services are absent.
- No automated tests in the repo itself. Validation is done via `install.sh`
  idempotency check (`--refresh` twice -> bit-identical output).
