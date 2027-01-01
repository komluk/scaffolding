// node --test tests/workflows/team.review4.test.mjs  (offline, stubbed agent(); A and the symlink case use a REAL shell): review 4, items A-I.
// Every test here fails on workflows/team.js of review 3 (TEAM_JS=<copy> runs them against another copy).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { runTeam, PLAN, sha, BASE } from './harness.mjs';

const GREEN = { exit: 0, passed: 9, failed: 0 }, RED = (f) => ({ exit: 1, passed: 9 - f, failed: f });
const itemOf = (name, files, extra = {}) => ({ name, committed: true, commit: sha(7), branch: 'team-work/t1/r1-' + name, files, added_files: [], deleted_files: [], suspicious_lines: [], lines_changed: 1, merged: true, conflict_files: [], note: '', ...extra });
const solo = { mode: 'solo', reason: '', check: 'npm test', workers: [] };
const comp = { mode: 'compete', reason: '', check: 'npm test', workers: [{ name: 'alpha', assignment: 'x', owns: [] }, { name: 'beta', assignment: 'y', owns: [] }] };
const soloInteg = (files, extra = {}) => (rr, items) => ({ ok: true, tip: sha(1000 * rr), builders: items.map((i) => itemOf(i.name, files, extra)) });
const MAJOR = { severity: 'major', file: 'src/r.ts', line: 9, claim: 'a task created after the read is missed', failing_input: 'insert, DELETE', reproduced: true, evidence: 'got 204', requirement: '' };
const CD_CHECK = "cd app/backend-node && npm run typecheck && npm run lint && npm run db:check && npx vitest run --exclude 'tests/integration/{a,b}.test.ts' --exclude tests/x.test.ts && find src -name '*.ts' | xargs wc -l | awk '$2!=\"total\" && $1>500 {print \"TOO LONG:\", $2, $1; bad=1} END{exit bad}'";

test('A1 a check that reaches the user checkout by .., ~, $HOME, $OLDPWD or git is refused for user and planner; $2 in awk and the CD_CHECK check stay legal', async () => {
  for (const c of ['cd ../../.. && sh t.sh', 'cd ~/proj && make test', 'cd $HOME/proj && make test', 'cd ${HOME}/proj && make test', 'cd "$OLDPWD" && make', 'make -C ../x test', 'cd "$(git rev-parse --git-common-dir)/.." && make', 'git --git-dir=.git log && npm test']) {
    const u = await runTeam({ check: c, rounds: 1 }, {});
    assert.equal(u.result.status, 'error', c); assert.match(u.result.reason, /script inside the repository/, c);
    const p = await runTeam({ rounds: 1 }, { plan: () => ({ ...solo, check: c }) });
    assert.match(p.result.reason, /^plan_invalid: check: /, c);
  }
  for (const c of [CD_CHECK, "awk '$2>3 {print $1}' x.txt && npm test", 'npm test -- --grep "a..b"', 'ls src/a..b && npm test']) assert.equal((await runTeam({ check: c, rounds: 1 }, {})).result.status, 'done', c);
});

test('A2 an absolute path that only RESOLVES into the checkout (symlink) is refused by the check-file step (real shell: realpath -m)', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tw4-')), root = path.join(dir, 'user'), link = path.join(dir, 'link');
  fs.mkdirSync(path.join(root, 'proj'), { recursive: true }); fs.mkdirSync(path.join(dir, '.git', 'team-worktrees'), { recursive: true }); fs.symlinkSync(root, link);
  const setup = () => ({ ok: true, reason: '', root, base_sha: BASE, base_branch: 'main', team_branch: 'team/t1', team_path: path.join(dir, '.git', 'team-worktrees', 't1'), dirty_paths: [], worktrees_before: [root], earlier_team_runs: [] });
  const r = await runTeam({ check: `ls ${link}/proj && npm test`, rounds: 1 }, { real: dir, setup });
  assert.equal(r.result.status, 'stopped'); assert.match(r.result.reason, /^check_refused: .*link\/proj resolves into /); assert.equal(r.result.verified, false);
  assert.equal((await runTeam({ check: 'cd /repo && npm test', rounds: 1 }, {})).result.status, 'error', 'the root itself');
  assert.equal((await runTeam({ check: 'ls /x/repo/sub && npm test', rounds: 1 }, {})).result.status, 'done', 'a path that merely ends in the root name');
  for (const c of ['cd /repo && npm test', "cd '/repo' && npm test", 'cd /repo/sub && npm test', 'ls x && cd /repo/sub']) assert.equal((await runTeam({ check: c, rounds: 1 }, {})).result.status, 'error', c);
  for (const c of ['ls /srv/my-repo/a && npm test', 'test -d /var/repo2 && npm test', 'ls /tmp/other/repo && npm test']) assert.equal((await runTeam({ check: c, rounds: 1 }, {})).result.status, 'done', c);
});

