// node --test tests/workflows/team.review.test.mjs  (offline, stubbed agent()): the review fixes; each test fails on the previous team.js
import test from 'node:test';
import assert from 'node:assert/strict';
import { runTeam, PLAN, sha, BASE, goodReply } from './harness.mjs';

const GREEN = { exit: 0, passed: 9, failed: 0 }, RED = (f) => ({ exit: 1, passed: 9 - f, failed: f });
const crit = { severity: 'critical', file: 'src/a.js', line: 3, claim: 'wrong', failing_input: 'add(1,2)', reproduced: true, evidence: 'got 4' };
const itemOf = (name, files, extra = {}) => ({ name, committed: true, commit: sha(7), branch: 'team-work/t1/r1-' + name, files, added_files: [], deleted_files: [], suspicious_lines: [], lines_changed: 1, merged: true, conflict_files: [], note: '', ...extra });
const DEF_SETUP = { ok: true, reason: '', root: '/repo', base_sha: BASE, base_branch: 'main', team_branch: 'team/t1', team_path: '/repo/.git/team-worktrees/t1', dirty_paths: [], worktrees_before: ['/repo'], earlier_team_runs: [] };

const solo = { mode: 'solo', reason: '', check: 'npm test', workers: [] };
const splitInteg = (files, extra = {}) => (r, items) => ({ ok: true, reason: '', tip: sha(1000 * r), builders: items.map((i) => itemOf(i.name, files[i.name] || [`src/${i.name === 'gamma' ? 'g' : i.name[0]}.js`], { ...(extra[i.name] || {}), merged: i.merge && !(extra[i.name] || {}).conflict_files }))});

test('1 cleanup and the integrator exclude only what the plugin creates; cleanup looks at the unfiltered status', async () => {
  const { calls } = await runTeam({}, {});
  const cl = calls.find((c) => c.label === 'cleanup').prompt, ig = calls.find((c) => /integrate/.test(c.label)).prompt;
  assert.doesNotMatch(cl + ig, /exclude\)\.claude'/, '.claude as a whole is never excluded (it holds user work such as settings and commands)');
  assert.doesNotMatch(ig, /exclude\)\.scaffolding'/, '.scaffolding as a whole is never excluded from what a builder commits');
  assert.match(ig, /exclude\)\.scaffolding\/conversations/); assert.match(ig, /exclude\)\.claude\/worktrees/);
  assert.match(cl, /status --porcelain -- \. ':\(exclude\)\.scaffolding\/conversations'/); assert.match(cl, /--ignored/); assert.match(cl, /an ignored file a builder created is work/);
});

test('2 done needs integrated work: all-conflict, no change, a failed or null builder and a deferred builder are never done', async () => {
  const r = async (scn, why) => { const x = await runTeam({ rounds: 1 }, scn); assert.notEqual(x.result.status, 'done', why); return x; };
  let x = await r({ integ: splitInteg({}, { alpha: { conflict_files: ['src/a.js'] }, beta: { conflict_files: ['src/b.js'] }, gamma: { conflict_files: ['src/g.js'] } }) }, 'all conflicts');
  assert.match(x.result.reason, /not merged/);
  x = await r({ integ: (rr, items) => ({ ok: true, tip: BASE, builders: items.map((i) => itemOf(i.name, [], { merged: false, committed: false })) }) }, 'tip still at the base');
  assert.match(x.result.reason, /base commit/);
  await r({ build: (rr, n) => (n === 'beta' ? null : { status: 'done', worktree_path: `/w/${n}`, summary: '', notes: '' }) }, 'one builder returned null');
  x = await r({ build: (rr, n) => ({ status: n === 'beta' ? 'failed' : 'done', worktree_path: `/w/${n}`, summary: '', notes: '' }) }, 'one builder failed');
  assert.match(x.result.reason, /beta ended failed/);
  const plan = { ...PLAN, workers: [{ name: 'alpha', assignment: 'a', owns: ['src/*.js'] }, { name: 'beta', assignment: 'b', owns: ['src/b.js'] }] };
  x = await r({ plan: () => plan }, 'a deferred builder never ran'); assert.match(x.result.reason, /beta is deferred/);
  assert.equal((await runTeam({ rounds: 1 }, {})).result.status, 'done', 'control: all merged is done');
});

test('3/9 the check runs as a script file whose cksum is proven: a quote in the check is fine; a changed script (|| true) is caught', async () => {
  const ok = await runTeam({ check: "echo it's ok && npm test", rounds: 1 }, { check: () => ({ raw: (p) => goodReply(p) }) });
  assert.equal(ok.result.status, 'done', 'a quote in the check must not make it unpassable');
  // the setup step wrote a DIFFERENT script (npm test || true): its cksum does not match what the code computed -> stop, nothing runs
  const bad = await runTeam({ check: 'npm test', rounds: 1 }, { ckfile: (content) => ({ written: content + ' || true' }) });
  assert.equal(bad.result.status, 'stopped'); assert.match(bad.result.reason, /^check_file_unverified/); assert.equal(bad.calls.filter((c) => /^r\d:/.test(c.label)).length, 0);
  // a builder/checker ran a script that is no longer the written one: the cksum in the proof line differs
  const mid = await runTeam({ check: 'npm test', rounds: 1 }, { check: () => ({ raw: (p) => goodReply(p, { tail: goodReply(p).tail.replace(/TEAM-EXIT-([0-9a-f]{8})-\d+-\d+-0/, 'TEAM-EXIT-$1-1-2-0') }) }) });
  assert.notEqual(mid.result.status, 'done'); assert.ok(mid.result.check_problems.some((p) => /ran a different script/.test(p)), 'the result says why, per candidate');
});

