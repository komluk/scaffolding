// commit-scan.mjs — which repos does a Bash command commit in? Used by pre-commit-validation.sh (via
// `hook-io.mjs commit-scan`). Reuses the splitter of the blocking hooks (shell-words.mjs: quotes, wrappers, `bash -c`,
// `$(...)`, every line), so `echo "git commit"`, `git log --grep commit` and `git commit-tree` are not commits while
// `a && git commit`, `git -C d commit`, `cd d && git commit` and `git -c k=v commit` are.
// `git commit --dry-run`, `--help`, `-h` record nothing and are not commits. A `cd` inside `( ... )` does not leave the group.
// A target that is exactly `$PWD`, `${PWD}`, `$(pwd)` or `$(git rev-parse --show-toplevel)` names the current repository
// and is resolved; every other substitution stays unresolved.
// Known limits (the gate guards against forgetting, it is not a security boundary): targets that are not static text
// (`cd $D`, `pushd`, `--git-dir`, aliases, `find -exec`, a `cd` inside `bash -c`) are not resolved: the directory becomes
// unknown and a commit that follows it is NOT reported (the gate allows it, nothing is validated).
// Plain ESM, node: built-ins only.
import path from 'node:path';
import { GIT_VAL } from './guards.mjs';
import { parse } from './shell-words.mjs';

const P = path.posix;
const CAP = 256 * 1024;
// `git commit` options that take the next word as their value
const VAL = new Set(['-m', '-F', '-C', '-c', '-t', '--message', '--file', '--author', '--date', '--template', '--cleanup', '--reuse-message', '--reedit-message', '--fixup', '--squash', '--trailer']);

/** null if argv is not `git [opts] commit ...`, else the -C dirs (in order) and the args after `commit` */
function gitCommit(args) {
  const dirs = [];
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a === '--git-dir' || a === '--work-tree' || a.startsWith('--git-dir=') || a.startsWith('--work-tree=')) dirs.push('$');   // repo chosen outside the working directory: not resolved
    if (a === '-C') dirs.push(args[++i] ?? '');
    else if (GIT_VAL.has(a)) i++;
    else if (!a.startsWith('-')) return a === 'commit' ? { dirs, rest: args.slice(i + 1) } : null;
  }
  return null;
}

/** `git commit -h`, `--help`, `--dry-run` (and git's unambiguous abbreviations) print or preview; they never commit */
function noCommit(rest) {
  for (let i = 0; i < rest.length; i++) {
    const a = rest[i];
    if (a === '--') return false;
    if (VAL.has(a)) i++;
    else if (a === '-h' || (a.length >= 4 && a.startsWith('--') && ('--help'.startsWith(a) || (a.length >= 5 && '--dry-run'.startsWith(a))))) return true;
  }
  return false;
}

