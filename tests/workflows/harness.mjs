// Loads workflows/team.js with stubbed Workflow globals and a scripted fake world (no model, no git).
import fs from 'node:fs';
import { execFileSync, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

export const SRC = fs.readFileSync(process.env.TEAM_JS || fileURLToPath(new URL('../../workflows/team.js', import.meta.url)), 'utf8');   // TEAM_JS: run the tests against another copy (mutations, old code)
const AsyncFunction = Object.getPrototypeOf(async function () {}).constructor;
// The internal child workflow, run for real (its file, not a stub). PROMPTS_JS runs the tests against another copy; a scenario's `prompts` hook can break or replace it.
const PSRC = fs.readFileSync(process.env.PROMPTS_JS || fileURLToPath(new URL('../../workflows/team-prompts.js', import.meta.url)), 'utf8');
const runPrompts = (a) => new AsyncFunction('agent', 'phase', 'log', 'args', 'budget', PSRC.slice(PSRC.indexOf('\n}\n') + 3))(() => { throw new Error('the prompts workflow must never call agent()'); }, () => {}, () => {}, a, { total: null, spent: () => 0 });
// a valid checker reply for a check prompt (right head, the exact generated line, a matching proof line); override fields to break one thing
export const goodReply = (prompt, over = {}) => { const n = prompt.match(/TEAM-EXIT-([0-9a-f]{8})-\$\(cksum/)[1], ck = realCksum(written.content), head = prompt.match(/\(must be ([0-9a-f]{40})\)/)[1]; return { ok: true, reason: '', head, worktree_path: '/repo/.scaffolding/worktrees/c', command: prompt.match(/^(out=\$\((?:sh|bash) .*)$/m)[1], exit_code: 0, tail: `fine\nTEAM-EXIT-${n}-${ck.crc}-${ck.size}-0`, passed: 9, failed: 0, ...over }; };
// the real POSIX cksum of a string (the binary, not the script's own implementation)
export const realCksum = (s) => { const [crc, size] = execFileSync('cksum', { input: s, encoding: 'utf8' }).trim().split(/\s+/); return { crc: +crc, size: +size, text: crc + ' ' + size }; };
export const written = { content: null };
// the code under test's own cksum(), for comparing with the binary
export const cksumOf = (s) => { const m = SRC.match(/^const utf8 = .*\n^const cksum = .*$/m); const x = new Function(m[0] + '; return cksum')()(s); return { crc: x.crc, size: x.size, text: x.crc + ' ' + x.size } };
export const sha = (n) => n.toString(16).padStart(40, '0');
export const BASE = sha(1);
const arr = (v) => (Array.isArray(v) ? v : []);
const standingList = (p) => { const m = p.match(/STANDING AND EARLIER OBJECTIONS \(data\):\n```json\n([\s\S]*?)\n```/); return m ? JSON.parse(m[1]).filter((o) => o.blocks) : []; };
const toRes = (o, ev) => ({ id: o.id, evidence: ev ?? 'ran failing_input: now passes' });
const json = (p, key) => JSON.parse(p.match(new RegExp(key + ' \\(data\\):\\n```json\\n([\\s\\S]*?)\\n```'))[1]);

export const PLAN = {
  mode: 'split', reason: 'three parts', check: 'npm test',
  workers: [
    { name: 'alpha', assignment: 'do a', owns: ['src/a.js'] },
    { name: 'beta', assignment: 'do b', owns: ['src/b.js'] },
    { name: 'gamma', assignment: 'do c', owns: ['src/g.js'] },
  ],
};

// scenario hooks; every one is optional and gets the same inputs the real agent would see
const DEFAULTS = {
  setup: (p) => { const id = (p.match(/name = team\/([A-Za-z0-9._-]+);/) || [, 't1'])[1]; return { ok: true, reason: '', root: '/repo', base_sha: BASE, base_branch: 'main', team_branch: 'team/' + id, team_path: '/repo/.git/team-worktrees/' + id, dirty_paths: [], worktrees_before: ['/repo'], earlier_team_runs: [] }; },
  plan: () => PLAN,
  build: (r, name) => ({ status: 'done', worktree_path: `/repo/.scaffolding/worktrees/wt-${name}-${r}`, summary: `SUMMARY-${name}-r${r}`, notes: `NOTES-${name}-r${r}`, changed_files: true }),
  integ: (r, items) => ({ ok: true, reason: '', tip: sha(1000 * r), builders: items.map((i, k) => ({ name: i.name, committed: true, commit: sha(100 * r + k + 1), branch: `team-work/t1/r${r}-${i.name}`, files: [`src/${i.name[0]}.js`], added_files: [], deleted_files: [], suspicious_lines: [], lines_changed: 10, merged: i.merge, conflict_files: [], note: '' })) }),
  check: () => ({ exit: 0, passed: 9, failed: 0 }),          // (r, sha, name) -> {exit, passed, failed} | null | custom raw
  skeptic: () => ({ objections: [] }),                       // (r, sha) -> {exit?, objections, raw?}
  judge: (r) => ({ progress: true, done_claim: false, summary: `JUDGE-SUMMARY-r${r}`, assignments: { alpha: 'next a', beta: 'next b', gamma: 'next c' }, stop: [], add: [] }),
  cleanup: (entries) => ({ entries: entries.map((e) => ({ path: e.path, removed: true, reason: 'integrated' })), worktrees_after: ['/repo'] }),
};

// args: an object (merged over {task:'T', id:'t1'}) or {raw: '<one string>'} to pass the command line as a single string
export async function runTeam(args, scenario = {}) {
  const S = { ...DEFAULTS, ...scenario };
  const calls = [], tail = [], acc = new Set(), promptsCalls = []; let lastInteg = null, setupFp = null;
  const meta = SRC.match(/^export const meta = (\{[\s\S]*?\n\})\n/);
  const body = SRC.slice(meta[0].length);
  const cmdLine = (p) => (p.match(/^(out=\$\((?:sh|bash) .*)$/m) || [, ''])[1];
  const checkLine = (p, label, r, exit) => {
    const n = p.match(/TEAM-EXIT-([0-9a-f]{8})-\$\(cksum/)[1], head = p.match(/\(must be ([0-9a-f]{40})\)/)[1], ck = S.ckOf ? S.ckOf(written.content) : realCksum(written.content);
    return { n, head, line: `TEAM-EXIT-${n}-${ck.crc}-${ck.size}-${exit}` };
  };
  const agent = async (prompt, opts) => {
    const label = opts.label || '', c = { prompt, opts, label }; calls.push(c);
    let m;
    if (label === 'setup') { const x = await S.setup(prompt); if (x && x.ok && x.fingerprint === undefined) x.fingerprint = '1234 56'; setupFp = x && x.fingerprint; return x; }
    if (S.real && /^check-file/.test(label)) {   // real shell: write the script exactly as the prompt says, report the real cksum
      const cmd = prompt.slice(prompt.indexOf('cat > '), prompt.indexOf('Then run:')) + prompt.slice(prompt.indexOf('Then run: ') + 10, prompt.indexOf('\nAlso, for every word')), p = spawnSync('bash', ['-c', cmd], { encoding: 'utf8', cwd: S.real });
      const root = prompt.match(/realpath '((?:[^']|'\\'')*)':/)[1].replace(/'\\''/g, "'"), ck = prompt.match(/^cat > ('(?:[^']|'\\'')*') <</m)[1], body = fs.readFileSync(ck.slice(1, -1).replace(/'\\''/g, "'"), 'utf8');
      const inside = [...body.matchAll(/(?:^|[\s"'=(:])(\/[^\s"'();&|<>]*)/g)].map((m) => m[1]).filter((w) => { const r = spawnSync('realpath', ['-m', w], { encoding: 'utf8' }).stdout.trim(), rr = fs.existsSync(root) ? fs.realpathSync(root) : root; return r === rr || r.startsWith(rr + '/'); });
      return { ok: p.status === 0, reason: p.stderr, cksum: p.stdout.trim(), inside };
    }
    if (S.real && /^r\d+:(check|skeptic)/.test(label)) {   // real shell: run the generated line; the reply may abbreviate it
      const line = cmdLine(prompt), p = spawnSync('bash', ['-c', line], { encoding: 'utf8', cwd: S.real }), rc = +p.stdout.trim().split('\n').pop().match(/-(-?\d+)$/)[1];
      return { ok: true, reason: '', head: prompt.match(/\(must be ([0-9a-f]{40})\)/)[1], worktree_path: S.real, command: S.abbrev ? line.slice(0, 40) + '...' : line, exit_code: rc, tail: p.stdout, passed: 1, failed: rc ? 1 : 0, objections: [] };
    }
    if ((m = label.match(/^check-file/))) {
      const content = (prompt.match(/<<'TEAM_CHECK_EOF'\n([\s\S]*?)\nTEAM_CHECK_EOF/) || [])[1]; c.content = content;
      const attempt = /retry/.test(label) ? 2 : 1, x = S.ckfile ? S.ckfile(content, attempt, prompt) : {};
      if (x === null) return null;
      written.content = (x.written ?? content) + '\n';
      return { ok: x.ok ?? true, reason: x.reason ?? '', cksum: x.cksum ?? realCksum(written.content).text, inside: x.inside ?? [] };
    }
    if (/^plan/.test(label)) return S.plan(prompt, label);
    if (label === 'cleanup') { const e = json(prompt, 'ENTRIES'); c.entries = e; const x = S.cleanup(e, prompt); if (x && x.fingerprint === undefined) x.fingerprint = S.endFp ?? setupFp; return x; }
    if ((m = label.match(/^r(\d+):judge/))) { c.data = JSON.parse(prompt.slice(prompt.indexOf('```json') + 8, prompt.lastIndexOf('```')).trim()); return S.judge(+m[1], c.data); }
    if ((m = label.match(/^r(\d+):integrate/))) { c.items = json(prompt, 'ITEMS'); const x = S.integ(+m[1], c.items, prompt); lastInteg = x; if (x && x.team_files === undefined && S.teamFiles) x.team_files = S.teamFiles(+m[1], x); else if (x && x.team_files === undefined) { for (const b of x.builders || []) if (b.merged) for (const f of b.files || []) acc.add(f); x.team_files = [...acc]; } return x; }
    if ((m = label.match(/^r(\d+):advance/))) { const s = prompt.match(/--ff-only ([0-9a-f]{40})/)[1]; c.sha = s; if (S.advance) return S.advance(s); for (const f of ((((lastInteg || {}).builders || []).find((b) => b.commit === s) || {}).files || [])) acc.add(f); return { ok: true, reason: '', tip: s, team_files: S.advanceFiles || [...acc] }; }
    if ((m = label.match(/^r(\d+):check(-retry)?(?::(.+))?$/))) {
      const r = +m[1], q = checkLine(prompt, label, r, 0), res = S.check(r, q.head, m[3], !!m[2]);
      c.sha = q.head; if (!res || res.raw) return res && (typeof res.raw === 'function' ? res.raw(prompt) : res.raw);
      return { ok: res.ok ?? true, reason: res.ok === false ? 'tests failed' : '', head: q.head, worktree_path: `/repo/.scaffolding/worktrees/chk-${label}`, command: cmdLine(prompt), exit_code: res.exit, tail: `ok\n${checkLine(prompt, label, r, res.exit).line}`, passed: res.passed, failed: res.failed };
    }
    if ((m = label.match(/^r(\d+):skeptic/))) {
      const r = +m[1], head = (prompt.match(/\(must be ([0-9a-f]{40})\)/) || prompt.match(/commit ([0-9a-f]{40})/))[1];
      const res = S.skeptic(r, head, prompt), q = /TEAM-EXIT/.test(prompt) ? checkLine(prompt, label, r, 0) : null;
      if (!res) return null; c.sha = head;
      const exit = res.exit ?? (S.check(r, head).exit ?? 0);
      return { ok: res.ok ?? true, reason: '', head, worktree_path: `/repo/.scaffolding/worktrees/skp-r${r}`, command: res.command ?? cmdLine(prompt), exit_code: exit, tail: q ? `x\n${res.badLine || checkLine(prompt, label, r, exit).line}` : '', passed: 9, failed: 0, objections: res.objections, verdicts: res.verdicts ?? [], resolved: res.resolvedFn ? standingList(prompt).map(res.resolvedFn) : typeof res.resolved === 'function' ? standingList(prompt).filter(res.resolved).map((o) => toRes(o, res.evidence)) : res.resolved === 'all' ? standingList(prompt).map((o) => toRes(o)) : arr(res.resolved) };
    }
    if ((m = label.match(/^r(\d+):(.+)$/)) && opts.agentType === 'scaffolding:developer') return S.build(+m[1], m[2], prompt);
    throw new Error('unexpected agent call ' + label);
  };
  const parallel = async (fs_) => Promise.all(fs_.map(async (f) => { try { return await f(); } catch { return null; } }));
  const workflow = async (name, a) => { if (name !== 'scaffolding:team-prompts') throw new Error('unknown workflow ' + name); promptsCalls.push(a.step); return S.prompts ? S.prompts(a, () => runPrompts(a), promptsCalls.length) : runPrompts(a); };
  const fn = new AsyncFunction('agent', 'parallel', 'phase', 'log', 'args', 'budget', 'workflow', body);
  const result = await fn(agent, parallel, () => {}, () => {}, args && args.raw !== undefined ? args.raw : { task: 'T', id: 't1', ...args }, { total: null, spent: () => 0 }, workflow);
  return { result, promptsCalls, calls, byLabel: (re) => calls.filter((c) => re.test(c.label)), tail };
}
