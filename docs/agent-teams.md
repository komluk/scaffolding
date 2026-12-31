# Agent Teams (experimental, parallel writers)

**Flag:** `CLAUDE_CODE_EXPERIMENTAL_AGENT_TEAMS=1` — **default OFF (sequential).**

Agent Teams lets the coordinator run **independent writer teammates in parallel**
(not just the read-only fan-out that already exists). It is experimental and
behind an env flag because parallel writers stress the two load-bearing
invariants: **gitops-only-commit** and **worktree isolation**. This document
defines the flag, the data-contract handoff, and the **mandatory** safety
constraints. None of them are optional.

> **Correction (2.44.0):** earlier versions of this document said each teammate
> gets its own worktree. **Nothing in the plugin implements that.** The flag only
> changes agent instructions; the constraints below are rules, not enforcement.
> The supported way to run parallel writers is
> [`/scaffolding:team`](../commands/team.md), which starts each builder in its own
> worktree. It does not need this flag. Its check command is written once to a
> script file, verified by checksum and run with `bash`; a check that reaches for
> your checkout (for example `..`, `~` or its absolute path) is refused. An unproven checker run is retried once (not after an explicit `ok=false`), and the
> reasons are listed in the result field `check_problems`. Status rules are in the
> [README](../README.md#team-runs-scaffoldingteam).

## Default vs team mode

| | Default (flag unset) | Team mode (`...AGENT_TEAMS=1`) |
|--|----------------------|--------------------------------|
| Read-only agents | parallel via existing fan-out (`MAX_PARALLEL=4`) | unchanged |
| Writers (developer) | strictly sequential | **may** run in parallel iff non-file-overlapping |
| Commits/merges | gitops only, serialized | gitops only, serialized (unchanged) |

When the flag is unset, behavior is exactly today's: developer/reviewer/gitops
run sequentially. The flag only permits parallel *independent developers*; it
never parallelizes committing.

## Mandatory constraints (non-negotiable)

1. **Per-writer isolated worktree (required, not provided).** Each writer
   teammate must run in its OWN worktree with its OWN unique
   `SCAFFOLDING_TASK_ID`; the plugin does not create these for agent-team
   teammates. No two writers may share a working tree or a
   `/tmp/scaffolding-mtime-${TASK_ID}.json` staleness store. Shared trees would
   trip `file-staleness-check.sh` against each other (exit-2 storms) and produce
   unattributable interleaved changes.

2. **No teammate commits.** Writers produce *uncommitted* changes in their
   worktree. **gitops is the sole committer.** Do not relax `gitops`
   `disallowedTools` and do not grant Write/Edit + commit authority to any other
   agent. Teams change orchestration only, never commit authority.

3. **gitops serializes merges.** gitops merges worktree branches to main **one at
   a time** via the existing `merging`→`merged` state machine, resolving
   conflicts between parallel branches. Parallel *work* is allowed; parallel
   *committing/merging* is not — only one merge is ever in flight.

4. **Writers parallelize only when independent.** Writers may run concurrently
   ONLY when the architect's issue graph marks them as **non-file-overlapping**
   (the design step emits independent IMPL issues with no cross-deps when run via
   `/specs:run`, which interprets `workflows/workflow.yaml`). Overlapping work
   falls back to sequential.

5. **Coordinator guardrails unchanged.** `MAX_PARALLEL=4` stays. developer,
   reviewer, and gitops are NEVER parallel *peers of each other*; teams
   parallelize independent **developer** worktrees, never duplicate gitops or run
   a reviewer/gitops concurrently with the developer they depend on. Coordinator
   remains non-recursive (cannot spawn another coordinator).

## Data-contract handoff

Teammates hand off via the existing `agent-comms` SendMessage protocol —
**reused unchanged**:

- **Recipient validation** (`agent-comms` §1): every SendMessage `to:` is
  validated (exact-match-first, single suffix-strip) before sending. Replica
  names like `developer-1` are admitted; spoofed lookalikes are rejected.
- **worktreePath validation** (`agent-comms` §2): gitops and reviewer validate
  any received `worktreePath` (absolute + under repo root, no `..`, not a
  symlink, exists, registered git worktree by exact match) before any `cd`/git
  op. This is exactly the guard that makes parallel worktree handoff safe.

Handoff topology is the standard pipeline, per independent worktree:

```
architect (emits independent IMPL issues)
   ├─ developer-1 (worktree A, TASK_ID a) ─┐
   ├─ developer-2 (worktree B, TASK_ID b) ─┤ SendMessage(worktreePath) ─▶ gitops
   └─ developer-N (worktree N, TASK_ID n) ─┘   (validates each, merges serially)
                                              reviewer reviews integration
```

gitops receives each worktreePath, validates it, then merges branches to main
sequentially. The reviewer's integration step reviews merge conflicts or
incompatible changes between the parallel branches.

## Enabling

**⚠️ IMPORTANT: The mandatory constraints above are non-negotiable and must be read and understood before enabling this feature. Violating any of them will corrupt the repository state.**

The plugin deliberately does NOT set `CLAUDE_CODE_EXPERIMENTAL_AGENT_TEAMS=1` by default. It is off because parallel writers stress two load-bearing invariants: gitops-only-commit and worktree isolation. The feature is behind an opt-in flag because shipping it as default-on would silently push an experimental parallel-writer mode into every install, which would be a stability hazard.

To enable agent teams on your device or project:

**Per-project (persistent, recommended):** Add to your project's `settings.json`:
```json
{
  "env": {
    "CLAUDE_CODE_EXPERIMENTAL_AGENT_TEAMS": "1"
  }
}
```

**Per-session (temporary):** Export from your shell before starting Claude Code:
```bash
export CLAUDE_CODE_EXPERIMENTAL_AGENT_TEAMS=1
```

**Entry point:** Parallel writers are NOT reached directly via `/specs:run`. The `/specs:run` command executes IMPL issues sequentially (see `commands/specs/run.md` step 7e, "Limitations" section) and does not spawn background teammates or inject the Comms Protocol machinery. Real parallel writer teams are reached only by delegating the run to `scaffolding:coordinator` (which owns the runId and Comms Protocol). The coordinator may then parallelize independent developers when this flag is enabled — but only when the architect's issue graph marks them as independent (non-overlapping files, no cross-dependencies). Sequential runs remain the default even with the flag on.

## Safety summary

| Risk | Mitigation |
|------|-----------|
| Parallel writers corrupt a shared tree | Required (not enforced): per-writer worktree + unique `SCAFFOLDING_TASK_ID`; or use `/scaffolding:team` |
| Two agents commit | gitops-only-commit; `disallowedTools` unchanged on all non-gitops agents |
| Concurrent merges race main | gitops serializes merges (one in flight) |
| Staleness store collision | Per-task `/tmp/scaffolding-mtime-${TASK_ID}.json`; unique IDs enforced |
| Spoofed peer / malicious path | `agent-comms` §1/§2 validation, unchanged and required |
| Flag flips behavior silently | Strictly opt-in env var; default sequential; experimental |

## Rollout

Strictly opt-in / experimental. Default OFF. Do not let any release make
parallel writers the default. With the flag unset, the system behaves exactly as
the sequential pipeline does today.
