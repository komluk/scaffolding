#!/usr/bin/env bash
# Guards that the worktree hooks are registered where Claude Code reads plugin hooks
# (.claude-plugin/plugin.json), exactly once, and NOT in the plugin settings.json
# (a plugin's settings.json is only read for `agent`/`subagentStatusLine`).
# shellcheck source=lib.sh
# shellcheck source-path=SCRIPTDIR
source "$(dirname "${BASH_SOURCE[0]}")/lib.sh" || exit 1
ROOT="$(cd "$HOOKS_DIR/.." && pwd)"
PJ="$ROOT/.claude-plugin/plugin.json"
SJ="$ROOT/settings.json"

count() { jq --arg e "$1" --arg s "$2" '[.hooks[$e][]?.hooks[]?.command | select(endswith($s))] | length' "$3"; }

for pair in "WorktreeCreate:worktree-create.sh" "WorktreeRemove:worktree-remove.sh"; do
    ev="${pair%%:*}"; sc="${pair##*:}"
    check "$ev registered once in plugin.json" test "$(count "$ev" "/hooks/$sc" "$PJ")" = 1
    check "$ev uses \${CLAUDE_PLUGIN_ROOT}" test "$(jq -r --arg e "$ev" '.hooks[$e][0].hooks[0].command' "$PJ")" = "\${CLAUDE_PLUGIN_ROOT}/hooks/$sc"
    check "$ev not duplicated in settings.json" test "$(jq --arg e "$ev" '.hooks[$e] // [] | length' "$SJ")" = 0
    check "$sc exists" test -f "$HOOKS_DIR/$sc"
done

# Blocking hooks: matcher = tool name (a hook matcher is a tool-name regex; "Bash(rm *)" never matched "Bash").
# plugin.json and settings.json (copied into projects by /init-scaffolding) must agree.
mt() { jq -r --arg s "$1" '[.hooks.PreToolUse[]|select(any(.hooks[].command; endswith($s)))|.matcher]|join(",")' "$2"; }
for pair in "block-env-write.sh:Edit|Write|MultiEdit|Bash" "block-destructive-rm.sh:Bash" "block-force-push.sh:Bash" "block-subagent.sh:Task"; do
    sc="${pair%%:*}"; m="${pair#*:}"
    check "$sc matcher is '$m' in plugin.json" test "$(mt "/hooks/$sc" "$PJ")" = "$m"
    check "$sc matcher is '$m' in settings.json" test "$(mt "/hooks/$sc" "$SJ")" = "$m"
done

# A matcher is tested against the tool NAME only; permission-rule syntax such as "Bash(git commit:*)" never matches "Bash".
for f in "$PJ" "$SJ"; do
    n=$(jq '[.hooks | to_entries[] | .value[]? | .matcher // "" | select(contains("("))] | length' "$f")
    check "$(basename "$f"): no hook matcher contains '(' (found $n)" test "$n" = 0
done
check "pre-commit-validation matcher is 'Bash' in plugin.json" test "$(mt /hooks/pre-commit-validation.sh "$PJ")" = Bash
check "pre-commit-validation matcher is 'Bash' in settings.json" test "$(mt /hooks/pre-commit-validation.sh "$SJ")" = Bash
check "pre-commit-validation has an explicit timeout >= 300 s" test "$(jq '[.hooks.PreToolUse[].hooks[]|select(.command|endswith("/hooks/pre-commit-validation.sh"))|.timeout]|first // 0' "$PJ")" -ge 300

# The gate stops its own checks before Claude Code cancels the hook (a cancelled hook lets the commit through).
LIMIT=$(sed -n 's/^PCV_LIMIT_MAX=\([0-9]*\).*/\1/p' "$HOOKS_DIR/pre-commit-validation.sh" | head -1)
for f in "$PJ" "$SJ"; do
    t=$(jq '[.hooks.PreToolUse[].hooks[]|select(.command|endswith("/hooks/pre-commit-validation.sh"))|.timeout]|first // 0' "$f")
    check "$(basename "$f"): registered pre-commit timeout (${t} s) > the script's limit (${LIMIT:-?} s)" test "${LIMIT:-0}" -gt 0 -a "$t" -gt "${LIMIT:-0}"
done

# The counts in the plugin and marketplace descriptions must match the repository (they went stale before).
MJ="$ROOT/.claude-plugin/marketplace.json"
n_agents=$(find "$ROOT/agents" -maxdepth 1 -name '*.md' | wc -l | tr -d ' ')
n_skills=$(find "$ROOT/skills" -mindepth 2 -maxdepth 2 -name SKILL.md | wc -l | tr -d ' ')
n_cmds=$(find "$ROOT/commands" -name '*.md' | wc -l | tr -d ' ')
n_hooks=$(jq -r '[.hooks[][].hooks[].command | select(contains("/hooks/")) | sub(".*/hooks/"; "") | sub("[ \"].*"; "")] | unique | length' "$PJ")
want="$n_agents agents, $n_skills skills, $n_cmds commands, $n_hooks hooks"
check "plugin.json description counts match the repo ($want)" contains "$(jq -r .description "$PJ")" "$want"
check "marketplace.json description counts match the repo ($want)" contains "$(jq -r '.plugins[0].description' "$MJ")" "$want"
check "every registered hook script exists" bash -c "jq -r '.hooks[][].hooks[].command | select(contains(\"/hooks/\")) | sub(\".*/hooks/\"; \"\") | sub(\"[ \\\"].*\"; \"\")' '$PJ' | sort -u | while read -r h; do test -f '$HOOKS_DIR/'\"\$h\" || { echo missing \$h; exit 1; }; done"
finish