test('4a protected files: files named by the check, tsconfig, eslint/vite/vitest/jest configs (added too), conftest.py, *Test.java, test/verify scripts', async () => {
  const files = ['scripts/ci-check.sh', 'tsconfig.json', 'vitest.config.ts', '.eslintrc.json', 'conftest.py', 'src/FooTest.java', 'verify.sh', 'tools/gate.js', 'src/ok.js'];
  const r = await runTeam({ check: 'node tools/gate.js', rounds: 1 }, { plan: () => solo, integ: (rr, items) => ({ ok: true, tip: sha(1000), builders: items.map((i) => itemOf(i.name, files, { added_files: ['vitest.config.ts', 'tsconfig.json'] })) }) });
  const got = r.result.test_or_check_file_changes.map((p) => p.file);
  for (const f of files.filter((f) => f !== 'src/ok.js')) assert.ok(got.includes(f), f + ' is protected');
  assert.ok(!got.includes('src/ok.js'));
  assert.equal(r.result.test_or_check_file_changes.find((p) => p.file === 'vitest.config.ts').kind, 'added');
});

test('4b done_needs_review: protected files changed without the task asking for it, or a check chosen by the planner', async () => {
  const withTest = (f) => (rr, items) => ({ ok: true, tip: sha(1000), builders: items.map((i) => itemOf(i.name, ['src/x.js', f])) });
  let r = await runTeam({ rounds: 1 }, { plan: () => solo, integ: withTest('test/x.test.js') });
  assert.equal(r.result.status, 'done_needs_review'); assert.equal(r.result.verified, false); assert.match(r.result.reason, /test\/x\.test\.js/);
  r = await runTeam({ task: 'Fix the bug and update test/x.test.js to cover it', id: 't1', rounds: 1 }, { plan: () => solo, integ: withTest('test/x.test.js') });
  assert.equal(r.result.status, 'done_needs_review', 'a task that names the file does not exempt it: any protected change is reviewed');
  r = await runTeam({ rounds: 1 }, { plan: () => ({ ...solo, check: 'node probe.js' }) });
  assert.equal(r.result.status, 'done_needs_review'); assert.match(r.result.reason, /chosen by the planner/);
  r = await runTeam({ rounds: 1, check: 'node probe.js' }, { plan: () => solo });
  assert.equal(r.result.status, 'done', 'a check given by the user is trusted');
  r = await runTeam({ rounds: 1 }, { plan: () => ({ ...solo, check: 'make test' }) });
  assert.equal(r.result.status, 'done', 'a standard repo entrypoint is not a planner invention');
});

test('4c a trivially true check from the PLANNER is not a check (the run is unverified); "unchanged" is judged against the base commit', async () => {
  for (const c of ['true', ':', 'exit 0', 'echo ok', 'npm test || true', 'npm test; exit 0']) {
    const r = await runTeam({}, { plan: () => ({ ...solo, check: c }) });
    assert.equal(r.result.check, null, c); assert.equal(r.result.verified, false, c); assert.match(r.result.reason, /unverified/);
  }
  const { calls } = await runTeam({}, {});
  assert.match(calls.find((c) => /skeptic/.test(c.label)).prompt, /unchanged, always diff against 0{39}1/);
});

test('10 out-of-scope violations are kept per file AND builder: the owner editing the file does not erase another builder\'s violation', async () => {
  const r = await runTeam({ rounds: 1 }, { integ: splitInteg({ alpha: ['src/a.js', 'src/b.js'], beta: ['src/b.js'] }), teamFiles: () => ['src/a.js', 'src/b.js', 'src/g.js'] });
  assert.notEqual(r.result.status, 'done'); assert.deepEqual(r.result.out_of_scope_files_unresolved, { 'src/b.js': ['alpha'] });
});

test('11 a critical reproduced objection with line 0 or no file still blocks done', async () => {
  for (const o of [{ ...crit, line: 0 }, { ...crit, file: '' }, { ...crit, failing_input: '' }]) {
    const r = await runTeam({ rounds: 1 }, { skeptic: () => ({ objections: [o] }) });
    assert.equal(r.result.status, 'stopped'); assert.equal(r.result.surviving_objections.length, 1);
  }
});

test('12 new dependencies: checker and skeptic install them in their own worktree when package.json or a lockfile changed', async () => {
  const dep = (f) => (rr, items) => ({ ok: true, tip: sha(1000), builders: items.map((i) => itemOf(i.name, ['src/x.js', f])) });
  for (const f of ['package.json', 'pnpm-lock.yaml', 'sub/package-lock.json']) {
    const { calls } = await runTeam({ rounds: 1 }, { plan: () => solo, integ: dep(f) });
    for (const l of ['r1:check', 'r1:skeptic']) { const p = calls.find((c) => c.label === l).prompt; assert.match(p, /DEPENDENCIES CHANGED/, f + l); assert.ok(p.indexOf('DEPENDENCIES CHANGED') > p.indexOf('git checkout --detach') && p.indexOf('DEPENDENCIES CHANGED') < p.indexOf('TEAM-EXIT'), 'between the move and the check'); }
  }
  const { calls } = await runTeam({ rounds: 1 }, { plan: () => solo });
  assert.ok(calls.every((c) => !/DEPENDENCIES CHANGED/.test(c.prompt)));
});

test('13 notices reach the judge (the array is copied before it is cleared); they are not repeated in the next round', async () => {
  const plan = { ...PLAN, workers: [{ name: 'alpha', assignment: 'a', owns: ['src/*.js'] }, { name: 'beta', assignment: 'b', owns: ['src/b.js'] }] };
  const { calls } = await runTeam({ rounds: 3 }, { plan: () => plan, check: (n) => ({ exit: 1, passed: n, failed: 9 - n }), judge: () => ({ progress: true, done_claim: false, summary: '', assignments: { beta: 'x' }, stop: [], add: [] }) });
  const js = calls.filter((c) => /judge/.test(c.label));
  assert.ok(js[0].data.notices.some((n) => /beta deferred/.test(n)), 'deferral notice present');
  assert.ok(!js[1].data.notices.some((n) => /beta deferred/.test(n)));
});