// resolve a directory word against cur; null = not static text ($VAR, `cmd`) or unknown; an absolute path makes it known again
const HERE = /^(?:\$PWD|\$\{PWD\}|\$\(\s*pwd\s*\)|\$\(\s*git rev-parse --show-toplevel\s*\))$/;   // exactly these name the current repository; every other substitution stays unresolved
const at = (cur, v) => (HERE.test(v) ? cur : /[$`]/.test(v) ? null : v.startsWith('/') ? P.resolve(v) : cur === null ? null : P.resolve(cur, v));   // an absolute path needs no known directory
const follow = (cur, dirs) => dirs.reduce((d, v) => at(d, v), cur);

/** true when the commit can only record what is already staged (no -a / -i / -o / pathspec) */
function stagedOnly(rest) {
  for (let i = 0; i < rest.length; i++) {
    const a = rest[i];
    if (VAL.has(a)) i++;
    else if (a === '--' || a === '--all' || a === '--include' || a === '--only') return false;
    else if (a.startsWith('--')) continue;
    else if (a.startsWith('-')) {
      if (/[aio]/.test(a.slice(1).replace(/m.*$/, ''))) return false;
    } else if (!(i > 0 && VAL.has(rest[i - 1]))) return false;
  }
  return true;
}

/** 'team' for `git [-C d] switch -c|-C team/x` / `checkout -b|-B team-work/x`, 'other' for any other switch/checkout, else '' */
function branchSwitch(args) {
  const dirs = [];
  let i = 0;
  for (; i < args.length; i++) {
    const a = args[i];
    if (a === '-C') dirs.push(args[++i] ?? '');
    else if (GIT_VAL.has(a)) i++;
    else if (!a.startsWith('-')) break;
  }
  const sub = args[i];
  if (sub !== 'switch' && sub !== 'checkout') return null;
  const rest = args.slice(i + 1), k = rest.findIndex((x) => (sub === 'switch' ? x === '-c' || x === '-C' || x === '--create' : x === '-b' || x === '-B'));
  const name = k >= 0 ? rest[k + 1] ?? '' : '';
  return { dirs, mode: /^team(-work)?\/[A-Za-z0-9._\/-]+$/.test(name) && !name.includes('..') ? 'team' : 'other' };
}

/**
 * Split a command into text chunks and ( ) / $( ) groups: "a && (b; c) && d" -> ['a && ', { sub: ['b; c'] }, ' && d']. Comments and heredoc
 * bodies are skipped (data, not commands); quoted strings are kept whole (parse() looks inside them). null when unbalanced.
 */
function groups(s) {
  let i = 0;
  const level = (nested) => {
    const items = [], pending = [];
    let buf = '', q = '';
    const flush = () => { if (buf) items.push(buf); buf = ''; };
    for (; i < s.length; i++) {
      const c = s[i];
      if (q) {
        if (q === '"' && c === '$' && s[i + 1] === '(') {   // a $( ) inside "..." is a new command context (its own quotes and heredocs)
          const start = i; i += 2;
          if (level(true) === null) return null;
          buf += s.slice(start, i + 1); continue;
        }
        buf += c;
        if (c === '\\' && q === '"') buf += s[++i] ?? '';
        else if (c === q) q = '';
      } else if (c === '\\') buf += c + (s[++i] ?? '');
      else if (c === "'" || c === '"' || c === '`') { q = c; buf += c; }
      else if (c === '#' && (buf === '' || /[\s;&|(]$/.test(buf))) { while (i + 1 < s.length && s[i + 1] !== '\n') i++; }
      else if (c === '<' && s[i + 1] === '<' && s[i + 2] !== '<' && s[i + 2] !== '(') {
        const m = /^<<-?\s*(?:'([^']*)'|"([^"]*)"|\\?([A-Za-z0-9_]+))/.exec(s.slice(i));
        if (m) { pending.push({ d: m[1] ?? m[2] ?? m[3], tabs: m[0].startsWith('<<-') }); buf += m[0]; i += m[0].length - 1; } else buf += c;
      } else if (c === '\n') {
        buf += c;
        while (pending.length) {
          const { d, tabs } = pending.shift();
          for (let e; i + 1 < s.length; ) {
            e = s.indexOf('\n', i + 1); if (e < 0) e = s.length;
            const line = s.slice(i + 1, e); buf += line + (e < s.length ? '\n' : ''); i = e;
            if ((tabs ? line.replace(/^\t+/, '') : line) === d) break;
          }
        }
      } else if (c === '$' && s[i + 1] === '(') {   // exactly as inside "...": the text stays in its command, parse() looks inside it
        const start = i; i += 2;
        if (level(true) === null) return null;
        buf += s.slice(start, i + 1);
      } else if (c === '(') {
        flush(); i++;
        const sub = level(true); if (sub === null) return null;
        items.push({ sub });
      } else if (c === ')') { if (!nested) return null; flush(); return items; }
      else buf += c;
    }
    if (nested) return null;
    flush(); return items;
  };
  return level(false);
}

/**
 * [{ dir, skipCi, branch }] for every `git commit` in cmd, run from `cwd` (follows `cd` and `git -C`; a `cd` in a ( ) group ends with it).
 * skipCi: nothing earlier in the command can change the index, so "only CI config staged" may be trusted.
 * branch: '' (the command does not switch branches in that repo), 'team' (it creates a team/ or team-work/ branch first), 'other'.
 * A `cd`/`git -C` target that cannot be resolved ($VAR, `cmd`, -, pushd/popd, --git-dir) makes the directory unknown: a commit
 * after it is dropped (not reported), never guessed at the previous directory.
 */
export function commitTargets(cmd, cwd, home = '') {
  if (!cmd || Buffer.byteLength(cmd) > CAP) return [];
  const sh = { git: false, sw: new Map(), out: [], incomplete: false };
  const run = (text, st) => {
    const { cmds, incomplete } = parse(text);
    if (incomplete) sh.incomplete = true;
    for (const c of cmds) {
      if (c.name === 'cd' || c.name === 'pushd' || c.name === 'popd') {
        let t = [...c.args].reverse().find((a) => a === '-' || !a.startsWith('-'));
        if (t === '~' || t?.startsWith('~/')) t = home + t.slice(1);
        if (c.name !== 'cd' || t === '-') st.cur = null;                 // pushd/popd/cd -: stack or history, not resolved
        else if (t) st.cur = at(st.cur, t);                              // unresolvable ($D) -> null
      } else if (c.name === 'git') {
        const sw = branchSwitch(c.args);
        if (sw) sh.sw.set(follow(st.cur, sw.dirs), sw.mode);
        const g = gitCommit(c.args);
        if (g && !noCommit(g.rest)) {
          const dir = follow(st.cur, g.dirs);
          if (dir !== null) sh.out.push({ dir, skipCi: !sh.git && stagedOnly(g.rest), branch: sh.sw.get(dir) ?? '' });
        }
        sh.git = true;   // any git command may change the index
      }
    }
  };
  const walk = (items, st) => { for (const it of items) { if (typeof it === 'string') run(it, st); else walk(it.sub, { cur: st.cur }); } };
  const top = { cur: cwd && cwd.startsWith('/') ? cwd : '/' };
  const tree = groups(cmd);
  if (tree) walk(tree, top); else run(cmd, top);
  if (!sh.out.length && sh.incomplete && top.cur !== null && /\bgit\b[\s\S]*\bcommit\b/.test(cmd)) sh.out.push({ dir: top.cur, skipCi: false, branch: '' });
  return sh.out;
}
