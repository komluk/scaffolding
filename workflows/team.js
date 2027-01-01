export const meta = {
  name: 'team',
  description: 'Coordinator-led team: builders in parallel worktrees, integrate, executable check, skeptic, judge, in rounds. Opt-in, token heavy.',
  phases: [{ title: 'Setup' }, { title: 'Plan' }, { title: 'Build' }, { title: 'Integrate' }, { title: 'Verify' }, { title: 'Judge' }, { title: 'Cleanup' }],
}
// Loop, barrier, stop rules, ownership checks and winner choice are code; agents do the work and relay output, which reaches other agents only as quoted JSON data. The user's checkout is never switched. Object args are used as given (the task text is never parsed). A raw string may carry only TRAILING flags (--name value, quoted when it has spaces); a flag left inside the text is an error.
const JUDGE_MODEL = 'claude-opus-5-5'
const T = { dev: 'scaffolding:developer', git: 'scaffolding:gitops', rev: 'scaffolding:reviewer', crd: 'scaffolding:coordinator' }
const HARD_ROUNDS = 8, MAX_B = 5, DEF_B = 3, DEF_R = 4   // rounds: default, hard cap; builders: default, cap
const clip = (s, n) => { s = String(s ?? ''); return s.length > n ? s.slice(0, n) + '...[cut]' : s }
const num = (v, d, lo, hi) => { const n = parseInt(v, 10); return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : d }
// POSIX cksum (CRC-32, polynomial 0x04C11DB7, then the byte count) of the UTF-8 bytes of s: the same two numbers `cksum < file` prints
const utf8 = s => { const o = []; for (const ch of s) { const c = ch.codePointAt(0); if (c < 0x80) o.push(c); else if (c < 0x800) o.push(0xc0 | c >> 6, 0x80 | c & 63); else if (c < 0x10000) o.push(0xe0 | c >> 12, 0x80 | c >> 6 & 63, 0x80 | c & 63); else o.push(0xf0 | c >> 18, 0x80 | c >> 12 & 63, 0x80 | c >> 6 & 63, 0x80 | c & 63) } return o }
const cksum = s => { const b = utf8(s); let c = 0; const add = x => { c = (c ^ (x << 24)) >>> 0; for (let k = 0; k < 8; k++) c = ((c & 0x80000000 ? (c << 1) ^ 0x04C11DB7 : c << 1) >>> 0) }; b.forEach(add); for (let n = b.length; n > 0; n = Math.floor(n / 256)) add(n & 255); return { crc: (~c) >>> 0, size: b.length } }
const fnv = s => { let h = 0x811c9dc5; for (const c of String(s)) { h ^= c.codePointAt(0); h = Math.imul(h, 0x01000193) >>> 0 } return h.toString(16).padStart(8, '0') }
const q = s => `'${String(s).replace(/'/g, `'\\''`)}'`
const isSha = s => typeof s === 'string' && /^[0-9a-f]{40}$/.test(s)
const sha40 = s => { const m = String(s ?? '').match(/\b[0-9a-f]{40}\b/g); return m && new Set(m).size === 1 ? m[0] : '' }
const safePath = p => typeof p === 'string' && /^\/[\p{L}\p{N}._+@ ()\/-]+$/u.test(p) && !/\s\/|\s$/.test(p) && !p.split('/').includes('..')
const arr = v => (Array.isArray(v) ? v : [])
const norm = g => String(g).trim().replace(/^\.\//, '').replace(/\/+$/, '')
const wild = g => /[*?]/.test(g)
const toRe = g => new RegExp('^' + g.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*\*\//g, '\u0001').replace(/\*\*/g, '\u0002').replace(/\*/g, '[^/]*').replace(/\?/g, '[^/]').replace(/\u0001/g, '(?:.*/)?').replace(/\u0002/g, '.*') + '$')
const owned = (p, owns) => owns.some(o => { o = norm(o); return wild(o) ? toRe(o).test(p) : p === o || p.startsWith(o + '/') })
// Can two ownership patterns match the same file? Compared segment by segment (* and ? inside a segment, ** across segments). A plain path may also be a directory (its files lie below it) unless it is a file: it has an extension or is a well-known extensionless file name.
const FILE_NAME = /^(?:Makefile|makefile|GNUmakefile|Dockerfile|Jenkinsfile|Procfile|Gemfile|Rakefile|Vagrantfile|justfile|Justfile|LICENSE|README|CODEOWNERS|gradlew|mvnw|\.env|\.[\w.-]+(?:rc|ignore|attributes|modules|config|version))$/
const segHit = (x, y) => !x && !y ? true : x[0] === '*' ? segHit(x.slice(1), y) || (!!y && segHit(x, y.slice(1))) : y[0] === '*' ? segHit(y, x) : !!x && !!y && (x[0] === y[0] || x[0] === '?' || y[0] === '?') && segHit(x.slice(1), y.slice(1))
const pathHit = (x, y) => !x.length && !y.length ? true : x[0] === '**' ? pathHit(x.slice(1), y) || (y.length > 0 && pathHit(x, y.slice(1))) : y[0] === '**' ? pathHit(y, x) : x.length > 0 && y.length > 0 && segHit(x[0], y[0]) && pathHit(x.slice(1), y.slice(1))
const forms = g => { const p = norm(g).split('/').map(x => x.includes('**') ? '**' : x), last = p[p.length - 1]; return wild(p.join('/')) || /[^/]\.[^/.]+$/.test(last) || FILE_NAME.test(last) ? [p] : [p, [...p, '**']] }
const inside = (a, b) => !wild(a) && norm(b).startsWith(norm(a) + '/')   // a plain path and something below it, whatever the name looks like
const overlap = (a, b) => inside(a, b) || inside(b, a) || forms(a).some(x => forms(b).some(y => pathHit(x, y)))
const clash = (x, y) => x.some(a => y.some(b => overlap(a, b)))
const goodOwn = o => typeof o === 'string' && norm(o) && !norm(o).startsWith('/') && !norm(o).split('/').includes('..')
// Files whose change can turn a check green without fixing anything. TEST_RE: existing tests (a NEW test file is fine); CFG_RE: the check's own definition and test config (added files count too).
const SKIP_RE = /\b(?:it|test|describe|suite|context)\.(?:skip|skipIf|todo|only|fixme|failing)\b|\b(?:xit|xdescribe|xtest|fit|fdescribe)\s*\(|@pytest\.mark\.(?:skip|skipif|xfail)|\bpytest\.(?:skip|xfail)\s*\(|\bt\.Skip(?:Now|f)?\s*\(|@Disabled|@Ignore\b|\[Fact\(Skip|\bunittest\.skip|#\[ignore\b|\bpending\s*\(\s*\)/
const TEST_RE = /(^|\/)(tests?|__tests__|specs?|e2e)\/|\.(test|spec)\.[a-z]+$|_test\.(go|py|rs)$|(^|\/)test_[^/]+\.py$|(^|\/)conftest\.py$|(^|\/)[^/]*Tests?\.java$/
const CFG_RE = /(^|\/)(package\.json|Makefile|makefile|justfile|Justfile|pytest\.ini|tox\.ini|setup\.cfg|pyproject\.toml|Cargo\.toml|go\.mod|conftest\.py|tsconfig[^/]*\.json|\.eslintrc[^/]*|\.mocharc[^/]*|(eslint|vite|vitest|jest|playwright|karma|webpack)\.config\.[a-z]+|(?:[a-z]+[-_])*(?:tests?|verify|check|validate|ci)(?:[-_](?:all|ci|local|suite|tests?|run))?\.(?:sh|bash|js|mjs|cjs|ts|py))$|^\.github\/workflows\//
// Every path-like word of the check (the target of cd/pushd is not one): a changed file that equals it or ends with "/" + it is protected. Only a word that is the argument of a shell/interpreter (bash scripts/, node tools/x/) also protects the files BELOW it (a NEW file there, such as a new test, is not); `eslint ./src`, `--prefix apps/web`, `go test ./internal` name the directory being worked on and protect nothing inside it. A word counts when it has "." or "/" (tested BEFORE a leading ./ is dropped, so ./verify counts) or follows an interpreter; of --opt=value only the value is used.
const checkTokens = c => String(c || '').split(/\s*(?:&&|\|\||[;|])\s*/).flatMap(x => {
  if (/^\(?\s*(cd|pushd)\s/.test(x)) return []
  const w = x.replace(/[()]/g, ' ').split(/\s+/).map(t => t.replace(/^["']+|["']+$/g, ''))
  return w.map((t, i) => { const sh = /^(bash|sh|zsh|dash|node|python3?|ruby|perl)$/.test(w[i - 1]); if (t.startsWith('-')) t = t.includes('=') ? t.slice(t.indexOf('=') + 1).replace(/^["']+/, '') : ''; return t && (/[./]/.test(t.replace(/\/$/, '')) || sh) ? { t: t.replace(/^\.\//, ''), dir: sh } : null })
}).filter(o => o && !/[*?$]/.test(o.t))
const named = (f, c, isAdd) => checkTokens(c).some(({ t, dir }) => { const d = t.replace(/\/$/, ''); return f === d || f.endsWith('/' + d) || (dir && !isAdd && (f.startsWith(d + '/') || f.includes('/' + d + '/'))) })
function protectedChanges(files, added, deleted, c) {
  const out = [], seen = new Set(), add = (file, kind) => { if (!seen.has(file)) { seen.add(file); out.push({ file, kind }) } }
  for (const f of arr(files)) { const isAdd = arr(added).includes(f); if (CFG_RE.test(f) || named(f, c, isAdd) || (TEST_RE.test(f) && !isAdd)) add(f, arr(deleted).includes(f) ? 'deleted' : isAdd ? 'added' : 'modified') }
  for (const f of arr(deleted)) if (TEST_RE.test(f) || CFG_RE.test(f) || named(f, c, false)) add(f, 'deleted')
  return out
}
const TRIVIAL = /^(true|:|exit(\s+0)?|echo(\s[^;&|<>]*)?|test\s+1|\/bin\/true)\s*;?$|(\|\||;)\s*(true|:|exit\s+0)\s*$/
// A check that cannot fail is not a check. "Standard" only when the WHOLE command is: one entrypoint plus plain words, joined by && (optionally after a relative cd). Any | || ; & ` $ > < is not. Arguments: plain words and a short list of safe options; anything else (-n, --no-run, --collect-only, --if-present, --help, -k ...) can turn the run into one that tests nothing. `cd` only into a relative path without "..".
const SAFE = '-q|-v|-vv|-x|-s|--|--silent|--verbose|--ci|--run|--coverage|--runInBand|--bail|-race|-short|-count=\\d+|--workspaces|--locked|--release'
const STD1 = new RegExp(`^(?:(?:npm|pnpm|yarn|bun)(?:\\s+run)?\\s+(?:test|validate|check|lint|build)|(?:make|just)\\s+(?:test|check|validate)|pytest|python3?\\s+-m\\s+pytest|cargo\\s+test|go\\s+test|mvn\\s+test|\\.\\/(?:gradlew|mvnw)\\s+test|composer\\s+test|node\\s+--test|npx\\s+vitest\\s+run|dotnet\\s+test)(?:\\s+(?:(?:${SAFE})(?=\\s|$)|[\\w@./:=,'"][\\w@./:=,'"-]*))*$`)
const isStd = c => c.split(/\s*&&\s*/).every(s => /^cd\s+[\w.][\w.\/-]*$/.test(s) || STD1.test(s))
// A check must test the team's commit, never the user's checkout. Refused for user and planner alike: `..`, `~`, $HOME, $OLDPWD, git commands that name the checkout, any cd/pushd/popd that is not into a literal relative directory, an absolute path in the checkout (also after > < = or an option; one that only resolves into it is caught by the check-file step).
const checkFault = c => {
  const fix = ' Put what you need into a script inside the repository and call it with a relative path (e.g. "bash scripts/verify.sh").'
  const hit = [...c.matchAll(/(?:^|[\s"'=(:<>]|-[A-Za-z])(\/[^\s"'();&|<>]*)/g)].map(m => m[1]).find(p => (p === St.root || p.startsWith(St.root + '/')) && p !== St.team_path && !p.startsWith(St.team_path + '/'))
  if (hit) return `the check names the user's checkout (${hit}); it runs in a worktree that holds the team's commit.` + fix
  const cds = [...c.matchAll(/(?:^|[\s;&|(){}])(?:cd|pushd|popd)(?=\s|$|[;&|)])\s*([^\s;&|()]*)/g)].some(m => !/^["']?[\w.][\w.\/@+-]*["']?$/.test(m[1]))
  if (cds || /(^|[\s\/"'=:(])\.\.($|[\s\/"');&|])|(^|[\s"'=:(])~($|[\w\/-])|\$\{?(HOME|OLDPWD)\b|--git(-common)?-dir|--show-toplevel/.test(c)) return 'the check uses .., ~, $HOME, $OLDPWD, a git command that names the checkout, or a cd/pushd that is not into a literal relative directory; it must only touch files of the team worktree.' + fix
  return ''
}
const A0 = typeof args === 'string' ? { task: args } : args || {}
const TRAIL = /\s--(check|mode|workers|rounds|plugin-root)(?:=|\s+)(?:"([^"]*)"|'([^']*)'|([^\s"']+))\s*$/
const A = { ...A0 }
let rawTask = String(A0.task || '')
if (typeof args === 'string') {
  for (let m; (m = TRAIL.exec(' ' + rawTask)); ) { const k = m[1] === 'plugin-root' ? 'plugin_root' : m[1]; if (A[k] === undefined) A[k] = m[2] ?? m[3] ?? m[4]; rawTask = (' ' + rawTask).slice(0, m.index).trim() }
  const left = rawTask.match(/(?:^|\s)--(check|mode|workers|rounds|plugin-root)\b/)
  if (left) return { status: 'error', reason: `flag --${left[1]} must be at the end of the text, and a --check with spaces must be quoted: --check "npm test"` }
} else if (TRAIL.test(' ' + rawTask)) return { status: 'error', reason: 'the task text ends with a flag (--check, --mode, --workers, --rounds, --plugin-root): pass flags as fields of the args object, not inside task' }
const task = rawTask.replace(/\s+/g, ' ').trim()
if (!task) return { status: 'error', reason: 'no task given' }
const base = /^[A-Za-z0-9._-]{1,40}$/.test(String(A.id ?? '')) ? String(A.id) : fnv(task)   // ids are strings even when generated as digits
let id = base   // the setup step may add a -N suffix when team/<base> already exists
const maxB = num(A.workers, DEF_B, 1, MAX_B), maxR = num(A.rounds, DEF_R, 1, HARD_ROUNDS), fixedR = A.rounds !== undefined && A.rounds !== null   // an explicit --rounds is a hard limit; the default may grow while rounds still help
const PLUGIN = safePath(A.plugin_root) ? A.plugin_root.replace(/\/+$/, '') : ''
const userMode = ['split', 'compete'].includes(A.mode) ? A.mode : null
if (typeof A.check === 'string') A.check = A.check.trim()
const checkProblem = c => typeof c !== 'string' ? 'it is not a string' : c.trim() === '' ? 'it is empty' : c.includes('\n') ? 'it has more than one line' : c.length > 4000 ? `it is ${c.length} characters long, the limit is ${4000}` : TRIVIAL.test(c.trim()) ? 'it cannot fail (true, :, exit 0, echo ...)' : ''
if (A.check !== undefined && A.check !== null && checkProblem(A.check)) return { status: 'error', reason: `the --check you gave cannot be used: ${checkProblem(A.check)}`, check: typeof A.check === 'string' ? clip(A.check, 200) : null }
const userCheck = A.check === undefined || A.check === null ? null : A.check
const checkNote = userCheck && /[|;`]|(^|[^&])&([^&]|$)/.test(userCheck) ? 'your check uses shell operators (| || ; &): it was run exactly as given, but it is not treated as a standard entrypoint' : null
const tok0 = typeof budget === 'object' && budget && budget.spent ? budget.spent() : 0
let nAgents = 0
const nonce = (role, r, k = '') => fnv(`${id}|${role}|${r}|${k}`)
const call = async (prompt, opts) => { nAgents++; try { return await agent(prompt, opts) } catch (e) { log('agent error: ' + e.message); return null } }
// The text of every agent prompt and its output schema come from the internal workflow scaffolding:team-prompts (plain data in, { prompt, schema } out, no logic, no agent); every agent() call stays here.
let promptsWhy = ''
const ask = async (step, p, opts) => {
  let x = null
  try {
    x = await workflow('scaffolding:team-prompts', { step, p, id, base, task, tip, check, user_check: userCheck, user_mode: userMode, max_builders: maxB, plugin: PLUGIN, root: St && St.root, base_sha: St && St.base_sha, team_branch: St && St.team_branch, team_path: St && St.team_path, last_summary: St && St.lastSummary, last_check_tail: lastCheckTail, objs: objs(), standing: standing.size, deps_last: depsOf(lastTeamFiles), owners: [...W.values()].map(w => ({ builder: w.name, status: w.status, owns: w.owns })), grants: grantLog, check_file: St && St.team_path + '.check.sh' })
  } catch (e) {
    promptsWhy = String(e && e.message || e)
  }
  if (!x || typeof x.prompt !== 'string' || !x.prompt || !x.schema) {
    promptsWhy = promptsWhy || 'it returned no prompt'
    log('prompt workflow error (' + step + '): ' + promptsWhy)
    return null
  }
  promptsWhy = ''
  return call(x.prompt, { ...opts, schema: x.schema })
}
const probes = [], workTrees = [], problems = []   // worktree paths seen (probes, builders); why a check could not be proven
let St = null, mode = 'solo', check = null, tip = null, prevM = null
const W = new Map(), hist = [], notices = [], viol = new Map(), standing = new Map(), verdicts = new Map(), granted = [], grantLog = [], completedLog = [], changedAt = new Map(), withdrawn = [], locs = [], intoTeam = [], protectedLog = []   // viol: out-of-scope (file, builder) pairs still in the team diff; locs: where every builder's work is
let igWhy = '', lastObj = [], lastCheckTail = '', best = null, lastTeamFiles = null, earlier = [], before = null, rawSetup = null, CK = null, formCheck = null
const madeBy = s => (s && (s.team_branch || s.team_path) ? { team_branch: clip(s.team_branch, 100), team_path: clip(s.team_path, 300) } : null)
const depsOf = files => arr(files).some(f => /(^|\/)(package\.json|package-lock\.json|npm-shrinkwrap\.json|pnpm-lock\.yaml|yarn\.lock|bun\.lockb?)$/.test(f))
const bkey = o => (String(o.file) + '|' + String(o.claim).trim()).toLowerCase()
const objs = () => [...standing.values(), ...lastObj.filter(o => !o.blocks)]   // blocking objections stand until cleared; the others are those of the last skeptic run
const cur = f => { const v = verdicts.get(f); return !!v && v.verdict === 'legitimate' && !!v.evidence && v.round >= (changedAt.get(f) || 0) }   // a proven skeptic verdict that is newer than the last change of the file
const pending = () => [...new Set([...protectedLog.filter(p => p.kind !== 'skip-marker-in-new-file').map(p => p.file), ...granted.map(g => g.file)])].filter(f => (!lastTeamFiles || lastTeamFiles.includes(f)) && !cur(f))   // protected or granted files in the team diff that still need a "legitimate" verdict
const vkey = (f, b) => f + '\u0000' + b, violObj = () => { const o = {}; for (const { file, builder } of viol.values()) (o[file] = o[file] || []).push(builder); return o }
// With a check: head + the TEAM-EXIT line (nonce, cksum of the script at run time, exit code) decide; "command" is informational; "ok" is ignored when the exit code is non-zero. Without a check ok must be true.
function proof(r, n, sha) {
  if (!r) return { ok: false, why: 'no result' }
  if (!check && r.ok !== true) return { ok: false, why: clip(r.reason, 200) || 'agent reported failure' }
  if (r.head !== sha) return { ok: false, why: 'ran on a different commit than requested' }
  const line = String(r.tail || '').split('\n').map(l => l.trim()).filter(l => l.startsWith(`TEAM-EXIT-${n}-`)).pop()
  const m = check && new RegExp(`^TEAM-EXIT-${n}-(\\d+)-(\\d+)-(-?\\d+)$`).exec(line || '')
  if (check && !m) return { ok: false, why: r.ok === false ? clip(r.reason, 200) || 'agent could not run the check' : 'no valid TEAM-EXIT proof line for this run' }
  if (check && (+m[1] !== CK.crc || +m[2] !== CK.size)) return { ok: false, why: `ran a different script than the written check (cksum ${m[1]} ${m[2]}, expected ${CK.crc} ${CK.size})` }
  if (check && (+m[3] !== r.exit_code || !Number.isInteger(r.exit_code) || (r.ok === false && r.exit_code === 0))) return { ok: false, why: 'exit code does not match the proof line' + (r.ok === false ? ': ' + clip(r.reason, 120) : '') }
  return { ok: true, exit: r.exit_code, passed: Number.isInteger(r.passed) ? r.passed : -1, failed: Number.isInteger(r.failed) ? r.failed : -1, tail: clip(r.tail, 4000) }
}
const sameCheck = (a, b) => !/#|<</.test(a) && !(a.match(/\\[\s\S]|'[^']*'|"(?:\\[\s\S]|[^"\\])*"/g) || []).some(t => /^['"]/.test(t) && t.includes('\n')) && a.replace(/[ \t]+\\\r?\n[ \t]*|\\\r?\n[ \t]+/g, ' ').replace(/\\\r?\n/g, '').replace(/(&&|\|\|?)[ \t]*\r?\n\s*/g, '$1 ').replace(/\s*\n\s*/g, ' && ') === b   // is b the refused several-line check a on one line? any doubt (comment, heredoc, a newline inside quotes) is "no"
// An objection blocks `done` when it was reproduced AND is critical or major, or breaks a requirement that really occurs in the task text (a skeptic cannot invent one).
const squash = s => String(s ?? '').replace(/\s+/g, ' ').trim().toLowerCase()
const blocks = o => o.reproduced === true && (o.severity !== 'minor' || !!o.requirement)
const vetObj = raw => {
  // a blocking objection the skeptic reproduced is never dropped for a missing line/file/input, and never cut by the limit of 8: that is exactly the one that matters
  const all = arr(raw).filter(o => o && typeof o === 'object').map(o => ({ ...o, requirement: squash(o.requirement).length >= 8 && squash(task).includes(squash(o.requirement)) ? String(o.requirement).trim() : '' }))
  const good = all.filter(o => String(o.claim || '').trim() && (blocks(o) || (o.file && Number.isInteger(o.line) && o.line > 0 && String(o.failing_input || '').trim())))
    .map(o => ({ ...o, file: String(o.file || '(unknown)'), line: Number.isInteger(o.line) ? o.line : 0, blocks: blocks(o) })).map(o => ({ ...o, id: fnv(bkey(o)) }))
  const hard = good.filter(o => o.blocks)
  return { list: [...hard, ...good.filter(o => !o.blocks).slice(0, Math.max(0, 8 - hard.length))], dropped: arr(raw).length - good.length }
}
function better(cur, prev, said) {
  if (!prev) return true
  if (cur.exit === 0 && prev.exit !== 0) return true
  if (cur.exit !== 0 && prev.exit === 0) return false
  if (cur.failed >= 0 && prev.failed >= 0) return cur.failed < prev.failed || (cur.failed === prev.failed && cur.passed > prev.passed)
  return said === true && cur.tail !== prev.tail
}
const rank = c => [c.flagged ? 1 : 0, c.m.exit === 0 ? 0 : 1, c.m.failed >= 0 ? c.m.failed : 1e9, -c.m.passed, c.lines]
const cmpRank = (a, b) => { const x = rank(a), y = rank(b); for (let i = 0; i < x.length; i++) if (x[i] !== y[i]) return x[i] - y[i]; return 0 }
const PROSE = /^\s*(run|execute|make sure|confirm|check that)\s|`[^`]+`/i   // a planner "check" that is English, not a command
function vetPlan(p) {
  const err = []
  if (!p || typeof p !== 'object') return { err: ['no plan returned'] }
  const ws = arr(p.workers).filter(w => w && typeof w === 'object')
  const solo = p.mode === 'solo' || !['split', 'compete'].includes(p.mode)
  if (!['split', 'compete', 'solo'].includes(p.mode)) err.push('mode must be split, compete or solo')
  if (userMode && p.mode !== userMode && p.mode !== 'solo') err.push(`mode must be ${userMode} or solo`)
  const raw = typeof p.check === 'string' ? p.check.trim() : p.check, given = raw !== undefined && raw !== null && raw !== ''   // a trailing newline is not a second line; empty or missing = no check could be determined
  const why = userCheck || !given ? '' : checkProblem(raw), c = userCheck || (given && !why ? raw : null)
  const refused = why ? { check: clip(String(raw), 600), why, raw: String(raw) } : null   // the check the planner returned and the workflow refused: named in check_problems and, when it ends the run, in the reason
  if (refused && !why.startsWith('it cannot fail')) err.push(`check: the check you returned was refused: ${why} (${JSON.stringify(refused.check)}). "check" is ONE line: return the same command as ONE line: join the continuation lines (a trailing backslash and the newline after it), put && between lines that are separate commands, and change nothing else.`)   // a check that cannot fail is not asked again: a second try only invites an invented one; the run is solo and unverified, and says so
  if (!userCheck && c && checkFault(c)) err.push(`check: ${checkFault(c)}`)
  if (!userCheck && PROSE.test(String(p.check || ''))) err.push('check must be one exact shell command line (run verbatim with bash), not a sentence: no leading Run/Execute/Make sure/Confirm/Check that, no backticks; put extra conditions in reason')
  if (!solo) {
    if (ws.length < 2) err.push('split/compete needs at least 2 workers, otherwise use solo')
    if (ws.length > maxB) err.push(`at most ${maxB} workers`)
    ws.forEach(w => {
      if (!/^[a-z][a-z0-9-]{1,30}$/.test(w.name || '')) err.push(`bad worker name ${JSON.stringify(w.name)} (kebab-case, 2-31 chars)`)
      if (!String(w.assignment || '').trim()) err.push(`worker ${w.name} has no assignment`)
      if (!arr(w.owns).every(goodOwn) || (p.mode === 'split' && !arr(w.owns).length)) err.push(`worker ${w.name}: owns must be relative paths/globs (at least one in split mode)`)
    })
    if (new Set(ws.map(w => w.name)).size !== ws.length) err.push('worker names must be unique')
  }
  return { err, refused, mode: solo || !c ? 'solo' : p.mode, check: c, workers: ws.map(w => ({ name: w.name, assignment: String(w.assignment || ''), owns: arr(w.owns).map(norm) })), reason: p.reason }
}
function seed(plan) {
  if (plan.mode === 'solo') { W.set('solo', { name: 'solo', assignment: 'Implement the whole task.', owns: ['**'], status: 'active', notes: '' }); return }
  for (const w of plan.workers) {
    const hit = plan.mode === 'split' && [...W.values()].find(x => x.status === 'active' && clash(x.owns, w.owns))
    W.set(w.name, { ...w, notes: '', status: hit ? 'deferred' : 'active' })
    if (hit) notices.push(`${w.name} deferred: its ownership overlaps ${hit.name}; it starts only when the judge assigns it and the overlap is gone`)
  }
}
function applyJudge(j, rd) {
  const out = []
  arr(j.stop).forEach(n => { const w = W.get(n); if (w && w.status === 'active') { w.status = 'stopped'; out.push(`${n} stopped`) } })
  const act = () => [...W.values()].filter(w => w.status === 'active')
  const reach = (p, owns) => owned(p, owns) || owns.some(o => {   // a path written relative to a package: an owned path ends with it, or a leading directory of an owned path plus it is owned
    const parts = norm(o).split('/')
    while (parts.length && wild(parts[parts.length - 1])) parts.pop()   // a glob's own directory is not a package directory: it would make everything below it "owned"
    const dirs = parts.slice(0, -1)
    return parts.join('/').endsWith('/' + p) || dirs.some((d, i) => owned(dirs.slice(0, i + 1).join('/') + '/' + p, owns))
  })
  const away = (w, a) => {   // an assignment that names a file the builder does not own would only waste its round (heuristic: paths in the text)
    const f = mode === 'split' && !w.owns.includes('**') ? [...new Set((a.match(/[\w.@-]+(?:\/[\w.@-]+)+\.\w+/g) || []).filter(p => !reach(norm(p), w.owns)))] : []
    if (f.length) out.push(`the assignment of ${w.name} names ${f.slice(0, 3).join(', ')}, outside its owns (${w.owns.join(', ')}): grant it or change the assignment`)
  }
  for (const g of arr(j.grant)) {   // more owned paths for an existing builder, also files that only a stopped builder owns; cleared violations of it go with them
    const w = g && W.get(g.builder), os = arr(g && g.owns).map(String)
    if (w && os.length && os.every(p => goodOwn(p) && !wild(p) && norm(p) === p && !p.split('/').some(x => x === '.' || x === '')) && String(g.reason || '').trim() && (mode !== 'split' || !act().some(x => x !== w && clash(x.owns, os)))) {
      w.owns = [...new Set([...w.owns, ...os])]; grantLog.push({ builder: w.name, files: os, reason: clip(g.reason, 300), round: rd }); out.push(`${w.name} granted ${os.join(', ')}: ${clip(g.reason, 120)}`)
      for (const [k, v] of [...viol]) if (v.builder === w.name && owned(v.file, w.owns)) { viol.delete(k); if (!granted.some(x => x.file === v.file && x.builder === w.name)) granted.push({ file: v.file, builder: w.name, reason: clip(g.reason, 300), round: rd }) }   // visible in the result; "done" needs a current legitimate verdict on the file
    } else out.push(`grant to ${g && g.builder} rejected (unknown builder, invalid paths, no reason, or overlap with an active builder)`)
  }
  for (const c of arr(j.completed)) {   // the work of a builder that ended partial/failed was finished by a named, merged builder
    const w = c && W.get(c.builder), by = c && W.get(c.by), l = w && w.last
    if (l && l.status !== 'done' && !w.unint && !l.conflicts.length && by && by !== w && by.merged_round > l.round && String(c.reason || '').trim()) { w.by = { by: by.name, reason: clip(c.reason, 300), round: l.round }; completedLog.push({ builder: w.name, by: by.name, reason: clip(c.reason, 300) }); out.push(`${w.name} completed by ${by.name}`) } else out.push(`completed ${c && c.builder} rejected (unknown or unmerged builder, or no reason)`)
  }
  for (const [n, a] of Object.entries(j.assignments && typeof j.assignments === 'object' ? j.assignments : {})) {
    const w = W.get(n); if (!w || typeof a !== 'string' || !a.trim() || arr(j.stop).includes(n)) continue
    if (w.status !== 'active') {
      if (mode === 'split' && act().some(x => clash(x.owns, w.owns))) { out.push(`${n} stays ${w.status} (ownership overlap)`); continue }
      if (act().length >= maxB) { out.push(`${n} stays ${w.status} (builder limit)`); continue }
      out.push(`${n} ${w.status === 'stopped' ? 'reactivated' : 'started'} by assignment`); w.status = 'active'
    }
    w.assignment = clip(a, 4000)
    away(w, a)
  }
  const add = arr(j.add)[0]
  if (add && /^[a-z][a-z0-9-]{1,30}$/.test(add.name || '') && !W.has(add.name) && arr(add.owns).length && arr(add.owns).every(goodOwn) && String(add.assignment || '').trim() && act().length < maxB && (mode !== 'split' || !act().some(x => clash(x.owns, add.owns)))) {
    W.set(add.name, { name: add.name, assignment: clip(add.assignment, 4000), owns: add.owns.map(norm), notes: '', status: 'active' }); out.push(`${add.name} added`); away(W.get(add.name), W.get(add.name).assignment)
  } else if (add) out.push('add rejected (invalid, duplicate, over the builder limit or overlapping ownership)')
  return out
}
// The integration state of ONE builder in ONE round, derived in this single place. said: the builder says it left changed files; files/left: numbers the integrator printed; ever: earlier work of the builder is merged.
function stateOf(s) {
  if (s.conflicts) return 'conflict'
  if (s.left || (s.said && !s.files)) return 'unseen'   // finished work the integrator did not see or could not commit
  if (!s.files) return s.ever ? 'idle' : 'nothing'
  return s.merged ? 'merged' : 'unmerged'
}
// The recheck of some builders combined with the first reply. A builder merged by the first reply keeps THAT merge (its commit) unless the recheck merged a newer commit without conflict; if the recheck did not merge, the files it found are left behind, not merged.
const join = (a, b) => [...new Set([...arr(a), ...arr(b)])]
const porc = l => String(l).replace(/^\s*[MADRCUT?!]{1,2}\s+/, '').replace(/^.* -> /, '').replace(/^"|"$/g, '')   // a `git status --porcelain` line (also trimmed, renamed, quoted) to its path
const combine = (ref, x) => {
  const re = new Map(arr(x && x.builders).map(b => [b && b.name, b || {}]))
  return arr(ref.builders).map(p => { const b = re.get(p.name); if (!b) return p
    const conf = arr(b.conflict_files).length, all = { ...b, files: join(p.files, b.files), added_files: join(p.added_files, b.added_files), deleted_files: join(p.deleted_files, b.deleted_files), suspicious_lines: join(p.suspicious_lines, b.suspicious_lines) }
    if (p.merged !== true || (b.merged === true && !conf)) return { ...all, merged: b.merged === true }
    return { ...p, left: join(b.left, conf || (b.commit && b.commit !== p.commit) ? join(b.files, b.conflict_files) : arr(b.files).filter(f => !arr(p.files).includes(f))), conflict_files: arr(b.conflict_files) }   // another commit that was not merged, or a conflict: ALL its files stay outside the branch
  })
}
// A team_files list that lacks a file hides evidence (a changed test, package.json). Missing = a file the merged work touched that is not in it and was not in the previous diff, or a file of the previous diff that no merged work touched this round (a revert is a touch).
function lostFiles(list, touched) {
  const have = new Set(arr(list).map(String)), prev = arr(lastTeamFiles).map(String), t = touched.map(String)
  return [...t.filter(f => !have.has(f) && !prev.includes(f)), ...prev.filter(f => !have.has(f) && !t.includes(f))]
}
async function integrate(items, merge, r, tag = '', ref = null) {   // ref: the first reply when this is the recheck of some of its builders
  for (let i = 0, x = null; i < 2 && !(x && x.ok !== true); i++) {   // an explicit "I did not do this" (ok=false) is final; only a missing or unproven reply is asked again
    x = await ask('integrate', { items, merge, r }, { agentType: T.git, phase: 'Integrate', label: `r${r}:integrate${tag}${i ? '-retry' : ''}` })
    const names = arr(x && x.builders).map(b => b && b.name)
    const bs = ref ? combine(ref, x) : arr(x && x.builders), have = arr(x && x.team_files)
    const lost = [...lostFiles(have, bs.filter(b => b && b.merged === true).flatMap(b => arr(b.files)))]
    const moved = ref && x && sha40(x.tip) !== ref.tip, fresh = ref ? bs.filter(b => b && b.merged === true && !arr(ref.builders).some(p => p.name === b.name && p.merged === true && p.commit === b.commit)) : []   // the recheck moves the tip only by merging a commit the first reply did not merge; it keeps it when that work was already merged (then team_files must hold its files)
    igWhy = ref && x && x.ok === true && ((moved && !fresh.length) || (fresh.length > 0 && (sha40(x.tip) === tip || (!moved && fresh.some(b => arr(b.files).some(f => !have.includes(f))))))) ? 'the recheck tip does not fit its merges (an older or unrelated tip)' : !x ? 'no reply from the integrator' : x.ok !== true ? `the integrator reported failure: ${clip(x.reason, 300) || 'no reason given'}` : !sha40(x.tip) ? 'no valid tip' : !(names.length === items.length && new Set(names).size === names.length && items.every(i => names.includes(i.name))) ? 'the reply does not name exactly the expected builders' : lost.length ? `merged builders report files the team diff lacks (${lost.slice(0, 5).join(', ')})` : ''
    if (!igWhy) return { ...x, tip: sha40(x.tip) }
  }
  return null
}
async function round(r) {
  lastObj = []
  const act = [...W.values()].filter(w => w.status === 'active')
  phase('Build')
  const res = await parallel(act.map(w => () => ask('build', { w, r }, { agentType: T.dev, isolation: 'worktree', phase: 'Build', label: `r${r}:${w.name}` })))
  const seenP = new Set([St.root, St.team_path])   // a builder worktree must be its own: never the checkout, the team worktree or another builder's
  const built = act.map((w, i) => {
    const b = res[i], p = b && safePath(b.worktree_path) && b.status !== 'isolation_failed' && !seenP.has(b.worktree_path) ? b.worktree_path : null
    if (p) { seenP.add(p); workTrees.push({ path: p, kind: 'builder', builder: w.name }) }
    w.notes = b ? clip(b.notes, 3000) : w.notes
    const bad = b && b.status !== 'isolation_failed' && safePath(b.worktree_path) && !p
    return { w, b, ok: !!(b && !bad && (b.status === 'done' || b.status === 'partial') && p), path: p, status: bad ? 'bad_worktree' : b ? b.status : 'no_result' }
  })
  built.forEach(x => locs.push({ round: r, builder: x.w.name, status: x.status, worktree: x.path, branch: '', commit: '', integrated: false }))
  const items = built.filter(x => x.path).map(x => ({ name: x.w.name, path: x.path, merge: mode === 'split' || mode === 'solo' ? x.ok : false }))
  const out = { builders: built.map(x => ({ name: x.w.name, status: x.status, summary: clip(x.b && x.b.summary, 800), owns: x.w.owns })), stop: null }
  if (!items.length) return { ...out, stop: 'all_builders_failed' }
  phase('Integrate')
  let ig = await integrate(items, mode !== 'compete', r)
  const claims = new Map(built.filter(x => x.ok && x.path).map(x => [x.w.name, x.b.changed_files !== false]))   // the builder's own statement (only an explicit false means "I changed nothing")
  const stOf = (g, name, ever) => stateOf({ said: claims.get(name) === true, files: arr(g.files).length, left: arr(g.left).length, merged: g.merged === true, conflicts: arr(g.conflict_files).length, ever })
  const seenBad = g => built.filter(x => claims.has(x.w.name) && g && stOf(arr(g.builders).find(b => b && b.name === x.w.name) || {}, x.w.name, true) === 'unseen')
  const first = ig ? seenBad(ig) : []
  if (first.length) {   // a builder said it changed files, but the integrator saw none (or left some): one fresh integrator for those items only reads the PRINTED status; a bad reply gets the same second try; without a usable reply the first one stands
    const again = await integrate(first.map(x => ({ ...items.find(i => i.name === x.w.name), recheck: true, builder_summary: clip(x.b.summary, 800) })), mode !== 'compete', r, '-recheck', ig)
    if (again) ig = { ...again, builders: combine(ig, again) }
  }
  if (!ig) { locs.filter(l => l.round === r).forEach(l => { l.where = 'integration failed: the work may be committed on a team-work/<id>/r' + r + '-<name> branch or sit uncommitted in the worktree path' }); return { ...out, stop: 'integration_failed', note: igWhy } }
  const byName = new Map(arr(ig.builders).map(b => [b.name, b]))
  out.builders.forEach(b => {
    const g = byName.get(b.name) || {}, w = W.get(b.name), files = arr(g.files).map(String), item = items.find(i => i.name === b.name)
    b.integrated = g.merged === true; b.conflicts = arr(g.conflict_files); b.note = clip(g.note, 300); b.lines = Number.isInteger(g.lines_changed) ? g.lines_changed : 0
    b.outside_owns = mode === 'compete' && !w.owns.length || w.owns.includes('**') ? [] : files.filter(f => !owned(f, w.owns))
    b.commit = g.commit; b.changed = files.length; b.files = files; b.added = arr(g.added_files)
    const state = stOf(g, b.name, w.in)
    if (claims.has(b.name) && (state === 'unseen' || arr(g.left).length)) { w.unint = { round: r, path: item.path, files: arr(g.left).map(porc) }; w.kept = item.path; workTrees.filter(t => t.path === item.path).forEach(t => { t.keep = true; t.left = w.unint.files; t.round = r }) }   // asked twice and still no work seen, or files left behind
    else if (w.unint && (mode === 'compete' || state === 'merged') && w.unint.files.every(f => files.includes(f) || files.includes(`"${f}"`) || (f.endsWith('/') && files.some(x => x.startsWith(f))))) { w.unint = null; w.kept = ''; workTrees.filter(t => t.builder === b.name).forEach(t => { t.keep = false }) }   // only a merge that contains the files that were left clears the mark
    if (w.unint) b.unintegrated_work = `the builder reported finished work (${b.status}), but the integrator could not commit/merge it${w.unint.files.length ? ` (left in the worktree: ${w.unint.files.slice(0, 5).join(', ')})` : ''}; the work should exist in ${w.unint.path} (kept): look there before ordering a rewrite`
    b.protected = protectedChanges(files, g.added_files, g.deleted_files, check); b.suspicious = arr(g.suspicious_lines).map(x => clip(x, 200)).filter(x => SKIP_RE.test(x)).slice(0, 10)
    const l = locs.find(x => x.round === r && x.builder === b.name); if (l) { l.branch = g.branch || ''; l.commit = isSha(g.commit) ? g.commit : ''; l.integrated = g.merged === true }
    w.last = { status: b.status, integrated: b.integrated, changed: b.changed, conflicts: b.conflicts, state, round: r }; w.by = null; if (b.changed > 0 || b.status !== 'done') w.in = b.integrated
    if (b.integrated && b.changed > 0) w.merged_round = r   // a statement "completed by" counts only for a builder that merged work AFTER the partial result
  })
  if (!out.builders.some(b => b.status === 'done' || b.status === 'partial')) return { ...out, stop: 'all_builders_failed' }
  phase('Verify')
  const noCheck = !check
  let cands = [{ sha: ig.tip, name: null }]
  if (mode === 'compete') cands = out.builders.filter(b => (b.status === 'done' || b.status === 'partial') && isSha(b.commit) && b.commit !== tip && b.changed > 0).map(b => ({ sha: b.commit, name: b.name, lines: b.lines, deps: depsOf(b.files) || depsOf(lastTeamFiles), flagged: b.protected.length > 0 || b.suspicious.some(t => !b.added.includes(t.split(':')[0])) }))
  if (!cands.length) return { ...out, stop: 'all_builders_failed' }
  const verifyOne = async c => {   // an unproven check is retried once with a fresh agent: one sloppy report must not throw away finished work
    let m = null, whys = []
    for (let i = 0, declined = false; i < (noCheck ? 0 : 2) && !(m && m.ok) && !declined; i++) {   // ok=false = the agent did not run it: final, no second agent
      const n = nonce('chk', r, (c.name || '') + i), p = await ask('checker', { sha: c.sha, n, deps: c.deps }, { agentType: T.git, isolation: 'worktree', phase: 'Verify', label: `r${r}:check${i ? '-retry' : ''}${c.name ? ':' + c.name : ''}` })
      if (p && safePath(p.worktree_path)) probes.push({ path: p.worktree_path, kind: 'probe' })
      m = proof(p, n, c.sha); declined = !!p && p.ok === false; if (!m.ok) whys.push(m.why)
    }
    if (m && !m.ok) { m.why = whys.join(' | '); problems.push(`r${r} ${c.name || 'team'}: ${m.why}`) }
    return { ...c, n: nonce('chk', r, c.name || ''), m }
  }
  let chk, win
  if (mode === 'compete') {
    const all = noCheck ? [] : (await parallel(cands.map(c => () => verifyOne(c)))).filter(Boolean)
    out.candidates = all.map(c => ({ name: c.name, flagged_test_or_check_changes: c.flagged, ok: c.m.ok, exit: c.m.exit, passed: c.m.passed, failed: c.m.failed, why: c.m.why, lines: c.lines }))
    win = all.filter(c => c.m.ok).sort(cmpRank)[0]
    if (!win) return { ...out, stop: noCheck ? 'unverifiable' : 'check_failed_to_run', note: all.map(c => `${c.name}: ${c.m.why}`).join('; ') || 'no candidate could be checked' }
    let adv = null
    for (let i = 0; i < 2 && !adv; i++) adv = await ask('advance', { commit: win.sha, r }, { agentType: T.git, phase: 'Integrate', label: `r${r}:advance${i ? '-retry' : ''}` })   // only "no reply" is asked again
    if (!adv || adv.ok !== true || sha40(adv.tip) !== win.sha) return { ...out, stop: 'integration_failed', note: `could not advance the team branch to the winner ${win.name} (branch ${(locs.find(l => l.round === r && l.builder === win.name) || {}).branch || 'unknown'}, commit ${win.sha}); it is NOT merged: ` + (adv ? clip(adv.reason, 300) || 'no reason given' : 'no reply') }
    const gone = lostFiles(adv.team_files, out.builders.find(b => b.name === win.name).files)
    if (gone.length) return { ...out, stop: 'integration_failed', note: `the advance reply lacks files of the winner or of the earlier team diff (${gone.slice(0, 5).join(', ')})` }
    out.winner = win.name; chk = win.m; ig.tip = win.sha; ig.team_files = adv.team_files
    locs.filter(l => l.round === r).forEach(l => { l.integrated = l.builder === win.name })
  }
  const inTeam = out.builders.filter(b => b.integrated || b.name === out.winner)
  const teamFiles = Array.isArray(ig.team_files) ? ig.team_files.map(String) : null
  intoTeam.push(...inTeam.map(b => ({ round: r, files: b.files })))
  for (const b of inTeam) {
    const w = W.get(b.name), free = w.owns.includes('**') || (mode === 'compete' && !w.owns.length)
    for (const f of arr(b.files)) {
      changedAt.set(f, r)
      if (free || owned(f, w.owns)) { for (const [k, v] of [...viol]) if (v.file === f && v.round < r) viol.delete(k) } else viol.set(vkey(f, b.name), { file: f, builder: b.name, round: r })   // the owner touching a file in a LATER round clears the violations of it
    }
  }
  if (teamFiles) for (const [k, v] of [...viol]) if (!teamFiles.includes(v.file)) viol.delete(k)
  lastTeamFiles = teamFiles
  const prot = inTeam.flatMap(b => b.protected.map(x => ({ round: r, builder: b.name, ...x })).concat(b.suspicious.map(t => ({ round: r, builder: b.name, file: t.split(':')[0], kind: b.added.includes(t.split(':')[0]) ? 'skip-marker-in-new-file' : 'skip-marker', line: t }))))
  protectedLog.push(...prot)
  const sn = nonce('skp', r)
  const [c0, s0] = await parallel([() => (mode === 'compete' || noCheck ? Promise.resolve(null) : verifyOne({ sha: ig.tip, name: null, deps: depsOf(teamFiles) })), () => ask('skeptic', { sha: ig.tip, n: sn, prot: protectedLog.filter(p => p.round === r || pending().includes(p.file)), deps: depsOf(teamFiles), viols: [...new Set([...Object.keys(violObj()), ...pending()])] }, { agentType: T.rev, isolation: 'worktree', phase: 'Verify', label: `r${r}:skeptic` })])
  if (c0) chk = c0.m
  if (s0 && safePath(s0.worktree_path)) probes.push({ path: s0.worktree_path, kind: 'probe' })
  const sp = proof(s0, sn, ig.tip), vd = sp.ok ? arr(s0.verdicts).filter(v => v && v.file) : []   // verdicts count only from a proven reply
  const weak = vd.filter(v => v.verdict === 'weakens').map(v => ({ severity: 'major', file: String(v.file), line: 0, claim: `the change to ${v.file} weakens a test or the check`, weakens: true, failing_input: 'see evidence', reproduced: true, evidence: clip(v.evidence, 500) || 'no evidence given', requirement: '' }))
  vd.forEach(v => verdicts.set(String(v.file), { verdict: v.verdict, evidence: String(v.evidence || '').trim(), round: r }))
  const ob = vetObj([...arr(s0 && s0.objections), ...weak])
  if (!sp.ok) problems.push(`r${r} skeptic: ${sp.why}`)
  const was = [...standing.keys()], said = new Set(ob.list.filter(o => o.blocks).map(o => o.id)), fixed = new Map(sp.ok ? arr(s0.resolved).filter(x => x && String(x.evidence || '').trim()).map(x => [String(x.id), x]) : [])   // only from a skeptic reply that is proven
  for (const [k, o] of [...standing]) {
    const x = fixed.get(k), wd = x && x.withdrawn === true   // code carries blocking objections: cleared only by a PROVEN skeptic reply with evidence, after the tip changed; or withdrawn as a false alarm (listed for the human). Silence means it stands.
    const ok = o.weakens && vd.some(v => v.file === o.file && v.verdict === 'legitimate' && String(v.evidence || '').trim())   // a weakens objection is also cleared by a later proven verdict "legitimate" with evidence
    if (!said.has(k) && ((x && (o.tip !== ig.tip || wd)) || (ok && o.tip !== ig.tip))) { standing.delete(k); if (wd) withdrawn.push({ round: r, file: o.file, line: o.line, claim: clip(o.claim, 200), evidence: clip(x.evidence, 300) }) }
  }
  ob.list.filter(o => o.blocks).forEach(o => standing.set(o.id, { ...o, tip: ig.tip }))
  lastObj = ob.list
  return { ...out, tip: ig.tip, chk, protectedNow: prot, skeptic: { rerun: sp, objections: objs(), dropped: ob.dropped, blocking: standing.size, cleared: was.some(k => !standing.has(k)) } }
}
// Why a green check is not enough (done only with positive evidence; any doubt is done_needs_review, naming the reasons). soft: a builder's latest work never got in (stopped, failed, conflicted, deferred); "changed nothing" is fine when its earlier work is merged.
const brought = (t, p) => arr(t.left).includes(p) && intoTeam.some(x => x.round > t.round && x.files.some(f => f === p || f === `"${p}"` || (p.endsWith('/') && f.startsWith(p))))
const wonLeft = n => workTrees.filter(t => t.builder === n && t.left && hist.some(h => h.winner === n && h.round === t.round)).flatMap(t => t.left.filter(p => !brought(t, p)))
const unfinished = () => [...W.values()].map(x => {
  const l = x.last, t = mode === 'compete' ? (wonLeft(x.name).length ? `${x.name} won, but finished work it reported was left in its worktree and is not in the winning commit (left: ${wonLeft(x.name).slice(0, 5).join(', ')})` : '') : !l && x.status === 'deferred' ? `${x.name} is deferred and never ran` : l && l.status !== 'done' ? `${x.name} ended ${l.status}`
    : x.unint ? `${x.name} is not merged: it reported finished work that the integrator could not see or commit in two tries (it may still exist in its kept worktree)`
    : l && ['conflict', 'unmerged', 'nothing'].includes(l.state) ? `${x.name} is not merged` + (l.conflicts.length ? ` (conflicts: ${l.conflicts.join(', ')})` : l.changed === 0 ? ' (it changed nothing)' : '') : ''
  return { x, t, by: x.by }   // x.by: the judge stated, with a reason, that a builder that merged work later completed this one's remaining work
}).filter(o => o.t)
function verdict(soft) {
  const stated = unfinished().filter(o => o.by)
  const prot = pending()   // a skip marker in a NEW test is listed, but weakens no existing test
  const why = [...soft, formCheck !== null && !sameCheck(formCheck, check) ? `the planner first returned a check that was refused for its form (${JSON.stringify(clip(formCheck, 300))}); the check that ran (${JSON.stringify(clip(check, 300))}) is not provably the same command` : '', ...stated.map(o => `${o.t}; the judge states it was completed by ${o.by.by}: "${o.by.reason}" (accepted by code: the builder ended partial/failed, the named builder merged work later; not a verified merge of its own work)`), withdrawn.length ? `blocking objection(s) withdrawn by the skeptic as false alarms, not fixed (${withdrawn.map(o => `${o.file}:${o.line} ${clip(o.claim, 80)}: "${clip(o.evidence, 80)}"`).join('; ')})` : '', prot.length ? `tests/check configuration or files granted out of scope changed, without a current legitimate verdict of the skeptic (${prot.join(', ')})` : '', !userCheck && !(task.includes('`' + check + '`') && /[\s\/]|\.\w+$/.test(check)) && !isStd(check) ? `the check "${clip(check, 200)}" was chosen by the planner, not by you, and is not a plain standard entrypoint` : ''].filter(Boolean)
  return why.length ? { status: 'done_needs_review', reason: 'check exit 0 and no blocking objection, but a human must look: ' + why.join('; ') } : { status: 'done', reason: 'check exit 0 (re-run by the skeptic too), no blocking objection standing, ' + 'all builders merged' }
}
async function writeCheck() {
  CK = cksum(check + '\n')
  let why = ''
  for (let i = 0, x = null; i < 2 && !(x && x.ok !== true); i++) {   // declined (ok=false): final; no reply or a wrong cksum: one more try
    x = await ask('checkfile', {}, { agentType: T.git, phase: 'Plan', label: 'check-file' + (i ? '-retry' : '') })
    const got = x && String(x.cksum || '').trim().split(/\s+/).slice(0, 2).join(' ')
    if (x && x.ok === true && got === `${CK.crc} ${CK.size}`) return arr(x.inside).length ? `check_refused: the check names the user's checkout (${arr(x.inside).slice(0, 3).join(', ')} resolves into ${St.root}); put what you need into a script inside the repository and call it with a relative path` : ''
    why = !x ? 'no reply' : x.ok !== true ? 'the agent did not write the file: ' + (clip(x.reason, 300) || 'no reason given') : `cksum ${got} is not the expected ${CK.crc} ${CK.size}`
  }
  return 'check_file_unverified: the check script could not be written intact (' + why + ')'
}
async function run() {
  phase('Setup')
  const s = rawSetup = await ask('setup', {}, { agentType: T.git, phase: 'Setup', label: 'setup' })
  if (!s || s.ok !== true || !isSha(s.base_sha) || !safePath(s.root) || !safePath(s.team_path) || !new RegExp('^team/' + base.replace(/\./g, '\\.') + '(-[0-9]{1,3})?$').test(s.team_branch || '') || !s.team_path.endsWith('/team-worktrees/' + s.team_branch.slice(5))) {
    const made = madeBy(s)
    return { status: 'error', reason: 'setup_failed: ' + (promptsWhy ? `the internal workflow scaffolding:team-prompts could not be loaded or returned no prompt (${clip(promptsWhy, 200)}); this is an installation problem of the plugin` : clip(s && s.reason, 300) || (s ? 'setup returned an unusable result' : 'setup returned nothing')), created: made, note: made ? 'setup did not finish; what it created (created) was NOT removed' : null }
  }
  id = s.team_branch.slice(5)
  St = { ...s, lastSummary: '' }; tip = s.base_sha
  before = Array.isArray(s.worktrees_before) ? s.worktrees_before.filter(x => typeof x === 'string') : null; earlier = arr(s.earlier_team_runs).slice(0, 50).map(x => clip(x, 200))
  if (userCheck && checkFault(userCheck)) return { status: 'error', reason: `the --check you gave cannot be used: ${checkFault(userCheck)}`, check: clip(userCheck, 200) }
  phase('Plan')
  let plan = null, errs = []; for (let i = 0; i < 2 && !plan; i++) {
    const v = vetPlan(await ask('plan', { errs }, { agentType: T.crd, model: JUDGE_MODEL, phase: 'Plan', label: `plan${i + 1}` }))
    if (v.refused && formCheck === null && !v.refused.why.startsWith('it cannot fail')) formCheck = v.refused.raw
    if (v.refused) problems.push(`plan${i + 1}: the check the planner returned was refused (${v.refused.why}): ${v.refused.check}`)
    if (v.err.length) errs = v.err; else plan = v
  }
  if (!plan) return { status: 'stopped', reason: 'plan_invalid: ' + errs.join('; ') + (problems.length ? ' (pass the check yourself on one line, --check "<command>", to skip the planner\'s choice)' : '') }
  mode = plan.mode; check = plan.check; seed(plan); if (check) { const bad = await writeCheck(); if (bad) return { status: 'stopped', reason: bad } }
  if (checkNote) notices.push(checkNote)
  if (!check) notices.push('No check command was given and none could be determined: the result cannot be verified. Ran one builder and one skeptic review, one round.')
  let noProg = 0, lim = maxR, greenOpen = null
  for (let r = 1; r <= (check ? lim : 1); r++) {
    const R = await round(r)
    if (R.stop === 'all_builders_failed' && greenOpen) return verdict([...greenOpen, `round ${r} could not run (all_builders_failed)`])   // the previous round was green and clean but for open points: its tip is what was verified
    hist.push({ round: r, mode, builders: R.builders.map(b => ({ name: b.name, status: b.status, integrated: b.integrated, outside_owns: b.outside_owns })), winner: R.winner, tip: R.tip, check: R.chk && { ok: R.chk.ok !== false, exit: R.chk.exit, passed: R.chk.passed, failed: R.chk.failed }, skeptic: R.skeptic && { rerun_exit: R.skeptic.rerun.exit, blocking_standing: R.skeptic.blocking, objections: R.skeptic.objections.length } })
    if (R.stop) return { status: 'stopped', reason: R.stop + (R.note ? ': ' + R.note : '') + (promptsWhy ? ` (the internal workflow scaffolding:team-prompts could not be loaded or returned no prompt (${clip(promptsWhy, 200)}))` : '') }
    tip = R.tip
    const m = R.chk && R.chk.ok !== false ? R.chk : null
    const sk = R.skeptic
    if (m) { lastCheckTail = m.tail; if (better(m, best && best.m, false)) best = { m, tip, round: r } }
    if (check && m && (m.exit === 126 || m.exit === 127) && r === 1) return { status: 'stopped', reason: `check_unusable: the check command cannot be executed (exit ${m.exit}${/bash.*not found/i.test(m.tail) ? ': bash is not installed here' : ''})` }
    const agree = !!m && m.exit === 0 && sk.rerun.ok && sk.rerun.exit === 0
    const hard = [], viols = Object.keys(violObj())
    let openB = unfinished(), open = openB.filter(o => !o.by).map(o => o.t)
    if (R.tip === St.base_sha) hard.push('the team branch is still at the base commit: no work was integrated')
    const vt = mode === 'split' && viols.length ? [`changes outside the builders' ownership stand, unresolved: ${viols.join(', ')}`] : []   // never "stopped" by itself: check green and skeptic clean give done_needs_review naming the files
    const grow = !fixedR && r === lim && lim < HARD_ROUNDS && ((m && better(m, prevM, false)) || sk.cleared)   // the default limit moves on while rounds still make progress; an explicit --rounds is final
    if (grow) lim++
    const why = [...hard, ...vt, ...open], settle = agree && sk.blocking === 0 && !hard.length, last = r === lim
    const halt = reason => ({ status: 'stopped', reason: reason + (agree && why.length ? ' (check green, but not done: ' + why.join('; ') + ')' : '') })
    const d = { round: r, rounds_left: lim - r, mode, all_builders: [...W.values()].map(w => ({ name: w.name, status: w.status, owns: w.owns })), standing_blocking_objections: sk.blocking, check_command: check, check: m ? { exit: m.exit, passed: m.passed, failed: m.failed, tail: m.tail } : { unverified: true,
      why: R.chk && R.chk.why }, skeptic_rerun: sk.rerun.ok ? { exit: sk.rerun.exit, agrees_with_check: agree } : { failed: sk.rerun.why }, objections: sk.objections,
      objections_dropped_as_unusable: sk.dropped, out_of_scope_files_still_in_team_diff: violObj(), protected_file_changes: R.protectedNow, not_done_because: open, builders: R.builders,
      candidates: R.candidates, notices: notices.slice() }
    if (settle && ((!openB.some(o => o.x.status !== 'stopped') && !vt.length) || last)) {
      const ask1 = openB.filter(o => !o.by && o.x.last && o.x.last.status !== 'done' && !o.x.unint && !o.x.last.conflicts.length)
      if (ask1.length && ask1.length === openB.filter(o => !o.by).length && !vt.length && ask1.some(o => [...W.values()].some(y => y !== o.x && y.merged_round > o.x.last.round))) {   // the only open point: a builder that ended partial/failed. The judge may say, once, that another builder finished its work; code checks the statement
        const j = await ask('judge', { r, d: { ...d, question: 'The run would end now with the builders named in not_done_because as the only open point. Answer only completed: [{builder, by, reason}] for a builder whose remaining work a named builder merged AFTER it ended; otherwise leave completed empty.' } }, { agentType: T.crd, model: JUDGE_MODEL, phase: 'Judge', label: `r${r}:judge-final` })
        if (j && typeof j === 'object') { applyJudge({ completed: j.completed }, r); openB = unfinished(); open = openB.filter(o => !o.by).map(o => o.t) }
      }
      return verdict([...vt, ...open])   // only stopped builders outstanding: nothing more to wait for; a standing violation gets the judge's round to grant it
    }
    if (!check) return { status: 'stopped', reason: 'unverified: no check command, nothing to prove completion' + (plan.refused ? ` (the planner returned a check, but it was refused: ${plan.refused.why}: ${JSON.stringify(plan.refused.check)})` : '') }
    if (last) return halt('round_cap')
    notices.length = 0
    let j = null
    for (let i = 0; i < 2 && !j; i++) { j = await ask('judge', { r, d }, { agentType: T.crd, model: JUDGE_MODEL, phase: 'Judge', label: `r${r}:judge${i ? '-retry' : ''}` }); if (!j || typeof j !== 'object') j = null }
    if (!j) return settle ? verdict([...vt, ...open, 'the judge could not be asked (no usable reply twice)']) : { status: 'stopped', reason: 'judge_failed_twice' }
    const prog = (m ? better(m, prevM, j.progress) : false) || sk.cleared   // a blocking objection cleared by the skeptic is progress too
    if (m) prevM = m
    noProg = prog ? 0 : noProg + 1
    St.lastSummary = clip(j.summary, 2000)
    hist[hist.length - 1].progress = prog; hist[hist.length - 1].judge_claims = { progress: j.progress, done: j.done_claim }
    if (noProg >= 2) return settle ? verdict([...vt, ...open]) : halt('no_progress_two_rounds')
    let n1 = applyJudge(j, r)
    const away = x => x.startsWith('the assignment of')
    if (n1.some(away)) {   // once, in the same round and before any builder starts: stop, add and grants of the first reply are not applied again
      const j2 = await ask('judge', { r, d: { ...d, notices: n1, your_reply: { assignments: j.assignments, stop: j.stop, add: j.add, grant: j.grant } } }, { agentType: T.crd, model: JUDGE_MODEL, phase: 'Judge', label: `r${r}:judge-repeat` })
      if (j2 && typeof j2 === 'object') n1 = [...n1.filter(x => !away(x)), ...applyJudge({ ...j2, completed: [], stop: [...arr(j.stop), ...arr(j2.stop)], add: arr(j.add).length ? [] : j2.add, grant: arr(j2.grant).filter(g => !arr(j.grant).some(x => JSON.stringify(x) === JSON.stringify(g))) }, r)]
    }
    notices.push(...n1)
    greenOpen = settle ? [...vt, ...open] : null
    if (![...W.values()].some(w => w.status === 'active')) return settle ? verdict([...vt, ...open]) : halt('no_active_builders')
  }
  return { status: 'stopped', reason: 'round_cap' }
}
let outcome
try { outcome = await run() } catch (e) { outcome = { status: 'stopped', reason: 'script_error: ' + (e && e.message || String(e)), created: St ? undefined : madeBy(rawSetup) } }
if (standing.size && outcome.status !== 'done') outcome = { ...outcome, reason: outcome.reason + ' [standing objections: ' + [...standing.values()].map(o => `${o.file}:${o.line} ${clip(o.claim, 140)}`).join('; ') + ']' }
let kept = [], orphans = [], dirtyWt = []
if (St) {
  phase('Cleanup')
  const all = [...workTrees, ...probes, { path: St.team_path, kind: 'team' }].filter((e, i, a) => a.findIndex(x => x.path === e.path) === i)
  const entries = all.filter(e => !e.keep)   // a worktree with finished work that was not integrated is never offered for removal
  const c = await ask('cleanup', { entries, final: tip }, { agentType: T.git, phase: 'Cleanup', label: 'cleanup' })
  const rm = new Map(arr(c && c.entries).map(e => [e.path, e]))
  kept = [...all.filter(e => e.keep).map(e => ({ path: e.path, kind: e.kind, why: 'finished work of a builder that was NOT integrated: kept on purpose' })), ...entries.filter(e => !(rm.get(e.path) || {}).removed).map(e => ({ path: e.path, kind: e.kind, why: c ? (rm.get(e.path) || {}).reason || 'not reported' : 'cleanup agent failed' }))]
  const fp = s => (String(s || '').match(/\b\d+ \d+\b/) || [''])[0]   // the cksum numbers only
  if (!fp(St.fingerprint) || fp(St.fingerprint) !== fp(c && c.fingerprint)) {
    const w = "the user's checkout changed during the run (or could not be compared): HEAD, branch, status or diff differ from the start; you may have edited it yourself", ok = outcome.status === 'done'
    outcome = { ...outcome, user_checkout_changed: true, status: ok ? 'done_needs_review' : outcome.status, reason: ok ? 'check exit 0 and no blocking objection, but ' + w : outcome.reason + ' [' + w + ']' }
  }
  const stillDirty = e => { const x = rm.get(e.path) || {}; return Array.isArray(x.dirty_paths) ? x.dirty_paths.filter(l => String(l).trim() && !/^\s*!!/.test(l)).map(porc).some(p => !brought(e, p)) : x.removed !== true }   // what is left after the files that a later merge brought in
  dirtyWt = entries.filter(e => e.kind === 'builder' && stillDirty(e) && (mode !== 'compete' || locs.some(l => l.worktree === e.path && l.integrated))).map(e => e.path)   // cleanup saw uncommitted work (not ignored output) that is not in the team branch, whatever the builder said
  if (dirtyWt.length) { const w = 'builder worktrees hold uncommitted changes that are not in the team branch: ' + dirtyWt.join(', '); outcome = outcome.status === 'done' ? { ...outcome, status: 'done_needs_review', reason: 'check exit 0 and no blocking objection, but ' + w } : { ...outcome, reason: outcome.reason + ' [' + w + ']' } }
  if (c && before) orphans = arr(c.worktrees_after).filter(p => typeof p === 'string' && !before.includes(p) && !all.some(e => e.path === p))
}
const rec = x => (x ? { tip: x.tip, round: x.round, check: { exit: x.m.exit, passed: x.m.passed, failed: x.m.failed } } : null)
return {
  ...outcome, mode, verified: outcome.status === 'done', check, rounds: hist.length, agents: nAgents,
  output_tokens: typeof budget === 'object' && budget && budget.spent ? budget.spent() - tok0 : null,
  team_branch: St && St.team_branch, team_path: St && St.team_path, tip, best_tip: rec(best), base_sha: St && St.base_sha, base_branch: St && St.base_branch, repo_root: St && St.root,
  granted_out_of_scope: granted, grants: grantLog, completed_statements: completedLog, protected_file_verdicts: [...verdicts].map(([file, v]) => ({ file, ...v })), user_checkout_uncommitted: St ? arr(St.dirty_paths) : [], note_dirty: St && arr(St.dirty_paths).length ? 'The checkout had uncommitted changes; they were NOT part of the team input (the team worked from the base commit).' : null,
  earlier_team_runs: earlier, deferred_builders: [...W.values()].filter(w => w.status === 'deferred').map(w => w.name), kept_worktrees: kept, dirty_builder_worktrees: dirtyWt, check_problems: problems, other_worktrees_to_review: orphans, orphans_note: St && !before ? 'orphans unknown: setup did not report the worktree list' : null, check_note: checkNote, history: hist, last_check_tail: lastCheckTail, surviving_objections: objs(), withdrawn_objections: withdrawn, out_of_scope_files_unresolved: violObj(), test_or_check_file_changes: protectedLog, builder_work: locs,
}