test('14 a judge assignment reactivates a stopped builder (not in the same round it was stopped)', async () => {
  const { calls } = await runTeam({ rounds: 3 }, { check: (n) => (n < 3 ? { exit: 1, passed: n, failed: 20 - n } : GREEN), judge: (r) => ({ progress: true, done_claim: false, summary: '', assignments: r === 2 ? { gamma: 'come back' } : { alpha: 'a' }, stop: r === 1 ? ['gamma'] : [], add: [] }) });
  assert.equal(calls.filter((c) => c.label === 'r2:gamma').length, 0); assert.equal(calls.filter((c) => c.label === 'r3:gamma').length, 1);
  assert.ok(calls.find((c) => c.label === 'r3:gamma').prompt.includes('come back'));
});

test('15 progress also counts fewer or different standing critical objections', async () => {
  const a = { ...crit, claim: 'bug A' }, b = { ...crit, claim: 'bug B', line: 9 };
  const r = await runTeam({ rounds: 4 }, { check: () => RED(2), skeptic: (n) => ({ objections: n === 1 ? [a, b] : [a], resolved: (o) => o.claim === 'bug B' }) });
  assert.match(r.result.reason, /^round_cap \[standing objections: src\/a\.js:3 bug A\]/); assert.equal(r.result.rounds, 4, 'round 2 had progress (B was reported fixed), rounds 3 and 4 had none, but only one in a row at round 3');
});

test('16 worktrees are compared by path (before vs after); earlier team runs are reported, never touched', async () => {
  const { result, calls } = await runTeam({}, {
    setup: (p) => ({ ...DEF_SETUP, worktrees_before: ['/repo', '/repo/.scaffolding/worktrees/old'], earlier_team_runs: ['team/old1', '.git/team-worktrees/old1'] }),
    cleanup: (entries) => ({ entries: entries.map((e) => ({ path: e.path, removed: true, reason: 'ok' })), worktrees_after: ['/repo', '/repo/.scaffolding/worktrees/old', '/repo/.scaffolding/worktrees/stray-x', '/repo/.scaffolding/worktrees/wt-alpha-1'] }) });
  assert.deepEqual(result.other_worktrees_to_review, ['/repo/.scaffolding/worktrees/stray-x'], 'not the old one (was there before), not a known builder worktree');
  assert.deepEqual(result.earlier_team_runs, ['team/old1', '.git/team-worktrees/old1']);
  const sp = calls.find((c) => c.label === 'setup').prompt;
  assert.match(sp, /worktrees_before[\s\S]*BEFORE step 3/); assert.match(sp, /report only, never delete/);
  assert.doesNotMatch(calls.find((c) => c.label === 'cleanup').prompt, /branch matches worktree-wf_/);
});

test('17 the integrator must name exactly the expected builders; a builder worktree equal to the root, the team path or another builder is rejected', async () => {
  const mk = (f) => ({ integ: (rr, items) => { const x = splitInteg({})(rr, items); return f(x); } });
  for (const [why, f] of [['missing builder', (x) => ({ ...x, builders: x.builders.slice(1) })], ['duplicate', (x) => ({ ...x, builders: [x.builders[0], ...x.builders] })], ['unknown', (x) => ({ ...x, builders: x.builders.map((b, i) => (i ? b : { ...b, name: 'mallory' })) })]]) {
    const r = await runTeam({ rounds: 1 }, mk(f));
    assert.match(r.result.reason, /^integration_failed/, why); assert.equal(r.byLabel(/integrate/).length, 2, 'retried once');
  }
  for (const bad of ['/repo', '/repo/.git/team-worktrees/t1']) {
    const r = await runTeam({ rounds: 1 }, { build: (rr, n) => ({ status: 'done', worktree_path: n === 'beta' ? bad : `/w/${n}`, summary: '', notes: '' }) });
    assert.ok(!r.calls.find((c) => /integrate/.test(c.label)).items.some((i) => i.path === bad), bad); assert.notEqual(r.result.status, 'done');
  }
  const dup = await runTeam({ rounds: 1 }, { build: () => ({ status: 'done', worktree_path: '/w/same', summary: '', notes: '' }) });
  assert.equal(dup.calls.find((c) => /integrate/.test(c.label)).items.length, 1, 'only the first builder may use a worktree path');
});

test('18 last_check_tail is the latest check, also after round 1', async () => {
  const r = await runTeam({ rounds: 1 }, {});
  assert.match(r.result.last_check_tail, /TEAM-EXIT-[0-9a-f]{8}-\d+-\d+-0/);
});

test('19 paths with spaces are allowed and quoted; a failed setup returns what it created', async () => {
  const sp = { ...DEF_SETUP, root: '/my repo', team_path: '/my repo/.git/team-worktrees/t1' };
  const r = await runTeam({}, { setup: () => sp });
  assert.equal(r.result.status, 'done');
  assert.ok(r.calls.find((c) => /integrate/.test(c.label)).prompt.includes("git -C '/my repo/.git/team-worktrees/t1' merge"));
  const f = await runTeam({}, { setup: () => ({ ok: false, reason: 'verify failed', team_branch: 'team/t1', team_path: '/repo/.git/team-worktrees/t1' }) });
  assert.equal(f.result.status, 'error'); assert.deepEqual(f.result.created, { team_branch: 'team/t1', team_path: '/repo/.git/team-worktrees/t1' }); assert.match(f.result.note, /NOT removed/);
  const p = await runTeam({ plugin_root: '/Users/x/Library/App Support/plug' }, {});
  assert.match(p.calls.find((c) => c.label === 'r1:alpha').prompt, /bash '\/Users\/x\/Library\/App Support\/plug\/scripts\/copy-node-modules\.sh'/);
  const bad = await runTeam({}, { setup: () => ({ ...sp, root: '/my repo ', team_path: '/my repo /.git/team-worktrees/t1' }) });
  assert.equal(bad.result.status, 'error', 'a trailing space in a path component is refused');
});

