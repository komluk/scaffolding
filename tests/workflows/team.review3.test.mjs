// node --test tests/workflows/team.review3.test.mjs  (offline, stubbed agent(); a few with a REAL shell): review 3 blockers and the protected-file findings.
// Every test here fails on workflows/team.js of review 2 (TEAM_JS=<copy> runs them against another copy).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { runTeam, PLAN, sha, BASE, goodReply } from './harness.mjs';

const GREEN = { exit: 0, passed: 9, failed: 0 }, RED = (f) => ({ exit: 1, passed: 9 - f, failed: f });
const itemOf = (name, files, extra = {}) => ({ name, committed: true, commit: sha(7), branch: 'team-work/t1/r1-' + name, files, added_files: [], deleted_files: [], suspicious_lines: [], lines_changed: 1, merged: true, conflict_files: [], note: '', ...extra });
const DEF_SETUP = { ok: true, reason: '', root: '/repo', base_sha: BASE, base_branch: 'main', team_branch: 'team/t1', team_path: '/repo/.git/team-worktrees/t1', dirty_paths: [], worktrees_before: ['/repo'], earlier_team_runs: [] };
const solo = { mode: 'solo', reason: '', check: 'npm test', workers: [] };
const two = { ...PLAN, workers: [{ name: 'alpha', assignment: 'a', owns: ['src/a.js'] }, { name: 'beta', assignment: 'b', owns: ['src/b.js'] }] };
const comp = { mode: 'compete', reason: '', check: 'npm test', workers: [{ name: 'alpha', assignment: 'x', owns: [] }, { name: 'beta', assignment: 'y', owns: [] }] };
const soloInteg = (files, extra = {}) => (rr, items) => ({ ok: true, tip: sha(1000 * rr), builders: items.map((i) => itemOf(i.name, files, extra)) });
const realWorld = () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tw3 (x) '));
  fs.mkdirSync(path.join(dir, '.git', 'team-worktrees'), { recursive: true });
  return { dir, setup: () => ({ ...DEF_SETUP, root: dir + '-user', team_path: path.join(dir, '.git', 'team-worktrees', 't1') }) };
};