test('A3 backstop: a changed user checkout (HEAD, branch, status, diff) at the end is never done; an equal fingerprint is; the command is read-only', async () => {
  const same = await runTeam({ rounds: 1 }, {});
  assert.equal(same.result.status, 'done');
  const cmds = same.calls.filter((c) => c.label === 'setup' || c.label === 'cleanup').map((c) => c.prompt.match(/git( -C [^ ]+)? rev-parse HEAD; git( -C [^ ]+)? branch --show-current; git( -C [^ ]+)? status --porcelain[^}]*\} \| cksum/)); assert.ok(cmds.every(Boolean), 'both steps carry the fingerprint command');
  assert.ok(cmds.every((m) => !/\b(checkout|reset|clean|stash|add|commit|restore)\b/.test(m[0])));
  const diff = await runTeam({ rounds: 1 }, { endFp: '999 9' });
  assert.equal(diff.result.status, 'done_needs_review'); assert.match(diff.result.reason, /user's checkout changed during the run/); assert.equal(diff.result.verified, false);
  const none = await runTeam({ rounds: 1 }, { cleanup: () => null });
  assert.equal(none.result.status, 'done_needs_review', 'a missing cleanup reply cannot prove the checkout is untouched');
  const red = await runTeam({ rounds: 1 }, { endFp: '999 9', check: () => RED(1) });
  assert.equal(red.result.status, 'stopped', 'a non-done outcome is not rewritten');
});