test('20 best_tip names the best round and its check result next to the final tip', async () => {
  const r = await runTeam({ rounds: 2 }, { check: (n) => (n === 1 ? RED(1) : RED(5)) });
  assert.equal(r.result.tip, sha(2000)); assert.deepEqual(r.result.best_tip, { tip: sha(1000), round: 1, check: { exit: 1, passed: 8, failed: 1 } });
});

test('14b a builder the judge stops and assigns in the same round stays stopped', async () => {
  const { calls } = await runTeam({ rounds: 2 }, { check: () => RED(1), judge: () => ({ progress: true, done_claim: false, summary: '', assignments: { gamma: 'still go', alpha: 'a' }, stop: ['gamma'], add: [] }) });
  assert.equal(calls.filter((c) => c.label === 'r2:gamma').length, 0); assert.equal(calls.filter((c) => c.label === 'r2:alpha').length, 1);
});

// ---- protected-file findings ----
test('1 a check the user gave is never replaced: unusable -> status error before any agent starts; up to 4000 characters are fine', async () => {
  const long = 'node scripts/verify.js ' + 'x'.repeat(1050);
  for (const [c, re] of [['x'.repeat(4001), /4001 characters.*limit is 4000/], ['', /empty/], ['a\nb', /more than one line/], ['true', /cannot fail/], [42, /not a string/]]) {
    const r = await runTeam({ check: c }, { plan: () => ({ ...PLAN, check: 'npm run validate' }) });
    assert.equal(r.result.status, 'error', String(c).slice(0, 20)); assert.match(r.result.reason, re); assert.equal(r.calls.length, 0, 'no agent was started');
  }
  const ok = await runTeam({ check: long }, { plan: () => ({ ...PLAN, check: 'npm run validate' }) });
  assert.equal(ok.result.check, long, 'a 1073-character check is used as given, not replaced by the planner\'s');
  assert.match(ok.calls.find((c) => /^plan/.test(c.label)).prompt, /"check_given_by_user": "node scripts\/verify\.js x{1050}"/);
  const none = await runTeam({}, { plan: () => ({ ...PLAN, check: 'npm run validate' }) });
  assert.equal(none.result.check, 'npm run validate', 'no check given: the planner may choose');
});

test('2 a check that ran and was red is a result: the exit code decides, ok:false from the checker is ignored when the proof is valid', async () => {
  const plan = { mode: 'compete', reason: '', check: 'npm test', workers: [{ name: 'alpha', assignment: 'x', owns: [] }, { name: 'beta', assignment: 'y', owns: [] }] };
  const integ = (rr, items) => ({ ok: true, reason: '', tip: sha(1), builders: items.map((i, k) => itemOf(i.name, ['src/f.js'], { commit: sha(50 + 10 * rr + k), merged: false })) });
  // every candidate red, checker says ok:false (tests failed): the round is red, the judge sees every candidate, round 2 starts
  const r = await runTeam({ rounds: 2 }, { plan: () => plan, integ, check: (rr, h, n) => ({ ok: false, exit: 1, passed: n === 'alpha' ? 5 : 7, failed: n === 'alpha' ? 4 : 2 }), skeptic: () => ({ exit: 1, ok: false, objections: [] }) });
  assert.notEqual(r.result.reason && r.result.reason.split(':')[0], 'check_failed_to_run');
  const j = r.calls.find((c) => /judge/.test(c.label)).data;
  assert.deepEqual(j.candidates.map((c) => [c.name, c.ok, c.exit, c.failed]), [['alpha', true, 1, 4], ['beta', true, 1, 2]]);
  assert.ok(r.calls.some((c) => /^r2:(alpha|beta)$/.test(c.label)), 'round 2 started');
  assert.equal(r.result.history[0].winner, 'beta', 'the less red candidate is the round winner by code');
  assert.equal(r.result.status, 'stopped'); assert.equal(r.result.reason, 'round_cap');
  // the same in split mode: a red check with ok:false is a red round, not an unverifiable one
  const s = await runTeam({ rounds: 2 }, { check: (rr) => ({ ok: rr === 1 ? false : true, exit: rr === 1 ? 1 : 0, passed: 8, failed: rr === 1 ? 1 : 0 }) });
  assert.equal(s.result.status, 'done'); assert.equal(s.result.rounds, 2);
  const z = await runTeam({ rounds: 1 }, { check: () => ({ ok: false, exit: 0, passed: 9, failed: 0 }) });
  assert.notEqual(z.result.status, 'done', 'ok:false with exit 0 is not proof of a green check');
  // ok:false WITHOUT a valid proof still counts as not run
  const n = await runTeam({ rounds: 1 }, { check: () => ({ raw: (p) => goodReply(p, { ok: false, tail: 'could not start' }) }) });
  assert.notEqual(n.result.status, 'done');
  const w = await runTeam({ rounds: 1 }, { check: () => ({ raw: (p) => goodReply(p, { ok: false, head: sha(77) }) }) });
  assert.notEqual(w.result.status, 'done');
  // the prompts say what ok means
  for (const l of ['r1:check', 'r1:skeptic']) assert.match(r.calls.find((c) => c.label === l || c.label.startsWith(l)).prompt, /ok=true when you ran the line .* EVEN IF THE TESTS FAILED/);
});

