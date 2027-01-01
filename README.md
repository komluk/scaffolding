# claude-scaffolding

[![Version](https://img.shields.io/badge/version-2.45.0-blue?style=flat-square)](https://github.com/komluk/scaffolding/releases) [![License: MIT](https://img.shields.io/badge/license-MIT-green?style=flat-square)](LICENSE) [![Works with Claude Code](https://img.shields.io/badge/Claude%20Code-plugin-8A2BE2?style=flat-square)](https://github.com/komluk/scaffolding) [![Agents](https://img.shields.io/badge/agents-13-orange?style=flat-square)](agents/) [![Skills](https://img.shields.io/badge/skills-39-orange?style=flat-square)](skills/) [![Commands](https://img.shields.io/badge/commands-22-orange?style=flat-square)](commands/) [![Listed on ClaudePluginHub](https://www.claudepluginhub.com/badge/komluk-scaffolding)](https://www.claudepluginhub.com/plugins/komluk-scaffolding?ref=badge)

Spec-driven multi-agent orchestration for Claude Code — pure markdown, zero backend,
runs on the stock runtime. 13 agents, 39 skills, 22 commands, 23 hooks, per-phase model
tiers, opt-in lifecycle hooks, optional cross-device semantic memory.

## Overview

`claude-scaffolding` is a portable, markdown-only Claude Code configuration. It
provides multi-agent orchestration, a library of reusable skills, guardrail
hooks, and spec-driven workflows — everything ships as plain markdown and runs
entirely on the Claude Code runtime, with no backend, database, or
long-running process required.

## Why use this

**Pure markdown, zero backend, runs on stock Claude Code.**
Everything is markdown files — agents, skills, commands, hooks. No database, no backend service, no long-running process. All orchestration logic runs in Claude Code's built-in environment. Optional (not required) semantic-memory backend for cross-device recall; gracefully degrades without it.

**Multi-agent orchestration purpose-built for software engineering.**
- **13 specialized agents** — analyst, architect, developer, reviewer, debugger, prompt-engineer, mcp-builder, and more, each with a focused role.
- **Spec-driven workflows** — OpenSpec-style specs keep work grounded and reproducible.
- **Parallel multi-agent coordination** — fan out work across agents and route results via peer-to-peer comms.
- **Opinionated guardrails** — 23 safety and lifecycle hooks block destructive commands, hard-deny disallowed subagents, and enforce per-phase conventions.
- **Extensible** — `/create-skill` scaffolds your own orchestration-compatible skills; `/learn` distills insights into reusable skills and memory entries.

## Highlights

Two behaviours are **on by default**:

- The commit gate runs your project's validation on `git commit` and **blocks a
  failing commit**. Opt out: `git config scaffolding.precommitValidation false`.
- New worktrees get a **copy of git-ignored `node_modules`**. Opt out:
  `git config scaffolding.copyNodeModules false`.

See the [CHANGELOG](CHANGELOG.md) for full release history and current version.

- **`/scaffolding:team` command** (opt-in, token heavy): parallel builders with
  an executable check and a skeptic, in rounds — see [Team runs](#team-runs-scaffoldingteam).
- **`/specs:run` command:** executes the `workflows/workflow.yaml` step graph
  end-to-end via delegated agents, implementing the complexity gate, IMPL/REVIEW
  issue graph, retry loops, and integration review (experimental).
- **Two new agents (roster 11 → 13):** **`prompt-engineer`** (system prompts,
  guardrail rules, prompt evals, LLM-judge rubrics, injection defense) and
  **`mcp-builder`** (design/build/test MCP servers, tool schemas, transport, auth
  launchers).
- **Six new hooks:** soft auto-init advice (`auto-init-check`), opt-in
  auto-format (`post-edit-format`), opt-in desktop/terminal notifications
  (`notify`), opt-in completion nudge (`completion-nudge`), a hard block on the
  `general-purpose` (any case) / `explore` subagents (`block-subagent`), and a warn-only
  >500-line file check (`file-size-warn`).
- **Per-phase model tiers:** `analyst`, `architect`, and `reviewer` declare
  `model: opus` + `effort: high`; `developer` stays `inherit`. The reviewer on a
  higher tier breaks same-model self-review and records a `cross_model` flag in
  its report. The plugin emits only literal `sonnet`/`opus`/`haiku`; backend
  mapping lives on the aiproxy/litellm side — see [docs/model-tiers.md](docs/model-tiers.md).
- **`/init-rules` command:** scaffolds opt-in, path-scoped nested `CLAUDE.md`
  rule files so per-area conventions lazy-load only where relevant, while routing
  stays always-loaded.
- **Lighter routing prompt:** critical rules emphasized with `<important>`, and
  forced delegation softened so trivial Q&A may be answered directly while real
  engineering work is still delegated.
- **Skill performance:** `context: fork` on four heavy skills (`ui-ux-pro-max`,
  `mui-styling`, `logging-standards`, `monitoring-observability`) and
  `` !`command` `` dynamic injection in the git/worktree/context-engineering skills.
- **Experimental agent-teams mode** behind `CLAUDE_CODE_EXPERIMENTAL_AGENT_TEAMS=1`
  — see [docs/agent-teams.md](docs/agent-teams.md).

### Opt-in flags

All flags are **off by default**; the plugin's behavior is unchanged unless you set them.

To enable any flag, choose one of two methods:

**Per-project (persistent, recommended):** Add an `env` block to your project's `settings.json`:
```json
{
  "env": {
    "SCAFFOLDING_AUTOFORMAT": "1",
    "SCAFFOLDING_NOTIFY": "1"
  }
}
```

**Per-session (temporary):** Export from your shell before starting Claude Code:
```bash
export SCAFFOLDING_AUTOFORMAT=1
export SCAFFOLDING_NOTIFY=1
export CLAUDE_CODE_EXPERIMENTAL_AGENT_TEAMS=1
```

Available flags:

| Flag | Default | Effect |
|------|---------|--------|
| `SCAFFOLDING_AUTOFORMAT` | off | `=1` enables `post-edit-format.sh` — auto-formats the single edited file (ruff/black, prettier, `dotnet format`); never blocks. |
| `SCAFFOLDING_NOTIFY` | off | `=1` enables `notify.sh` — desktop/terminal notification on turn-finish or input-needed. |
| `SCAFFOLDING_COMPLETION_NUDGE` | off | `=1` advisory nudge to finish the delegation chain; `=block` enforces it (loop-guarded). |
| `CLAUDE_CODE_EXPERIMENTAL_AGENT_TEAMS` | off | `=1` enables the experimental agent-teams mode (see [docs/agent-teams.md](docs/agent-teams.md)). |

<!-- TODO: Video demo slot — add asciinema/GIF recording here -->

> 📹 Demo: _(asciinema/GIF coming soon)_

## Team runs: `/scaffolding:team`

```
/scaffolding:team <task> [--check "<command>"] [--mode split|compete] [--workers N] [--rounds N]
```

The coordinator plans, builders work in parallel in separate git worktrees, the
work is integrated, the check command is run, a skeptic tries to break the
result, and the coordinator assigns the next round. It is **opt-in and token
heavy**.

| Flag | Default | Meaning |
|------|---------|---------|
| `--check` | detected | Command that proves the work (exit 0). If you give one that is unusable (empty, multi-line, cannot fail such as `true`, over 4000 characters), the run returns `error` before any agent starts; it is never replaced. If you give none and none can be determined: one builder, one round, result not verified. Give it on one line; a multi-line or too long command is refused |
| `--mode` | coordinator decides | `split` (separate files) or `compete` (same problem). The coordinator may still choose `solo` |
| `--workers` | 3 (max 5) | Builders |
| `--rounds` | 4, extended up to 8 while rounds make progress | An explicit value (max 8) is a hard limit |

The result is the branch `team/<id>`; your checkout is not switched and nothing
is merged into your branch. Whatever the status, the calling session is
instructed not to merge or push the team branch unless you asked for it.
Uncommitted changes are not part of the input.

If a builder reported `done` or `partial` but the integrator saw no changes or
left files behind, a fresh integrator checks once more, and both replies are
combined. Work that still cannot be merged, also after an earlier merge of that
builder, is reported to the coordinator as `unintegrated_work`. Its worktree is
kept and that builder may read it to finish; the mark is cleared once its work is
merged.
A red check leads to the next round, within the round limit and the stop rules
(for example two rounds without progress, or a check that cannot be executed).
Status is `done`, `done_needs_review` (check passed, a human must look),
`stopped` or `error`. A planner-chosen check that is neither quoted in backticks
in the task (with a space, path or file extension in it) nor a plain standard
command with a few safe options ends as `done_needs_review`. Uncommitted changes left in a builder worktree at cleanup also turn `done` into `done_needs_review`, listed in `dirty_builder_worktrees` (ignored files and files a later merge brought in do not count; in `compete` only integrated builders count, so a losing builder does not change the result). A compete winner that left finished work outside its commit ends the same way.

The skeptic is asked for a verdict on every changed existing test or check
configuration file (`protected_file_verdicts`). `done` needs a current
`legitimate` verdict with evidence on each; a missing one gives
`done_needs_review`, and `weakens` is a blocking objection. In `split` mode, the
coordinator can grant a builder a file it edited without owning it (concrete
file paths only, not overlapping another active builder's files); the file then
needs the same verdict (`granted_out_of_scope`). Every grant the judge made is listed in `grants` (builder, files, reason, round). The skeptic sees every builder's ownership and each grant with its reason; that reason is the judge's claim, not evidence, and the task takes precedence. Editing a granted file is not an ownership breach by itself, but the skeptic may still object if the grant contradicts the task or the change is wrong. An out-of-scope change left
unresolved, with a green check and no blocking objection, ends as
`done_needs_review` naming the file, also when the coordinator cannot be asked or
every builder of the next round fails.

If your checkout's fingerprint (HEAD, branch, `git status`, `git diff HEAD`)
differs between start and end, or cannot be compared, every exit reports it
(`user_checkout_changed`) and `done` becomes `done_needs_review`. The
fingerprint does not see content changes in untracked or ignored files, and does
not cover `.scaffolding` or `.claude/worktrees`.

The check runs with `bash`. It is refused if it contains a `..` segment (so
`cd a && ... && cd ..` too), `~`, `$HOME`, `$OLDPWD`, `--git-dir`,
`--git-common-dir`, `--show-toplevel`, a `cd`/`pushd`/`popd` that is not into a
literal relative directory, or an absolute path that is in your checkout (also
after `>`, `<`, `=` or attached to an option) or resolves into it through a
symlink. A builder that changed
files in the last round it took part in must be merged (except in `compete`,
where only the winner is). For a builder that ran and ended partial or failed,
with no conflict and no unintegrated work, the coordinator may state, with a
reason, that another builder, which merged work in a later round, finished it.
This is listed in `completed_statements` and gives `done_needs_review`, never
`done`. An objection blocks `done` when the skeptic
reproduced it and it is critical or major, or breaks a requirement quoted word
for word from the task. It stands until a skeptic reply with a valid check proof
reports it fixed, with evidence, on a changed team branch; every exit other than
`done` lists it. The skeptic may instead withdraw it as a false alarm: the result
is then `done_needs_review` rather than `done`, and it is listed in
`withdrawn_objections`. The code cannot judge how good the skeptic's evidence is.
An agent that reports `ok=false` for a git step or the check is not asked again. A skip marker in a new test file is listed but does not prevent
`done`.
Flags left at the end of the task text in an object argument are an `error`. In headless mode (`claude -p`) set
`CLAUDE_CODE_PRINT_BG_WAIT_CEILING_MS=0`.

Known limits of the team run:
- The integrator may report work as merged when it is not on the branch; a later round may not notice.
- When a merge conflicts on several files and a later round merges only some of them, the result may not name the missing ones.
- An agent occasionally declines to write the check script. The run then stops before any builder starts, with the reason in the result; start it again.

Read the diff of `team/<id>` before you merge it.

## Commit validation

A `git commit` made through Claude Code's Bash tool runs the project's own
validation first, and a failure or timeout blocks the commit. Details and limits:
[hooks/README.md](hooks/README.md). Opt out per repo:
`git config scaffolding.precommitValidation false`.

## Install

```
1. /plugin marketplace add komluk/scaffolding
2. /plugin install scaffolding@komluk-scaffolding
3. /reload-plugins                       ← REQUIRED: Claude Code does not hot-reload the agent registry
```

Optionally, run `/init-scaffolding` once per project to create `.scaffolding/`
and copy `CLAUDE.md` into the repo (see [Per-project setup](#per-project-setup-init-scaffolding)).
Then start delegating: `Task(subagent_type="scaffolding:developer", prompt="...")`.

> **Without `/reload-plugins`** the `subagent_type` registry is not refreshed
> after install — `Task(subagent_type="scaffolding:developer")` will return
> `Agent type not found`. Restarting `claude` works as an alternative.

The installed plugin lives under `~/.claude/plugins/` — primarily in the
versioned `cache/komluk-scaffolding/` subtree, with
`marketplaces/komluk-scaffolding/` as the marketplace clone.
Default values (`pytest`, `npm test`, `(project)`, etc.) are baked in. To
override per-project, edit the rendered `CLAUDE.md` after running `/init-scaffolding`.

## Per-project setup: `/init-scaffolding`

After the plugin is installed, run `/init-scaffolding` from the project root.
It creates the `.scaffolding/` directory structure (agent memory, conversations,
worktrees, OpenSpec specs, reports), adds `.scaffolding/` to `.gitignore`, and
copies `CLAUDE.md` + `settings.json` + `hooks/` into the project. Idempotent —
safe to re-run; CLAUDE.md and settings.json are always overwritten with the
latest plugin version, hook scripts are always copied.

| Scenario | Run init? |
|----------|-----------|
| Solo project | Optional — the plugin's `SessionStart` hook injects the routing protocol on every session |
| Team repo (others clone without the plugin) | Yes — `CLAUDE.md` in-repo means the protocol travels with the code |
| CI / automation reads the repo | Yes — a committed `CLAUDE.md` gives reproducible context |

## Agent memory

Agents share a file-based, 3-tier memory protocol — all plain markdown under
`.scaffolding/` of the project. Agents read the files on demand at task start (shared tier, their
own agent tier, and the conversation tier when a `conversation_id` is provided);
nothing injects them automatically. Each file is capped at
200 lines. Read-only agents (reviewer, gitops) cannot write memory — they
report findings in their output instead. This protocol is the always-on
default; an optional **cross-device semantic memory** backend adds vector recall
on top — enable it per device with `/memory enable` (see
*[Optional backend-dependent features](#optional-backend-dependent-features)*).

| Tier | File | Scope |
|------|------|-------|
| Shared | `.scaffolding/agent-memory/shared/KNOWLEDGE.md` | Whole-project facts, written/read by any agent |
| Agent | `.scaffolding/agent-memory/agents/{agent-name}/MEMORY.md` | Per-agent domain knowledge |
| Conversation | `.scaffolding/conversations/{conversation_id}/agent-memory/context.md` | Per-conversation context and handoffs |

## Requirements

- `git`
- `node` >= 22 (the hooks use it for JSON handling; without it they fail open and print a notice)
- Claude Code CLI (https://claude.ai/code)

## What's inside

```
claude-scaffolding/
├── agents/         13 agents (analyst, architect, coordinator, developer,
│                    debugger, devops, gitops, mcp-builder, optimizer,
│                    prompt-engineer, researcher, reviewer, tech-writer)
├── skills/         39 skills (api-design, error-handling, necessity-first, pattern-recognition,
│                    skill-authoring, spec-*, mui-styling, python-patterns,
│                    sofa-search, testing-strategy, ...)
├── commands/       22 slash commands: 11 top-level (context, create-skill,
│                    init-openspec, init-rules, init-scaffolding, learn, memory,
│                    doctor, sofa, team, worktree-gc) + 11 in `commands/specs/` (apply, archive,
│                    bulk-archive, continue, explore, ff, new, onboard, run, sync,
│                    verify) — namespaced OpenSpec commands
├── hooks/          23 safety + lifecycle hooks (block-destructive-rm,
│                    block-subagent, block-env-write, pre-commit-validation,
│                    post-edit-format, completion-nudge, file-size-warn, notify,
│                    session-start-protocol, auto-init-check, memory-project-id, ...)
├── templates/      Shared agent reference docs (output-frontmatter schema,
│                    agents/skills overview, responsibility matrix)
├── validators/     Validation scripts (circuit-breaker, validate-agent-frontmatter, validate-agent-output, validate-skill)
├── output-styles/  output-frontmatter definition
├── workflows/      `workflow.yaml` (step graph for `/specs:run`), `team.js` (`/scaffolding:team`), `team-prompts.js` (internal to `team`, not run directly)
├── CLAUDE.md       Main project prompt
└── settings.json   Hooks + statusline + permissions
```

## Optional backend-dependent features

A few skills have optional features that can use an external backend if one is
available — for example, `semantic-memory-mcp` can persist embeddings to a
vector store. When no such
backend is present, these skills degrade gracefully: the agent skips the
relevant section rather than crashing, and all core functionality continues to
work as pure markdown.

### Cross-device semantic memory (`/memory`)

The `semantic-memory-mcp` skill can be backed by a
self-hosted [mem0](https://github.com/mem0ai/mem0) service (PostgreSQL + pgvector,
with a local LLM and embeddings via [Ollama](https://ollama.com)). When enabled,
agents persist and recall insights across sessions **and devices** through
`semantic_search` / `semantic_recall` / `semantic_store`, on top of the always-on
file-based memory.

It is **opt-in and personal**:

```
/memory enable     # wire the backend into Claude Code (user scope) — run once per device
/memory disable    # disconnect this device (stored memories are kept)
/memory status     # show whether it's wired and reachable
```

- **Off by default.** Nothing connects until you run `/memory enable`. Installing
  the plugin without a backend simply runs without semantic memory.
- **Token-gated.** Auth uses a personal bearer token (`MEMORY_MCP_TOKEN`); the
  endpoint defaults to your own backend and is overridable via `MEMORY_MCP_URL`.
- **Per-project isolation.** The `memory-project-id` SessionStart hook derives a
  stable `project_id` from the git remote, so each repository has its own memory
  namespace, shared across your devices.
- **Graceful fallback.** If the backend is unreachable, skills fall back to the
  file-based `.scaffolding/agent-memory/` — agents never block.

Hosting the backend (LXC/VM, Docker compose, Ollama, network egress policy) is
outside the plugin; the plugin only consumes the MCP endpoint.

## Updating

```
/plugin update scaffolding@komluk-scaffolding
/reload-plugins
```

Re-run `/init-scaffolding` in projects where you want the latest `CLAUDE.md`
and hooks copied in.

## Documentation

- [docs/troubleshooting.md](docs/troubleshooting.md) —
  common gotchas and how to fix them
- [docs/adopting-in-legacy-repo.md](docs/adopting-in-legacy-repo.md) —
  how to add this to an existing project that already has its own `.claude/`
- [docs/orchestration-pattern.md](docs/orchestration-pattern.md) —
  the multi-agent orchestration pattern
- [docs/model-tiers.md](docs/model-tiers.md) —
  per-phase model tiers, cross-model review, and the aiproxy/litellm mapping contract
- [docs/agent-teams.md](docs/agent-teams.md) —
  experimental agent-teams mode (`CLAUDE_CODE_EXPERIMENTAL_AGENT_TEAMS=1`)
- [CHANGELOG.md](CHANGELOG.md) — release history

## Versioning

The project follows [SemVer 2.0.0](https://semver.org/spec/v2.0.0.html).

| Bump | When |
|------|------|
| **MAJOR** (X.0.0) | Breaking changes: removing an agent/skill/command, incompatible `plugin.json` schema changes, install path changes |
| **MINOR** (x.Y.0) | New agent/skill/command/hook, new feature in CI (backward compatible) |
| **PATCH** (x.y.Z) | Bug fix, typo, documentation tweaks |

Source of truth for the version: `.claude-plugin/plugin.json` (`version` field).
The git tag MUST match (`v${version}`) — enforced by `release.yml` in GitHub
Actions.

Version history: [CHANGELOG.md](CHANGELOG.md).

## License

MIT — see [LICENSE](LICENSE).