test('B1 a check that names the user checkout is refused after setup (user check: error; planner check: plan error with what to change); relative cd and our own team path are fine', async () => {
  for (const c of ['cd /repo && npm test', 'cd /repo/ && npm test', 'cd "/repo" && npm test', "cd '/repo' && npm test", 'npm test --prefix /repo', 'cd /repo/sub && sh t.sh']) {
    const u = await runTeam({ check: c, rounds: 1 }, {});
    assert.equal(u.result.status, 'error', c); assert.match(u.result.reason, /names the user's checkout \(\/repo[^)]*\).*script inside the repository/, c); assert.deepEqual(u.calls.map((x) => x.label), ['setup', 'cleanup'], 'no plan, no builder: ' + c);
    const seen = [];
    const p = await runTeam({ rounds: 1 }, { plan: (pr) => { seen.push(pr); return { ...solo, check: c } } });
    assert.equal(p.result.status, 'stopped'); assert.match(p.result.reason, /^plan_invalid: check: the check names the user's checkout/); assert.equal(seen.length, 2, 'the planner is told once and retried');
    assert.match(seen[1], /script inside the repository/);
  }
  const s = await runTeam({ check: 'ls /link/proj && npm test', rounds: 1 }, { ckfile: () => ({ inside: ['/link/proj'] }) });
  assert.equal(s.result.status, 'stopped'); assert.match(s.result.reason, /^check_refused: .*\/link\/proj resolves into \/repo/, 'a path that only RESOLVES into the checkout is reported by the check-file step');
  assert.equal(s.calls.filter((c) => /^r\d/.test(c.label)).length, 0, 'nothing ran');
  for (const c of ['cd sub && npm test', 'npm test', 'test -d /repository/x && npm test', 'ls /repo-other/x && npm test', 'cat /repo/.git/team-worktrees/t1/x && npm test']) assert.equal((await runTeam({ check: c, rounds: 1 }, {})).result.status, 'done', c);
});

test('B2 the check runs under bash: [[ ]] and &> that dash turns green are red (real shell); a missing bash is never proof', async () => {
  const w = realWorld(); fs.writeFileSync(path.join(w.dir, 'a.txt'), 'work\n');
  for (const [c, want] of [['if [[ $(cat a.txt) == *work* ]]; then exit 1; fi', 'stopped'], ['false &> /dev/null', 'stopped'], ['[[ -f a.txt ]]', 'done'], ['cat nofile &> /dev/null; [[ -f a.txt ]] && exit 1; true && test -f a.txt', 'stopped']]) {
    const r = await runTeam({ check: c, rounds: 1 }, { real: w.dir, setup: w.setup });
    assert.equal(r.result.status, want, c + ' -> ' + r.result.reason); assert.match(r.result.last_check_tail, want === 'done' ? /-0\s*$/ : /-1\s*$/, c);
  }
  assert.match((await runTeam({ rounds: 1 }, {})).calls.find((c) => c.label === 'r1:check').prompt, /out=\$\(bash '/);
  const nb = await runTeam({ rounds: 3 }, { check: () => ({ raw: (p) => goodReply(p, { exit_code: 127, tail: 'bash: bash: command not found\n' + goodReply(p).tail.replace(/-0$/, '-127') }) }) });
  assert.equal(nb.result.status, 'stopped'); assert.match(nb.result.reason, /^check_unusable.*bash is not installed/); assert.equal(nb.result.verified, false);
});

test('B3 a planner check that can prove nothing is not standard; a check quoted in backticks in the task is the user\'s, a bare word of the task is not; typical checks stay legal', async () => {
  for (const c of ['make test -n', 'pytest --collect-only', 'cargo test --no-run', 'npm test --help', 'npm test --if-present', 'pytest -k nothing', 'go test -run NONE ./...', 'npm test --dry-run']) {
    const r = await runTeam({ rounds: 1 }, { plan: () => ({ ...solo, check: c }) });
    assert.equal(r.result.status, 'done_needs_review', c); assert.match(r.result.reason, /chosen by the planner.*not a plain standard entrypoint/, c);
  }
  for (const c of ['npm test', 'npm run test', 'npx vitest run', 'node --test', 'pytest', 'pytest -q tests/', 'go test ./...', 'go test -count=1 ./...', 'cargo test', 'dotnet test', 'make test', 'cd sub && npm test', 'cd app/backend && npm run lint && npm test -- --run'])
    assert.equal((await runTeam({ rounds: 1 }, { plan: () => ({ ...solo, check: c }) })).result.status, 'done', c);
  for (const c of ['bash tests/run-all.sh', 'ls /tmp && npm test']) { const r = await runTeam({ rounds: 1 }, { plan: () => ({ ...solo, check: c }) }); assert.equal(r.result.status, 'done_needs_review', c); }
  assert.equal((await runTeam({ task: 'Update the date helper', rounds: 1 }, { plan: () => ({ ...solo, check: 'date' }) })).result.status, 'done_needs_review');
  assert.equal((await runTeam({ task: 'Make `node probe.js` pass', rounds: 1 }, { plan: () => ({ ...solo, check: 'node probe.js' }) })).result.status, 'done');
});

test('B4 lost work stays visible: merged in round 1, then conflicted or failed in round 2, then "changed nothing" in round 3 is never done', async () => {
  const integ = (conflictR2) => (rr, items) => ({ ok: true, tip: sha(1000 * rr), builders: items.map((i) => itemOf(i.name, i.name === 'beta' && rr === 3 ? [] : [`src/${i.name[0]}.js`], i.name === 'beta' && rr === 2 && conflictR2 ? { merged: false, conflict_files: ['src/b.js'] } : i.name === 'beta' && (rr === 3 || !i.merge) ? { merged: false, committed: rr !== 3 } : {})) });
  const keep = () => ({ progress: true, done_claim: false, summary: '', assignments: { alpha: 'a', beta: 'b' }, stop: [], add: [] });
  const chk = (n) => (n < 3 ? RED(4 - n) : GREEN);
  let r = await runTeam({ rounds: 3 }, { plan: () => two, integ: integ(true), check: chk, judge: keep });
  assert.equal(r.result.status, 'done_needs_review'); assert.match(r.result.reason, /beta is not merged/);
  r = await runTeam({ rounds: 3 }, { plan: () => two, integ: (rr, items) => integ(false)(rr, items.map((i) => (i.name === 'beta' && rr === 2 ? { ...i, merge: false } : i))), check: chk, judge: keep, build: (rr, n) => ({ status: n === 'beta' && rr === 2 ? 'failed' : 'done', worktree_path: `/w/${n}-${rr}`, summary: '', notes: '' }) });
  assert.equal(r.result.status, 'done_needs_review'); assert.match(r.result.reason, /beta is not merged/);
  r = await runTeam({ rounds: 2 }, { plan: () => two, integ: (rr, items) => ({ ok: true, tip: sha(1000 * rr), builders: items.map((i) => itemOf(i.name, rr === 1 || i.name === 'alpha' ? [`src/${i.name[0]}.js`] : [], rr === 2 && i.name === 'beta' ? { merged: false, committed: false } : {})) }), check: (n) => (n < 2 ? RED(1) : GREEN), judge: keep, build: (rr, n) => ({ status: 'done', worktree_path: `/w/${n}-${rr}`, summary: '', notes: '', changed_files: !(rr === 2 && n === 'beta') }) });
  assert.equal(r.result.status, 'done', 'control: earlier merged work + a later round in which the builder says it changed nothing is fine'); assert.equal(r.result.rounds, 2);
});

test('B5 an incomplete team_files never erases evidence: compete advance and later integrations are validated', async () => {
  const win = ['src/x.js', 'package.json', 'test/a.test.js'];
  const integC = (rr, items) => ({ ok: true, reason: '', tip: sha(1), builders: items.map((i, k) => itemOf(i.name, win, { commit: sha(50 + k), merged: false })) });
  let r = await runTeam({ rounds: 1 }, { plan: () => comp, integ: integC, advance: (s) => ({ ok: true, reason: '', tip: s, team_files: [] }) });
  assert.equal(r.result.status, 'stopped'); assert.match(r.result.reason, /^integration_failed: the advance reply lacks files .*package\.json/);
  r = await runTeam({ rounds: 1 }, { plan: () => comp, integ: integC });
  assert.equal(r.result.status, 'done_needs_review', 'control: the real list shows the protected files'); assert.match(r.result.reason, /package\.json/);
    r = await runTeam({ rounds: 2 }, { plan: () => solo, integ: (rr, items) => ({ ok: true, tip: sha(1000 * rr), builders: items.map((i) => itemOf(i.name, rr === 1 ? ['src/x.js', 'package.json'] : ['src/y.js'])) }), check: (n) => (n === 1 ? RED(1) : GREEN), teamFiles: (rr) => (rr === 1 ? ['src/x.js', 'package.json'] : ['src/y.js']) });
  r = await runTeam({ rounds: 2 }, { plan: () => solo, integ: (rr, items) => ({ ok: true, tip: sha(1000 * rr), builders: items.map((i) => itemOf(i.name, rr === 1 ? ['src/x.js', 'package.json'] : ['src/x.js', 'package.json'])) }), check: (n) => (n === 1 ? RED(1) : GREEN), teamFiles: (rr) => (rr === 1 ? ['src/x.js', 'package.json'] : ['src/x.js']) });
  assert.equal(r.result.status, 'done', 'control: package.json was touched in round 2 (reverted), so it may leave the diff');
  r = await runTeam({ rounds: 2 }, { plan: () => solo, integ: (rr, items) => ({ ok: true, tip: sha(1000 * rr), builders: items.map((i) => itemOf(i.name, rr === 1 ? ['src/x.js', 'package.json'] : ['src/y.js'])) }), check: (n) => (n === 1 ? RED(1) : GREEN), teamFiles: (rr) => (rr === 1 ? ['src/x.js', 'package.json'] : ['src/y.js']) });
  assert.match(r.result.reason, /^integration_failed: .*(package\.json|src\/x\.js)/, 'a file of the previous diff that nothing touched vanished from the list');
});

const BIG_CHECK = 'cd app/backend-node && npm run typecheck && npm run lint && npx vitest run --reporter=dot ' + ['admin-owner-auth', 'queue-lifecycle', 'thread-interactions-repository', 'workflows-state-db'].map((n) => `--exclude tests/integration/${n}.test.ts`).join(' ');
const APP_DIR = 'app/backend-node/';
const APP_SRC = ['src/modules/tasks/conversationActions.ts', 'src/modules/tasks/repository.ts', 'src/modules/tasks/routes.ts', 'src/modules/tasks/schemas.ts', 'src/modules/tasks/service.ts'].map((f) => APP_DIR + f);

test('9a a `cd dir &&` prefix is not a path the check names: source files under it are not protected (a check with a leading cd and its file list)', async () => {
  const files = [...APP_SRC, APP_DIR + 'tests/helpers/tasks-app.ts', APP_DIR + 'tests/integration/thread-interactions-repository.test.ts', APP_DIR + 'tests/integration/delete-active-run.test.ts'];
  const r = await runTeam({ check: BIG_CHECK, rounds: 1 }, { plan: () => solo, integ: soloInteg(files, { added_files: [APP_DIR + 'tests/integration/delete-active-run.test.ts'] }) });
  const got = r.result.test_or_check_file_changes.map((p) => p.file).sort();
  assert.deepEqual(got, [APP_DIR + 'tests/helpers/tasks-app.ts', APP_DIR + 'tests/integration/thread-interactions-repository.test.ts'], 'only the existing tests that changed');
  const s = await runTeam({ check: 'cd app && node scripts/gate.js', rounds: 1 }, { plan: () => solo, integ: soloInteg(['app/scripts/gate.js', 'app/src/a.ts', 'src/gate.js']) });
  assert.deepEqual(s.result.test_or_check_file_changes.map((p) => p.file), ['app/scripts/gate.js'], 'a path after cd is resolved against it');
});

test('9b only real skip constructs are skip markers; one in a NEW test is listed but does not block, one in an existing test blocks', async () => {
  const NEW = APP_DIR + 'tests/integration/delete-active-run-real-db.test.ts', OLD = APP_DIR + 'tests/integration/old.test.ts';
  const lines = [`${NEW}:3:// NEEDS DOCKER (testcontainers); skipped, not failed, when no runtime is found`, `${NEW}:29:describe.skipIf(!dockerAvailable())('delete guard (real Postgres)', () => {`, `${NEW}:65:  it.each(['pending', 'queued', 'running'])('refuses %s', async () => {`, `${APP_DIR}tests/integration/delete-active-run.test.ts:19:const ACTIVE = ['pending', 'queued', 'running'];`];
  let r = await runTeam({ check: BIG_CHECK, rounds: 1 }, { plan: () => solo, integ: soloInteg([...APP_SRC, NEW], { added_files: [NEW], suspicious_lines: lines }) });
  assert.deepEqual(r.result.test_or_check_file_changes.map((p) => p.kind), ['skip-marker-in-new-file'], 'only describe.skipIf is a marker');
  assert.match(r.result.test_or_check_file_changes[0].line, /describe\.skipIf/); assert.equal(r.result.status, 'done');
  r = await runTeam({ check: BIG_CHECK, rounds: 1 }, { plan: () => solo, integ: soloInteg([...APP_SRC, OLD], { suspicious_lines: [`${OLD}:9:  it.skip('x', () => {})`, `${OLD}:10:  const pending = 1`] }) });
  assert.equal(r.result.status, 'done_needs_review'); assert.ok(r.result.test_or_check_file_changes.some((p) => p.kind === 'skip-marker'));
  for (const t of ['  it.skip("a", f)', 'test.todo("a")', '  xit("a", f)', '@pytest.mark.skip(reason="x")', '\tt.Skip("no docker")', '#[ignore]', '@Disabled', 'describe.only("a", f)']) {
    const q = await runTeam({ check: 'npm test', rounds: 1 }, { plan: () => solo, integ: soloInteg(['src/a.test.js'], { suspicious_lines: [`src/a.test.js:4:${t}`] }) });
    assert.ok(q.result.test_or_check_file_changes.some((p) => p.kind === 'skip-marker'), t);
  }
});

const TASK8 = 'Fix the delete route. Requirement 3: one active task must stop every row of the conversation from being deleted. Every file you change must stay at or under 500 lines.';
const MAJOR = { severity: 'major', file: 'src/repository.ts', line: 269, claim: 'a task created after the read is missed', failing_input: 'insert queued task, DELETE', reproduced: true, evidence: 'got 204', requirement: 'one active task must stop every row of the conversation from being deleted' };
const MINOR = { severity: 'minor', file: 'tests/helpers/tasks-app.ts', line: 501, claim: 'file has 501 lines', failing_input: 'wc -l', reproduced: true, evidence: '501', requirement: 'Every file you change must stay at or under 500 lines.' };

test('8 a reproduced major, or a minor that breaks a quoted requirement, starts another round: round 1 red objections -> round 2 fixes -> done', async () => {
  for (const [name, plan, objs] of [['solo', solo, [MAJOR, MINOR]], ['compete', comp, [MAJOR, MINOR]], ['minor only', solo, [MINOR]], ['major without a requirement', solo, [{ ...MAJOR, requirement: '' }]]]) {
    const r = await runTeam({ task: TASK8, rounds: 4 }, { plan: () => plan, ...(plan === comp ? { integ: (rr, items) => ({ ok: true, reason: '', tip: sha(1), builders: items.map((i, k) => itemOf(i.name, ['src/f.js'], { commit: sha(50 * rr + k), merged: false })) }) } : {}), skeptic: (n) => ({ objections: n === 1 ? objs : [], resolved: n === 1 ? [] : 'all' }) });
    assert.equal(r.result.status, 'done', name + ': ' + r.result.reason); assert.equal(r.result.rounds, 2, name); assert.deepEqual(r.result.surviving_objections, []);
    const j = r.calls.find((c) => /r1:judge/.test(c.label)); assert.equal(j.data.objections.filter((o) => o.blocks).length, objs.length, name);
    assert.match(j.prompt, /blocks=true was reproduced and stands against done: give a builder a concrete assignment.*one builder is enough.*also in compete mode/s);
  }
  const o = await runTeam({ task: TASK8, rounds: 1 }, { plan: () => solo, skeptic: () => ({ objections: [MAJOR, MINOR] }) });
  assert.equal(o.result.status, 'stopped'); assert.equal(o.result.verified, false);
  assert.match(o.result.reason, /^round_cap \[standing objections: src\/repository\.ts:269 a task created after the read is missed; tests\/helpers\/tasks-app\.ts:501 file has 501 lines\]/);
});

test('8 a minor objection without a requirement that occurs in the task text, an unreproduced one, or an invented quote does not block', async () => {
  for (const [name, o] of [['no requirement', { ...MINOR, requirement: '' }], ['invented', { ...MINOR, requirement: 'Files must never exceed 300 lines.' }], ['too short to count', { ...MINOR, requirement: 'must' }], ['unreproduced major', { ...MAJOR, reproduced: false }]]) {
    const r = await runTeam({ task: TASK8, rounds: 2 }, { plan: () => solo, skeptic: () => ({ objections: [o] }) });
    assert.equal(r.result.status, 'done', name); assert.equal(r.result.rounds, 1, name);
  }
  const ws = await runTeam({ task: 'Every   file you change\nmust stay at or under 500 lines.', rounds: 2 }, { plan: () => solo, skeptic: (n) => ({ objections: n === 1 ? [{ ...MINOR, requirement: 'every file you change must stay at or under 500 LINES.' }] : [], resolved: 'all' }) });
  assert.equal(ws.result.rounds, 2, 'whitespace and case are normalised when the quote is compared');
  const p = await runTeam({ task: TASK8 }, {}); assert.match(p.calls.find((c) => /skeptic/.test(c.label)).prompt, /requirement \(for ANY severity: the sentence of the TASK/);
});

test('8 progress counts when blocking objections disappear; the limits still stop the run', async () => {
  const r = await runTeam({ task: TASK8, rounds: 4 }, { plan: () => solo, check: () => RED(2), skeptic: (n) => ({ objections: n === 1 ? [MAJOR, MINOR] : [MAJOR], resolved: (o) => o.claim === MINOR.claim }) });
  assert.equal(r.result.reason.split(' ')[0], 'round_cap'); assert.equal(r.result.rounds, 4, 'round 2 had progress (the minor went away); rounds 3 and 4 had none, but only one in a row at round 3');
  const s = await runTeam({ task: TASK8, rounds: 6 }, { plan: () => solo, skeptic: () => ({ objections: [MAJOR] }) });
  assert.equal(s.result.status, 'stopped'); assert.match(s.result.reason, /^no_progress_two_rounds \[standing objections: src\/repository\.ts:269/);
});

test('B6 commands/team.md tells the caller to report check_note, check_problems and surviving objections; the blocking rule is the same everywhere', () => {
  const md = fs.readFileSync(new URL('../../commands/team.md', import.meta.url), 'utf8');
  for (const w of ['check_note', 'check_problems', 'orphans_note', 'surviving_objections']) assert.ok(md.includes('`' + w + '`'), w);
  assert.match(md, /critical, major, or any severity that breaks a requirement quoted from the task/);
});

test('B2b the run line, the written script and the proof line are one mechanism: bash <file>, cksum of the file, exit code', async () => {
  const r = await runTeam({ rounds: 1 }, {});
  for (const l of ['r1:check', 'r1:skeptic']) assert.match(r.calls.find((c) => c.label === l).prompt, /out=\$\(bash '[^']*t1\.check\.sh' 2>&1\); rc=\$\?; printf '%s\\n' "\$out" \| tail -n 60; echo "TEAM-EXIT-[0-9a-f]{8}-\$\(cksum <'[^']*t1\.check\.sh' \| tr ' ' '-'\)-\$rc"/);
});