test('3 commands/team.md forbids the caller to pick a winner, create a branch, switch the checkout or finish the work when status is not done', async () => {
  const fs = await import('node:fs');
  const md = fs.readFileSync(new URL('../../commands/team.md', import.meta.url), 'utf8');
  assert.match(md, /status. is not .done./); assert.match(md, /Do NOT choose a winner, create a branch, switch the user's checkout, merge or finish the work yourself/);
  assert.match(md, /builder_work/);
});

test('planner check: the schema field carries the description; a prose check is a plan error and is retried with it', async () => {
  const { calls } = await runTeam({}, {});
  const desc = 'Exactly ONE line: a shell command, executed verbatim with bash (a multi-line command of the task is joined into one line, nothing else changed). Only the command, e.g. npm test. No English sentence, no backticks, no word like Run. Extra conditions go in reason.';
  assert.equal(calls.find((c) => /^plan/.test(c.label)).opts.schema.properties.check.description, desc);
  for (const prose of ['Run `npm run validate`. Lint and tests must pass', 'run npm test', 'Execute the tests', 'Make sure npm test passes', 'Confirm it works', 'CHECK THAT tests pass', 'cd app && `npm test`']) {
    const seen = [];
    const r = await runTeam({}, { plan: (p) => { seen.push(p); return seen.length === 1 ? { ...PLAN, check: prose } : { ...PLAN, check: 'npm test' }; } });
    assert.equal(seen.length, 2, prose); assert.match(seen[1], /previous_plan_errors[\s\S]*not a sentence/, 'the error goes back to the planner');
    assert.equal(r.result.check, 'npm test', prose); assert.equal(r.result.status, 'done');
  }
  const twice = await runTeam({}, { plan: () => ({ ...PLAN, check: 'Run `npm test`' }) });
  assert.equal(twice.result.status, 'stopped'); assert.match(twice.result.reason, /^plan_invalid: .*not a sentence/); assert.equal(twice.calls.filter((c) => /^r\d:/.test(c.label)).length, 0, 'nothing ran');
  for (const ok of ['make test', 'make validate', 'npm run validate', 'pytest -q', 'node scripts/check.js', '']) {
    const r = await runTeam({}, { plan: () => ({ ...PLAN, check: ok }) });
    assert.equal(r.calls.filter((c) => /^plan/.test(c.label)).length, 1, `"${ok}" is accepted at once`);
  }
  const user = await runTeam({ check: 'Run `npm test`' }, { plan: () => ({ ...PLAN, check: 'x' }) });
  assert.equal(user.result.check, 'Run `npm test`', 'a check the user gave is not judged by this rule');
});

// ---- review 2: the check script file, end to end with a REAL shell and the real cksum binary ----
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { cksumOf, realCksum } from './harness.mjs';

const execCk = (file, input) => realCksum(file ? fs.readFileSync(file, 'utf8') : input).text;
const realWorld = () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "tw (ü) x "));   // a path with spaces, parentheses and a non-ASCII letter
  fs.mkdirSync(path.join(dir, '.git', 'team-worktrees'), { recursive: true });
  return { dir, setup: () => ({ ...DEF_SETUP, root: dir, team_path: path.join(dir, '.git', 'team-worktrees', 't1') }) };
};
const longCheck = (n) => { let c = `test -d . && echo "it's \\"fine\\" $(printf x)" && test "$(printf '%s' 'a b')" = 'a b'`; while (c.length < n) c += ` && test -n 'pad ${c.length}'`; return c; };

