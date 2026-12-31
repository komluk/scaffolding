#!/usr/bin/env bash
# copy-node-modules.sh <main-checkout> <worktree>
# Gives a fresh git worktree the dependencies of the checkout it was cut from: every git-ignored node_modules directory
# (nested ones too, e.g. app/backend-node/node_modules) is COPIED with `cp -a --reflink=auto` (a clone where the filesystem supports it; where cp has no --reflink, e.g. BSD/macOS, plain `cp -a`). Copy, not symlink: an
# install inside the worktree must not modify the user's checkout, and an ignore pattern `node_modules/` does not match a
# symlink, so a symlink could be committed. Existing targets are left alone. node_modules only.
# Opt-out per repo (local git config of the checkout, nothing committed), same style as the pre-commit gate:
#   git config scaffolding.copyNodeModules false
# Any other value, or unset, leaves the copy on. Disk: a directory is skipped, with a warning, when the free space on the
# worktree's filesystem is below twice its size (du -sk vs df -Pk); there is no other limit.
# Never fails worktree creation: every problem is a warning on stderr and the exit code is 0 (2 only for bad usage).
src="${1:-}"; dst="${2:-}"
if [ -z "$src" ] || [ -z "$dst" ]; then echo "usage: copy-node-modules.sh <main-checkout> <worktree>" >&2; exit 2; fi
src="$(cd "$src" 2>/dev/null && pwd -P)" || { echo "copy-node-modules: no such checkout: ${1:-}" >&2; exit 0; }
dst="$(cd "$dst" 2>/dev/null && pwd -P)" || { echo "copy-node-modules: no such worktree: ${2:-}" >&2; exit 0; }
[ "$src" != "$dst" ] || { echo "copy-node-modules: source and worktree are the same directory" >&2; exit 0; }
command -v git >/dev/null 2>&1 || exit 0
[ "$(git -C "$src" config --get scaffolding.copyNodeModules 2>/dev/null)" = "false" ] && exit 0

# cp flavour, probed once with a one-file copy: GNU cp takes --reflink; BSD cp (macOS) rejects it -> plain cp -a
CP=(cp -a)
probe="$(mktemp -d 2>/dev/null)" && { : > "$probe/a"; cp -a --reflink=auto -- "$probe/a" "$probe/b" 2>/dev/null && CP=(cp -a --reflink=auto); rm -rf "$probe"; }

n=0
while IFS= read -r -d '' d; do
    rel="${d#"$src"/}"
    case "$rel" in /*|*..*) continue ;; esac
    # only git-ignored ones: a tracked node_modules came with the worktree already
    git -C "$src" check-ignore -q -- "$rel" 2>/dev/null || continue
    target="$dst/$rel"
    if [ -e "$target" ] || [ -L "$target" ]; then continue; fi
    # the parent must be a real directory of the worktree (never create it through a symlink)
    parent="$(dirname "$target")"
    if [ ! -d "$parent" ] || [ -L "$parent" ]; then continue; fi
    kb="$(du -sk -- "$d" 2>/dev/null | cut -f1)"; free="$(df -Pk -- "$parent" 2>/dev/null | awk 'NR==2 {print $4}')"
    case "$kb$free" in ''|*[!0-9]*) ;; *) if [ "$free" -lt $((kb * 2)) ]; then echo "copy-node-modules: warning: skipped $rel (needs 2 x ${kb} KB free, only ${free} KB on the worktree's filesystem)" >&2; continue; fi ;; esac
    if "${CP[@]}" -- "$d" "$target" 2>/dev/null; then
        n=$((n + 1))
    else
        rm -rf -- "$target" 2>/dev/null
        echo "copy-node-modules: warning: could not copy $rel (continuing without it)" >&2
    fi
done < <(find "$src" \( -name node_modules -o -name .git -o -name .scaffolding \) -prune -print0 2>/dev/null | while IFS= read -r -d '' p; do [ "$(basename "$p")" = node_modules ] && printf '%s\0' "$p"; done)
# silent when there is nothing to copy (worktree-create.sh output is compared byte for byte by the parity test)
[ "$n" -eq 0 ] || echo "copy-node-modules: copied $n node_modules director$([ "$n" = 1 ] && echo y || echo ies) into the worktree" >&2
exit 0