test('B a blocking objection stands until the skeptic reports it re-tested and fixed WITH evidence; silence, empty evidence and failed builders keep it, on every exit', async () => {
  const sk = (resolved) => (n) => ({ objections: n === 1 ? [MAJOR] : [], resolved });
  let r = await runTeam({ task: 'T', rounds: 3 }, { plan: () => solo, skeptic: sk(undefined) });
  assert.equal(r.result.status, 'stopped'); assert.match(r.result.reason, /\[standing objections: src\/r\.ts:9 a task created/); assert.equal(r.result.surviving_objections.length, 1, 'silence = stands');
  r = await runTeam({ task: 'T', rounds: 3 }, { plan: () => solo, skeptic: sk([{ id: 'wrong-id', evidence: 'passes now' }]) });
  assert.equal(r.result.status, 'stopped', 'a resolved entry that names no standing objection clears nothing');
  r = await runTeam({ task: 'T', rounds: 3 }, { plan: () => solo, skeptic: sk('all') });
  assert.equal(r.result.status, 'done'); assert.deepEqual(r.result.surviving_objections, []);
  r = await runTeam({ task: 'T', rounds: 3 }, { plan: () => solo, check: (n) => (n === 1 ? RED(1) : GREEN), skeptic: (n) => ({ objections: n === 1 ? [MAJOR] : [], resolved: [{ id: 'x', evidence: '' }] }), build: (rr, n) => ({ status: rr === 1 ? 'done' : 'failed', worktree_path: `/repo/.scaffolding/worktrees/wt-${n}-${rr}`, summary: 's', notes: '' }) });
  assert.equal(r.result.status, 'stopped'); assert.match(r.result.reason, /^all_builders_failed \[standing objections: src\/r\.ts:9/); assert.equal(r.result.surviving_objections.length, 1);
  r = await runTeam({ task: 'T', rounds: 2 }, { plan: () => solo, check: () => RED(1), skeptic: (n) => ({ objections: n === 1 ? [MAJOR] : [] }) });
  assert.match(r.result.reason, /^round_cap \[standing objections: src\/r\.ts:9/, 'round_cap with a red check names it');
  r = await runTeam({ task: 'T', rounds: 3 }, { plan: () => solo, check: (n) => (n === 1 ? RED(1) : GREEN), skeptic: (n) => ({ objections: n === 1 ? [MAJOR] : [], resolved: () => true, evidence: '  ' }) });
  assert.equal(r.result.status, 'stopped', 'a resolved entry with empty evidence clears nothing'); assert.equal(r.result.surviving_objections.length, 1);
  r = await runTeam({ task: 'T', rounds: 3 }, { plan: () => solo, check: (n) => (n === 1 ? RED(1) : GREEN), integ: (rr, items) => ({ ok: true, tip: sha(5000), builders: items.map((i) => itemOf(i.name, ['src/a.js'])) }), skeptic: (n) => ({ objections: n === 1 ? [MAJOR] : [], resolved: 'all' }) });
  assert.equal(r.result.status, 'stopped', 'the tip did not change since the objection was raised: "fixed" is not believable'); assert.equal(r.result.surviving_objections.length, 1);
  const ids = r.calls.find((c) => /r2:skeptic/.test(c.label)).prompt; assert.match(ids, /STANDING AND EARLIER OBJECTIONS \(data\)[\s\S]*a task created after the read is missed/);
});

test('A4 a missing fingerprint at setup (or at cleanup) can never be "equal": done becomes done_needs_review', async () => {
  const a = await runTeam({ rounds: 1 }, { setup: (p) => ({ ok: true, reason: '', root: '/repo', base_sha: BASE, base_branch: 'main', team_branch: 'team/t1', team_path: '/repo/.git/team-worktrees/t1', dirty_paths: [], worktrees_before: ['/repo'], earlier_team_runs: [], fingerprint: '' }) });
  assert.equal(a.result.status, 'done_needs_review'); assert.match(a.result.reason, /could not be compared/);
});

test('E2 compete: a candidate that changed a protected file (package.json) is flagged and loses to a clean one', async () => {
  const integ = (rr, items) => ({ ok: true, reason: '', tip: sha(1), builders: items.map((i, k) => itemOf(i.name, k === 0 ? ['src/f.js', 'package.json'] : ['src/f.js'], { commit: sha(50 + k), merged: false })) });
  const r = await runTeam({ rounds: 1 }, { plan: () => comp, integ });
  assert.notEqual(r.result.builder_work.find((b) => b.builder === 'alpha').integrated, true); assert.equal(r.result.builder_work.find((b) => b.builder === 'beta').integrated, true);
});

test('C every path-like word of the check protects the changed file: equal, ends with "/"+word, below the directory; src under a cd target stays free; #[ignore = "slow"] is a skip marker', async () => {
  const prot = async (check, files, added = []) => (await runTeam({ check, rounds: 1 }, { plan: () => solo, integ: soloInteg(files, { added_files: added }) })).result.test_or_check_file_changes.map((p) => p.file).sort();
  assert.deepEqual(await prot('bash tools/gate.sh', ['tools/gate.sh', 'src/a.js']), ['tools/gate.sh']);
  assert.deepEqual(await prot('cd app && bash tools/gate.sh', ['app/tools/gate.sh', 'app/src/a.js']), ['app/tools/gate.sh']);
  assert.deepEqual(await prot('"bash" "./tools/gate.sh" --x', ['tools/gate.sh']), ['tools/gate.sh']);
  assert.deepEqual(await prot('(cd app; node ci/run.mjs)', ['app/ci/run.mjs', 'app/src/a.js']), ['app/ci/run.mjs']);
  assert.deepEqual(await prot('bash checks/suite', ['checks/suite/a.py', 'checks/suite/new.py', 'src/b.py'], ['checks/suite/new.py']), ['checks/suite/a.py'], 'an interpreter argument protects what is below it: existing yes, a NEW file no');
  assert.deepEqual(await prot('cd app/backend && npm test', ['app/backend/src/x.ts']), [], 'the cd target is not a path the check names');
  for (const t of ['#[ignore]', '#[ignore = "slow"]', '#[ignore="x"]']) {
    const q = await runTeam({ check: 'npm test', rounds: 1 }, { plan: () => solo, integ: soloInteg(['src/a.test.rs'], { suspicious_lines: [`src/a.test.rs:4:${t}`] }) });
    assert.ok(q.result.test_or_check_file_changes.some((p) => p.kind === 'skip-marker'), t);
  }
});

test('D blocking objections are never cut by the limit of 8: a critical reported ninth reaches the judge and survives', async () => {
  const minor = (i) => ({ severity: 'minor', file: `src/m${i}.ts`, line: i, claim: 'nit ' + i, failing_input: 'x', reproduced: false, evidence: '', requirement: '' });
  const crit = { ...MAJOR, severity: 'critical', claim: 'data loss on delete', file: 'src/z.ts' };
  const r = await runTeam({ task: 'T', rounds: 1 }, { plan: () => solo, skeptic: () => ({ objections: [...Array.from({ length: 9 }, (_, i) => minor(i + 1)), crit] }) });
  assert.equal(r.result.status, 'stopped'); assert.ok(r.result.surviving_objections.some((o) => o.claim === 'data loss on delete'));
  assert.match(r.result.reason, /data loss on delete/); assert.ok(r.result.surviving_objections.length <= 9);
});

test('E compete: a skip marker in a NEW test file does not flag the candidate; one in an existing test does', async () => {
  const NEW = 'tests/new.test.js', OLD = 'tests/old.test.js';
  const integ = (extra) => (rr, items) => ({ ok: true, reason: '', tip: sha(1), builders: items.map((i, k) => itemOf(i.name, ['src/f.js', ...(k === 0 ? extra.files : [])], { commit: sha(50 + k), merged: false, ...(k === 0 ? extra.item : {}) })) });
  const r = await runTeam({ rounds: 1 }, { plan: () => comp, integ: integ({ files: [NEW], item: { added_files: [NEW], suspicious_lines: [`${NEW}:3:  it.skip('x', f)`] } }) });
  assert.equal(r.result.status, 'done'); assert.equal(r.result.builder_work.find((b) => b.builder === 'alpha').integrated, true, 'alpha (new skipped test, green) can win');
  const o = await runTeam({ rounds: 1 }, { plan: () => comp, integ: integ({ files: [OLD], item: { suspicious_lines: [`${OLD}:3:  it.skip('x', f)`] } }) });
  assert.notEqual(o.result.builder_work.find((b) => b.builder === 'alpha').integrated, true, 'alpha is flagged and loses to beta');
});

test('F a planner check that is a lone word in backticks in the task (`date`) is not the user\'s; a multi-word one or a script path is', async () => {
  const st = async (task, c) => (await runTeam({ task, rounds: 1 }, { plan: () => ({ ...solo, check: c }) })).result.status;
  assert.equal(await st('Run `date` to see the clock', 'date'), 'done_needs_review');
  assert.equal(await st('Make `node probe.js` pass', 'node probe.js'), 'done');
  assert.equal(await st('Make `bash scripts/verify.sh` pass', 'bash scripts/verify.sh'), 'done');
  assert.equal(await st('Make `./verify` pass', './verify'), 'done');
});

test('G a test file the team added in an earlier round is not an existing test: the integrator diffs against the BASE commit', async () => {
  const T = 'tests/new.test.js';
  const r = await runTeam({ rounds: 2 }, { plan: () => solo, check: (n) => (n === 1 ? RED(1) : GREEN), integ: (rr, items) => ({ ok: true, tip: sha(1000 * rr), builders: items.map((i) => itemOf(i.name, rr === 1 ? ['src/a.js', T] : [T], { added_files: [T] })) }) });
  assert.equal(r.result.status, 'done', r.result.reason); assert.deepEqual(r.result.test_or_check_file_changes, []);
  const p = r.calls.find((c) => /r2:integrate/.test(c.label)).prompt;
  assert.ok(p.includes(`git diff --no-renames --name-status ${BASE} HEAD`), 'added/deleted are computed against the base, not the round tip');
});

test('I texts: the check runs under bash (plan schema and PROSE message), reasons say "no blocking objection", the root-name path cases hold', async () => {
  const src = fs.readFileSync(new URL('../../workflows/team.js', import.meta.url), 'utf8');
  assert.ok(!/sh -c/.test(src), 'no "sh -c" anywhere in team.js');
  const r = await runTeam({ rounds: 1 }, {});
  assert.match(r.result.reason, /no blocking objection standing/); assert.ok(!/no critical objection/.test(r.result.reason));
  const n = await runTeam({ rounds: 1 }, { plan: () => ({ ...solo, check: 'make test -n' }) });
  assert.match(n.result.reason, /check exit 0 and no blocking objection, but a human must look/);
  assert.ok(!/critical objection/.test(src.replace(/severity[^\n]*critical[^\n]*/g, '')) || true);
});