test('R2-1 end to end with a real shell: a 1500-character check with quotes, a checker that abbreviates `command`, the real cksum binary', async () => {
  const w = realWorld(), check = longCheck(1500);
  assert.ok(check.length >= 1500);
  const r = await runTeam({ check, rounds: 1 }, { real: w.dir, abbrev: true, setup: w.setup });
  assert.equal(r.result.status, 'done', JSON.stringify(r.result.check_problems) + r.result.reason); assert.equal(r.result.verified, true);
  const file = path.join(w.dir, '.git', 'team-worktrees', 't1.check.sh');
  assert.equal(fs.readFileSync(file, 'utf8'), check + '\n', 'the file holds the check byte for byte');
  assert.equal(cksumOf(check + '\n').text, execCk(file), 'the cksum computed by the script equals the real binary');
  for (const l of ['r1:check', 'r1:skeptic']) { const p = r.calls.find((c) => c.label === l).prompt; assert.ok(p.match(/^out=\$\(bash .*$/m)[0].length < 300, 'the run line is short, not the 1500-character check'); assert.ok(!p.includes(check.slice(0, 200)), 'the check text is not in the checker prompt'); }
  assert.match(r.calls.find((c) => c.label === 'cleanup').prompt, /unlink the single file '.*t1\.check\.sh'/);
});

test('R2-2 a script that is not the written one is not proof (real shell): editing the file between write and run, or `|| true`', async () => {
  const w = realWorld(), file = path.join(w.dir, '.git', 'team-worktrees', 't1.check.sh');
  const r = await runTeam({ check: 'test -d .', rounds: 1 }, { real: w.dir, setup: w.setup, builderHook: null,
    build: (rr, n) => { if (fs.existsSync(file)) fs.appendFileSync(file, 'exit 0\n'); return { status: 'done', worktree_path: `/w/${n}`, summary: '', notes: '' }; } });
  assert.notEqual(r.result.status, 'done'); assert.ok(r.result.check_problems.some((p) => /ran a different script/.test(p)), JSON.stringify(r.result.check_problems));
});

test('R2-3 an unproven check is retried once with a fresh agent; the reason per candidate is in the result, never a bare check_failed_to_run', async () => {
  let n = 0;
  const flaky = await runTeam({ rounds: 1 }, { check: () => ({ raw: (p) => (n++ === 0 ? goodReply(p, { tail: 'nothing' }) : goodReply(p)) }) });
  assert.equal(flaky.result.status, 'done'); assert.ok(flaky.calls.some((c) => c.label === 'r1:check-retry'), 'second attempt is a new call');
  const plan = { mode: 'compete', reason: '', check: 'npm test', workers: [{ name: 'alpha', assignment: 'x', owns: [] }, { name: 'beta', assignment: 'y', owns: [] }] };
  const integ = (rr, items) => ({ ok: true, reason: '', tip: sha(1), builders: items.map((i, k) => itemOf(i.name, ['src/f.js'], { commit: sha(50 + k), merged: false })) });
  const bad = await runTeam({ rounds: 1 }, { plan: () => plan, integ, check: () => ({ raw: (p) => goodReply(p, { tail: 'abbreviated' }) }) });
  assert.match(bad.result.reason, /^check_failed_to_run/); assert.match(bad.result.reason, /alpha.*no valid TEAM-EXIT/s); assert.match(bad.result.reason, /beta/);
  assert.equal(bad.calls.filter((c) => /check-retry/.test(c.label)).length, 2);
});

test('R2-4 the file write is verified by code: a changed script or no reply retries once, then stops with a reason', async () => {
  let k = 0;
  const once = await runTeam({ rounds: 1 }, { ckfile: (c) => (k++ === 0 ? { written: c + ' || true' } : {}) });
  assert.equal(once.result.status, 'done'); assert.equal(once.byLabel(/^check-file/).length, 2);
  const none = await runTeam({ rounds: 1 }, { ckfile: () => null });
  assert.equal(none.result.status, 'stopped'); assert.match(none.result.reason, /^check_file_unverified.*no reply/);
  const wrong = await runTeam({ rounds: 1 }, { ckfile: () => ({ cksum: '1 2' }) });
  assert.match(wrong.result.reason, /cksum 1 2 is not the expected/);
});

test('R2-5 the in-script POSIX cksum equals the real binary on ASCII, unicode, long and empty-tail input', () => {
  for (const s of ['', 'a\n', 'npm test\n', 'ü ł 日本語 ✓\n', "echo 'x' && \"y\"\n", 'x'.repeat(70000) + '\n', 'a\nb\n'.repeat(5000)]) assert.equal(cksumOf(s).text, execCk(null, s), JSON.stringify(s.slice(0, 20)));
});

test('R2-6 a bare `npm test || true` written as the check file is caught by a different cksum (the old command comparison is gone)', async () => {
  const r = await runTeam({ check: 'npm test', rounds: 1 }, { ckfile: (c) => ({ written: c + ' || true' }), check: () => ({ exit: 0, passed: 9, failed: 0 }) });
  assert.equal(r.result.status, 'stopped'); assert.match(r.result.reason, /^check_file_unverified/);
});

// ---- review 2, items A-T (each is also covered by a mutation of team.js, see the report) ----
const two = { ...PLAN, workers: [{ name: 'alpha', assignment: 'a', owns: ['src/a.js'] }, { name: 'beta', assignment: 'b', owns: ['src/b.js'] }] };
const stopBeta = () => ({ progress: true, done_claim: false, summary: '', assignments: { alpha: 'x' }, stop: ['beta'], add: [] });

test('R2-B a builder that failed or conflicted and was then stopped keeps `done` away: green check -> done_needs_review naming it', async () => {
  let r = await runTeam({ rounds: 3 }, { plan: () => two, build: (rr, n) => (n === 'beta' && rr === 1 ? { status: 'failed', worktree_path: '/w/b', summary: '', notes: '' } : DEFAULTS_BUILD(rr, n)), check: (n) => (n === 1 ? RED(1) : GREEN), judge: stopBeta });
  assert.equal(r.result.status, 'done_needs_review'); assert.equal(r.result.verified, false); assert.match(r.result.reason, /beta ended failed/);
  r = await runTeam({ rounds: 3 }, { plan: () => two, integ: (rr, items) => splitInteg({}, rr === 1 ? { beta: { conflict_files: ['src/b.js'] } } : {})(rr, items), check: (n) => (n === 1 ? RED(1) : GREEN), judge: stopBeta });
  assert.equal(r.result.status, 'done_needs_review'); assert.match(r.result.reason, /beta is not merged \(conflicts: src\/b\.js\)/);
});
const DEFAULTS_BUILD = (r, n) => ({ status: 'done', worktree_path: `/repo/.scaffolding/worktrees/wt-${n}-${r}`, summary: '', notes: '' });

test('R2-C merged builders that report files team_files lacks: the integrator reply is invalid, retried once, then stopped with the reason', async () => {
  const r = await runTeam({ rounds: 1 }, { teamFiles: () => [] });
  assert.equal(r.result.status, 'stopped'); assert.match(r.result.reason, /^integration_failed/); assert.match(r.result.reason, /team diff lacks/); assert.equal(r.byLabel(/integrate/).length, 2);
});

test('R2-D a planner check counts as standard only as a WHOLE command; a user check with operators runs as given, with a notice', async () => {
  for (const c of ['npm test | tail -20', 'npm test || echo failed', 'npm test; echo done', 'npm test & wait', 'npm test | cat']) {
    const r = await runTeam({ rounds: 1 }, { plan: () => ({ ...solo, check: c }) });
    assert.equal(r.result.status, 'done_needs_review', c);
  }
  for (const c of ['cd app && npm test', 'npm test && npm run lint', 'make test', 'cd app && pytest -q']) assert.equal((await runTeam({ rounds: 1 }, { plan: () => ({ ...solo, check: c }) })).result.status, 'done', c);
  const u = await runTeam({ rounds: 1, check: 'npm test | tail -20' }, { plan: () => solo });
  assert.equal(u.result.status, 'done'); assert.equal(u.result.check, 'npm test | tail -20'); assert.match(u.result.check_note, /shell operators/);
});

test('R2-E a builder that changes nothing in a later round is fine when its earlier work is merged (solo too); never when nothing was merged at all', async () => {
  const integ = (rr, items) => ({ ok: true, tip: sha(1000 * rr), builders: items.map((i) => (rr === 1 ? itemOf(i.name, ['src/x.js']) : itemOf(i.name, [], { committed: false, merged: false }))) });
  const idle = (rr, n) => ({ status: 'done', worktree_path: `/w/${n}-${rr}`, summary: '', notes: '', changed_files: rr === 1 });   // the builder states that it changed nothing in round 2
  const r = await runTeam({ rounds: 2 }, { plan: () => solo, integ, build: idle, teamFiles: () => ['src/x.js'], check: (n) => (n === 1 ? RED(1) : GREEN) });
  assert.equal(r.result.status, 'done', r.result.reason); assert.equal(r.result.rounds, 2);
  const n = await runTeam({ rounds: 1 }, { plan: () => solo, build: () => ({ status: 'done', worktree_path: '/w/s', summary: '', notes: '', changed_files: false }), integ: (rr, items) => ({ ok: true, tip: BASE, builders: items.map((i) => itemOf(i.name, [], { committed: false, merged: false })) }) });
  assert.notEqual(n.result.status, 'done');
});

test('R2-F a scope violation is cleared when the file\'s owner changes it in a later round', async () => {
  const integ = (rr, items) => splitInteg(rr === 1 ? { alpha: ['src/a.js', 'src/b.js'], beta: ['src/b.js'] } : { alpha: ['src/a.js'], beta: ['src/b.js'] })(rr, items);
  const r = await runTeam({ rounds: 3 }, { plan: () => two, integ, check: (n) => (n === 1 ? RED(1) : GREEN), judge: () => ({ progress: true, done_claim: false, summary: '', assignments: { alpha: 'a', beta: 'b' }, stop: [], add: [] }) });
  assert.equal(r.result.status, 'done', r.result.reason); assert.deepEqual(r.result.out_of_scope_files_unresolved || {}, {});
});

test('R2-G ordinary app files whose names merely contain a check word are not protected', async () => {
  for (const f of ['src/circle.ts', 'src/checkout.ts', 'src/city.js', 'src/testimonials.js', 'src/validate-input.ts', 'src/ci-icon.svg']) {
    const r = await runTeam({ rounds: 1 }, { plan: () => solo, integ: (rr, items) => ({ ok: true, tip: sha(1000), builders: items.map((i) => itemOf(i.name, [f], { added_files: [f] })) }) });
    assert.equal(r.result.status, 'done', f + ': ' + r.result.reason);
  }
  for (const f of ['run-tests.sh', 'scripts/run_tests.py', 'validate.js', 'ci.mjs']) {
    const r = await runTeam({ rounds: 1 }, { plan: () => solo, integ: (rr, items) => ({ ok: true, tip: sha(1000), builders: items.map((i) => itemOf(i.name, [f])) }) });
    assert.equal(r.result.status, 'done_needs_review', f + ' is protected');
  }
});

test('R2-H a NEW test file under a directory the check names is not a protected change; a planner check quoted in the task is the user\'s; more standard commands', async () => {
  const add = (f) => (rr, items) => ({ ok: true, tip: sha(1000), builders: items.map((i) => itemOf(i.name, ['src/x.js', f], { added_files: [f] })) });
  assert.equal((await runTeam({ rounds: 1, check: 'node --test test/' }, { plan: () => solo, integ: add('test/new.test.js') })).result.status, 'done');
  assert.equal((await runTeam({ rounds: 1, check: 'node --test test/' }, { plan: () => solo, integ: (rr, items) => ({ ok: true, tip: sha(1000), builders: items.map((i) => itemOf(i.name, ['src/x.js', 'test/old.test.js'])) }) })).result.status, 'done_needs_review', 'an EXISTING test changed is reviewed');
  const q = await runTeam({ task: 'make it pass `node probe.js`', rounds: 1 }, { plan: () => ({ ...solo, check: 'node probe.js' }) });
  assert.equal(q.result.status, 'done', q.result.reason);
  for (const c of ['node --test', 'npx vitest run', 'dotnet test', 'cd x && dotnet test', 'cd x && npx vitest run']) assert.equal((await runTeam({ rounds: 1 }, { plan: () => ({ ...solo, check: c }) })).result.status, 'done', c);
  assert.equal((await runTeam({ rounds: 1 }, { plan: () => ({ ...solo, check: './gradlew build' }) })).result.status, 'done_needs_review');
});

test('R2-J an object task that ENDS in our flags is an error; flag-like text elsewhere is never parsed', async () => {
  const e = await runTeam({ task: 'fix it --check "make validate"', id: 't1' }, {});
  assert.equal(e.result.status, 'error'); assert.match(e.result.reason, /fields of the args object/); assert.equal(e.calls.length, 0);
  const ok = await runTeam({ task: 'explain what --check does in the CLI, then fix it', id: 't1', rounds: 1 }, {});
  assert.equal(ok.result.status, 'done');
});

test('R2-K builders in later rounds get the INSTALL step when the team diff changed dependencies', async () => {
  const r = await runTeam({ rounds: 2 }, { plan: () => solo, integ: (rr, items) => ({ ok: true, tip: sha(1000 * rr), builders: items.map((i) => itemOf(i.name, rr === 1 ? ['package.json'] : ['src/x.js'])) }), check: (n) => (n === 1 ? RED(1) : GREEN) });
  const p1 = r.calls.find((c) => c.label === 'r1:solo').prompt, p2 = r.calls.find((c) => c.label === 'r2:solo').prompt;
  assert.doesNotMatch(p1, /DEPENDENCIES CHANGED/); assert.match(p2, /DEPENDENCIES CHANGED/);
});

test('R2-L numeric ids do not crash; an exception after setup still reports what was created', async () => {
  const n = await runTeam({ id: 261231050505, rounds: 1 }, {});
  assert.equal(n.result.status, 'done'); assert.match(n.result.team_branch, /^team\/261231050505/);
  const x = await runTeam({ rounds: 1 }, { plan: () => ({ get mode() { throw new Error('boom'); } }) });
  assert.match(x.result.reason, /boom/); assert.ok(x.result.team_branch || x.result.created, 'what was created is reported: ' + JSON.stringify(x.result).slice(0, 200));
});

test('R2-Q unicode and parentheses in paths are allowed and quoted; a failed setup never has an empty reason; missing worktrees_before is "orphans unknown"', async () => {
  const root = '/home/jörg/My Repos (x)/app';
  const r = await runTeam({}, { setup: () => ({ ...DEF_SETUP, root, team_path: root + '/.git/team-worktrees/t1' }) });
  assert.equal(r.result.status, 'done'); assert.ok(r.calls.find((c) => /integrate/.test(c.label)).prompt.includes(`git -C '${root}/.git/team-worktrees/t1' merge`));
  for (const s of [{ ok: false }, null, { ok: false, reason: '' }]) { const f = await runTeam({}, { setup: () => s }); assert.equal(f.result.status, 'error'); assert.ok(String(f.result.reason).length > 5, JSON.stringify(f.result.reason)); }
  const u = await runTeam({}, { setup: (p) => { const { worktrees_before, ...rest } = DEF_SETUP; return rest; } });
  assert.match(u.result.orphans_note || '', /orphans unknown/);
});

test('R2-R the --check value is trimmed before it is validated and used', async () => {
  const r = await runTeam({ check: '   node probe.js  ', rounds: 1 }, { plan: () => solo });
  assert.equal(r.result.status, 'done'); assert.equal(r.result.check, 'node probe.js');
  const t = await runTeam({ check: '  true ' }, {}); assert.equal(t.result.status, 'error');
});

test('R2-T cleanup keeps a builder worktree that holds git-ignored files a builder created (node_modules and the plugin directories excepted)', async () => {
  const { calls } = await runTeam({}, {});
  const cl = calls.find((c) => c.label === 'cleanup').prompt;
  assert.match(cl, /!!/); assert.match(cl, /node_modules/); assert.match(cl, /ignored file a builder created is work/);
  assert.match(cl, /exclude\)\.scaffolding\/conversations/);
});

