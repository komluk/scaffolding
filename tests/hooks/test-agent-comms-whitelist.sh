#!/usr/bin/env bash
# Guards the SendMessage recipient whitelist. skills/agent-comms/SKILL.md is the single source of truth; every
# agents/*.md must be in it or in an explicit exclusion, each inline copy must list the same names, and the
# documented two-stage match (exact, then ONE suffix strip) must give the documented PASS/FAIL results.
source "$(dirname "${BASH_SOURCE[0]}")/lib.sh" || exit 1
ROOT="$(cd "$HOOKS_DIR/.." && pwd)"
SKILL="$ROOT/skills/agent-comms/SKILL.md"

# Agents that are NOT SendMessage recipients, with the reason (coordinator.md: one-shot mode returns a JSON plan to the
# orchestrator; long-lived mode is woken by the platform; it is blacklisted from Task spawns, so it is never a named peer).
EXCLUDED="coordinator"

not() { ! "$@"; }
backticked() { grep -o '`[^`]*`' | tr -d '`' | sort; }
WL=$(grep -m1 'Exact match first' "$SKILL" | sed 's/.*one of://; s/\. If yes.*//' | backticked)

echo "whitelist source"
check "agent-comms lists a whitelist" [ -n "$WL" ]
check "orchestrator (reserved peer) is whitelisted" grep -qx orchestrator <<<"$WL"

echo "every agent is whitelisted or explicitly excluded"
for f in "$ROOT"/agents/*.md; do
    a=$(basename "$f" .md)
    if grep -qwx -- "$a" <<<"$EXCLUDED"; then
        check "$a is excluded and not whitelisted" not grep -qx -- "$a" <<<"$WL"
    else
        check "$a is whitelisted" grep -qx -- "$a" <<<"$WL"
    fi
done

echo "inline copies match the skill"
for f in "$ROOT"/agents/*.md; do
    line=$(grep -m1 '^\*\*Recipient validation:\*\*' "$f") || continue
    inline=$(sed 's/.*exact match first (//; s/),.*//' <<<"$line" | backticked)
    check "$(basename "$f" .md): inline list equals the skill list" [ "$inline" = "$WL" ]
done

# Two-stage match from the skill: exact, else strip ONE trailing -<digits> or -<word> and re-check (never recursive).
recipient_ok() {
    local n="$1"
    [[ "$n" =~ ^[a-z][a-z0-9-]{2,30}$ ]] || return 1
    grep -qx -- "$n" <<<"$WL" && return 0
    grep -qx -- "${n%-*}" <<<"$WL"
}
echo "two-stage match"
for n in tech-writer tech-writer-1 researcher-1 analyst-backend architect-synth \
         mcp-builder mcp-builder-1 prompt-engineer prompt-engineer-2 prompt-engineer-backend; do
    check "PASS $n" recipient_ok "$n"
done
for n in evil-developer developer-evil-extra evil-mcp-builder evil-prompt-engineer mcp mcp-builder-evil-extra coordinator coordinator-1; do
    check "FAIL $n" not recipient_ok "$n"
done
finish