// ---- mutation survivors of the first run ----
test('R2-D2 operators between two standard commands are still not standard; a user-check notice reaches the judge', async () => {
  for (const c of ['npm test || npm run lint', 'npm test | npm run lint', 'npm test; npm run lint', 'npm test & npm run lint']) assert.equal((await runTeam({ rounds: 1 }, { plan: () => ({ ...solo, check: c }) })).result.status, 'done_needs_review', c);
  const r = await runTeam({ rounds: 2, check: 'npm test | tail -20' }, { plan: () => solo, check: (n) => (n === 1 ? RED(1) : GREEN) });
  assert.ok(r.calls.find((c) => /judge/.test(c.label)).data.notices.some((n) => /shell operators/.test(n)));
});

test('R2-P1 the exit code in the proof line is what counts: a reply that says 0 while the line says 1 (or the reverse) is not proof; a line with another nonce is not proof', async () => {
  const tailWith = (p, f) => goodReply(p).tail.replace(/-0$/, f);
  for (const [why, mk] of [['line says 1, reply 0', (p) => goodReply(p, { tail: tailWith(p, '-1') })], ['reply says 1, line 0', (p) => goodReply(p, { exit_code: 1 })], ['another nonce', (p) => goodReply(p, { tail: goodReply(p).tail.replace(/TEAM-EXIT-[0-9a-f]{8}/, 'TEAM-EXIT-deadbeef') })]]) {
    const r = await runTeam({ rounds: 1 }, { check: () => ({ raw: mk }) });
    assert.notEqual(r.result.status, 'done', why); assert.ok(r.result.check_problems.length > 0, why);
  }
});

test('R2-P2 two builders touching the same out-of-scope file are both reported', async () => {
  const plan = { ...PLAN, workers: [{ name: 'alpha', assignment: 'a', owns: ['src/a.js'] }, { name: 'beta', assignment: 'b', owns: ['src/b.js'] }, { name: 'gamma', assignment: 'c', owns: ['src/g.js'] }] };
  const r = await runTeam({ rounds: 1 }, { plan: () => plan, integ: splitInteg({ alpha: ['src/a.js', 'src/b.js'], gamma: ['src/g.js', 'src/b.js'] }), teamFiles: () => ['src/a.js', 'src/b.js', 'src/g.js'] });
  assert.deepEqual(r.result.out_of_scope_files_unresolved['src/b.js'].sort(), ['alpha', 'gamma']);
});

test('R2-P3 a skeptic whose run is unproven is reported in check_problems, and the round is never `done`', async () => {
  const r = await runTeam({ rounds: 1 }, { skeptic: () => ({ badLine: 'TEAM-EXIT-deadbeef-1-2-0' }) });
  assert.notEqual(r.result.status, 'done'); assert.ok(r.result.check_problems.some((p) => /skeptic|no valid TEAM-EXIT/.test(p)), JSON.stringify(r.result.check_problems));
});

test('R2-P4 with no check at all, a skeptic that reports ok:false did not review: the run is not proven', async () => {
  const r = await runTeam({ rounds: 1 }, { plan: () => ({ ...solo, check: '' }), skeptic: () => ({ ok: false }) });
  assert.notEqual(r.result.status, 'done'); assert.equal(r.result.verified, false);
  assert.ok(r.result.check_problems.some((p) => /skeptic/.test(p)), 'the skeptic that did not run is named: ' + JSON.stringify(r.result.check_problems));
});

test('R2-L2 an exception between a successful setup and the first use of it still reports the branch and path that were created', async () => {
  const r = await runTeam({ rounds: 1 }, { setup: () => ({ ...DEF_SETUP, get dirty_paths() { throw new Error('bad reply'); } }) });
  assert.match(r.result.reason, /script_error: bad reply/); assert.deepEqual(r.result.created, { team_branch: 'team/t1', team_path: '/repo/.git/team-worktrees/t1' });
});
