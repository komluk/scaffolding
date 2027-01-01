// node --test tests/workflows/team.review8.test.mjs (offline, stubbed agent(), real team.js + team-prompts.js): the integration state of a builder is derived in one place (stateOf); a recheck never turns an unmerged commit into a merged one; idle builders do not cost rounds.
import test from 'node:test';
import assert from 'node:assert/strict';
import { runTeam, PLAN, sha, SRC } from './harness.mjs';

const GREEN = { exit: 0, passed: 9, failed: 0 }, RED = { exit: 1, passed: 8, failed: 1 };
const item = (name, files, extra = {}) => ({ name, committed: files.length > 0, commit: sha(7), branch: 'team-work/t1/r1-' + name, files, added_files: [], deleted_files: [], suspicious_lines: [], lines_changed: files.length, merged: files.length > 0, conflict_files: [], left: [], note: '', ...extra });
const two = { ...PLAN, workers: [{ name: 'alpha', assignment: 'a', owns: ['src/a.js'] }, { name: 'beta', assignment: 'b', owns: ['src/b.js'] }] };
const solo = { mode: 'solo', reason: '', check: 'npm test', workers: [] };
const J = (over) => (n, d) => ({ progress: true, done_claim: false, summary: 's', assignments: { alpha: 'a', beta: 'b' }, stop: [], add: [], grant: [], completed: [], ...(typeof over === 'function' ? over(n, d) : over) });
const labels = (r) => r.calls.map((c) => c.label);
const build = (changed) => (rr, n) => ({ status: 'done', worktree_path: `/w/${n}-${rr}`, summary: 'S-' + n, notes: '', changed_files: changed(rr, n) });

// the table: the pure function taken out of team.js
const SM = SRC.match(/^function stateOf\(s\) \{[\s\S]*?\n\}\n/m), stateOf = SM ? new Function(SM[0] + '; return stateOf')() : () => assert.fail('stateOf is missing');
test('stateOf: one table for every combination of the builder state', () => {
  const rows = [];
  for (const said of [false, true]) for (const files of [0, 2]) for (const left of [0, 1]) for (const merged of [false, true]) for (const conflicts of [0, 1]) for (const ever of [false, true]) rows.push({ said, files, left, merged, conflicts, ever });
  for (const s of rows) {
    const got = stateOf(s);
    const want = s.conflicts ? 'conflict' : s.left || (s.said && !s.files) ? 'unseen' : !s.files ? (s.ever ? 'idle' : 'nothing') : s.merged ? 'merged' : 'unmerged';
    assert.equal(got, want, JSON.stringify(s));
  }
  assert.equal(stateOf({ said: false, files: 0, left: 0, merged: false, conflicts: 0, ever: true }), 'idle', 'no statement, no files, earlier work merged: idle');
  assert.equal(stateOf({ said: true, files: 0, left: 0, merged: false, conflicts: 0, ever: true }), 'unseen', 'the builder says it changed files, the integrator saw none: never idle');
});

test('invariants over generated combinations: (i) done never with reported work outside the tip; (ii) a green run with an idle builder and no open point is done in two rounds', async () => {
  let n = 0;
  for (const said of [false, true]) for (const files of [[], ['src/b.js']]) for (const left of [[], ['?? src/x.js']]) for (const merged of [false, true]) for (const conflict of [[], ['src/b.js']]) {
    const integ = (rr, items, p) => ({ ok: true, tip: sha(1000 * rr), builders: items.map((i) => (i.name === 'alpha' || rr === 1 ? item(i.name, [`src/${i.name[0]}.js`]) : item(i.name, files, { merged: merged && files.length > 0, committed: files.length > 0, left, conflict_files: conflict, note: '' }))) });
    const r = await runTeam({ rounds: 4 }, { plan: () => two, integ, check: (k) => (k === 1 ? RED : GREEN), judge: J({}), build: build((rr, nm) => rr === 1 || nm === 'alpha' || said) });
    n++;
    const workOutside = said && (files.length === 0 || !merged || left.length || conflict.length) || left.length || conflict.length || (files.length && !merged);
    if (workOutside) assert.notEqual(r.result.status, 'done', JSON.stringify({ said, files, left, merged, conflict }) + ' ' + r.result.reason);
    if (!said && !files.length && !left.length && !conflict.length) { assert.equal(r.result.status, 'done', r.result.reason); assert.equal(r.result.rounds, 2, 'no extra rounds for an idle builder'); }
  }
  assert.equal(n, 32);
});

test('B1: the recheck commits a left file as a NEW commit whose merge conflicts or is refused: the first merge stays, the builder is unintegrated, never done; builder_work names the commit really merged', async () => {
  const L = 'tests/helpers/late.test.ts';
  for (const second of [{ merged: false, conflict_files: ['src/a.js'] }, { merged: false, conflict_files: ['src/other.js'] }, { merged: false, conflict_files: [] }]) {
    const integ = (rr, items, p) => (/RECHECK/.test(p)
      ? { ok: true, tip: sha(500), team_files: ['src/a.js', 'src/b.js', L], builders: items.map((i) => item(i.name, [L], { commit: sha(9), ...second })) }
      : { ok: true, tip: sha(500), team_files: ['src/a.js', 'src/b.js'], builders: items.map((i) => (i.name === 'alpha' ? item('alpha', ['src/a.js'], { commit: sha(7), left: ['?? ' + L] }) : item('beta', ['src/b.js']))) });
    const r = await runTeam({ rounds: 1 }, { plan: () => two, integ, check: () => GREEN });
    assert.notEqual(r.result.status, 'done', JSON.stringify(second) + ' ' + r.result.reason); assert.notEqual(r.result.status, 'stopped', 'a conflict in an unlisted file is not integration_failed: ' + r.result.reason);
    const w = r.result.builder_work.find((b) => b.builder === 'alpha' && b.round === 1);
    assert.equal(w.commit, sha(7), 'the commit that was really merged'); assert.ok(r.result.kept_worktrees.some((k) => /NOT integrated/.test(k.why)), 'the worktree with the left file is kept');
    assert.ok(!/late\.test\.ts/.test(r.result.reason.replace(/\(left in the worktree[^)]*\)/, '')), 'the left file is not in the merged list (it would show as an out-of-scope change of alpha): ' + r.result.reason);
  }
});

test('B2: round 1 red, round 2 alpha fixes it, beta changes nothing and says so: done in two rounds with the agents of two rounds; the same beta saying it changed files that the integrator cannot see is reported', async () => {
  const integ = (rr, items) => ({ ok: true, tip: sha(1000 * rr), builders: items.map((i) => (rr === 1 || i.name === 'alpha' ? item(i.name, [`src/${i.name[0]}.js`]) : item(i.name, [], { merged: false, committed: false, note: 'no changes' }))) });
  const idle = await runTeam({ rounds: 4 }, { plan: () => two, integ, check: (k) => (k === 1 ? RED : GREEN), judge: J({}), build: build((rr, n) => rr === 1 || n === 'alpha') });
  assert.equal(idle.result.status, 'done', idle.result.reason); assert.equal(idle.result.rounds, 2); assert.ok(!labels(idle).some((l) => /recheck/.test(l)), 'no recheck for an honest idle builder');
  const says = await runTeam({ rounds: 4 }, { plan: () => two, integ, check: (k) => (k === 1 ? RED : GREEN), judge: J({}), build: build(() => true) });
  assert.notEqual(says.result.status, 'done'); assert.match(says.result.reason, /reported finished work/);
  const solo2 = await runTeam({ rounds: 2 }, { plan: () => solo, integ: (rr, items) => ({ ok: true, tip: sha(1000 * rr), builders: items.map((i) => (rr === 1 ? item(i.name, ['src/x.js']) : item(i.name, [], { merged: false, committed: false }))) }), teamFiles: () => ['src/x.js'], check: (k) => (k === 1 ? RED : GREEN), judge: J({ assignments: { solo: 'x' } }), build: build((rr) => rr === 1) });
  assert.equal(solo2.result.status, 'done', solo2.result.reason);
});

test('invisible work after an earlier merge: the builder says it changed files in round 2, the integrator sees none twice: reported, worktree kept', async () => {
  const integ = (rr, items) => ({ ok: true, tip: sha(1000 * rr), builders: items.map((i) => (rr === 1 || i.name === 'alpha' ? item(i.name, [`src/${i.name[0]}.js`]) : item(i.name, [], { merged: false, committed: false, note: 'no changes' }))) });
  const r = await runTeam({ rounds: 2 }, { plan: () => two, integ, check: (k) => (k === 1 ? RED : GREEN), judge: J({}), build: build(() => true) });
  assert.equal(r.result.status, 'done_needs_review'); assert.match(r.result.reason, /reported finished work/); assert.ok(r.result.kept_worktrees.some((k) => /NOT integrated/.test(k.why)));
});

test('a bad recheck reply (short team_files, an older tip) gets the same second try; without a usable reply the first one stands; an older tip never ends done', async () => {
  const first = (rr, items) => ({ ok: true, tip: sha(500 * rr), team_files: rr === 1 ? ['src/a.js'] : ['src/a.js', 'src/b.js'], builders: items.map((i) => (i.name === 'alpha' ? item('alpha', ['src/a.js']) : rr === 1 ? item(i.name, [], { note: 'no changes' }) : item(i.name, ['src/b.js']))) });
  const good = (items) => ({ ok: true, tip: sha(900), team_files: ['src/a.js', 'src/b.js'], builders: items.map((i) => item(i.name, ['src/b.js'])) });
  let calls = 0;
  const short = await runTeam({ rounds: 2 }, { plan: () => two, check: () => GREEN, integ: (rr, items, p) => (/RECHECK/.test(p) ? (++calls === 1 ? { ...good(items), team_files: [] } : good(items)) : first(rr, items)) });
  assert.ok(labels(short).includes('r1:integrate-recheck-retry'), 'the second try: ' + labels(short).join(' ')); assert.equal(short.result.status, 'done', short.result.reason);
  const shortFiles = await runTeam({ rounds: 2 }, { plan: () => two, check: () => GREEN, integ: (rr, items, p) => (/RECHECK/.test(p) ? { ...good(items), team_files: ['src/b.js'] } : first(rr, items)) });
  assert.ok(labels(shortFiles).includes('r1:integrate-recheck-retry'), 'a reply lacking the first reply files gets the second try: ' + labels(shortFiles).join(' '));
  const old = await runTeam({ rounds: 1 }, { plan: () => two, check: () => GREEN, integ: (rr, items, p) => (/RECHECK/.test(p) ? { ...good(items), tip: sha(1) } : first(rr, items)) });
  assert.notEqual(old.result.status, 'done', 'the tip the round started from, with merged work, never ends done: ' + old.result.reason);
  const none = await runTeam({ rounds: 2 }, { plan: () => two, check: () => GREEN, integ: (rr, items, p) => (/RECHECK/.test(p) ? null : first(rr, items)) });
  assert.notEqual(none.result.status, 'stopped', none.result.reason);
});

test('the unintegrated mark is cleared only by a merge that contains the files that were left', async () => {
  const mk = (laterFiles) => runTeam({ rounds: 3 }, { plan: () => two, check: (k) => (k < 3 ? RED : GREEN), judge: J({}), integ: (rr, items) => ({ ok: true, tip: sha(1000 * rr), builders: items.map((i) => (i.name === 'alpha' ? (rr === 1 ? item('alpha', ['src/a.js'], { left: ['?? src/feature.js'] }) : item('alpha', laterFiles)) : item(i.name, ['src/b.js']))) }) });
  const partial = await mk(['src/a.js']); assert.notEqual(partial.result.status, 'done', partial.result.reason); assert.ok(partial.result.kept_worktrees.some((k) => /NOT integrated/.test(k.why)), 'still kept');
  const full = await mk(['src/a.js', 'src/feature.js']); assert.ok(full.result.kept_worktrees.every((k) => !/NOT integrated/.test(k.why)), 'cleared by a merge with the left file');
});

test('overlap: a plain path against a glob is apart only when provably so; ordinary disjoint plans stay', async () => {
  const mkPlan = (o1, o2) => ({ ...PLAN, workers: [{ name: 'alpha', assignment: 'a', owns: o1 }, { name: 'beta', assignment: 'b', owns: o2 }] });
  for (const [o1, o2] of [[['src'], ['**/a.js']], [['src/x'], ['**/x']], [['**/*.js'], ['src/a.js']], [['src/**'], ['**/a.js']]]) {
    const r = await runTeam({ rounds: 1 }, { plan: () => mkPlan(o1, o2) });
    assert.deepEqual(r.result.deferred_builders, ['beta'], JSON.stringify([o1, o2]));
  }
  for (const [o1, o2] of [[['src/a/**'], ['src/b/**']], [['src/a.js'], ['src/b.js']], [['docs/**'], ['src/**']], [['src/*.js'], ['lib/*.js']], [['hooks/a/**'], ['hooks/b/**']]]) {
    const r = await runTeam({ rounds: 1 }, { plan: () => mkPlan(o1, o2) });
    assert.deepEqual(r.result.deferred_builders, [], JSON.stringify([o1, o2]));
  }
});

test('judge prompts: the grant format is stated; the judge-final question asks only for completed and is not sent when no builder can have merged later', async () => {
  const r = await runTeam({ rounds: 3 }, { plan: () => two, check: () => GREEN, build: (rr, n) => ({ status: n === 'beta' && rr === 1 ? 'partial' : 'done', worktree_path: `/w/${n}-${rr}`, summary: '', notes: '', changed_files: true }), judge: J({ stop: ['beta'] }) });
  const fin = r.calls.find((c) => /judge-final/.test(c.label)); assert.ok(fin, 'asked');
  assert.match(fin.prompt, /Answer only completed/); assert.match(fin.prompt, /assignments, stop, add and grant empty/); assert.ok(!/OWNERSHIP \(split mode\)/.test(fin.prompt), 'no assignment instructions in the question');
  const normal = await runTeam({ rounds: 3 }, { plan: () => two, check: (k) => (k === 1 ? RED : GREEN), judge: J({}) });
  assert.match(normal.calls.find((c) => /^r1:judge$/.test(c.label)).prompt, /concrete file paths relative to the repository root as git prints them \(src\/lib\/c\.js\): no glob, no directory, no leading \.\//);
  const one = await runTeam({ rounds: 1 }, { plan: () => two, check: () => GREEN, build: (rr, n) => ({ status: n === 'beta' ? 'partial' : 'done', worktree_path: `/w/${n}`, summary: '', notes: '', changed_files: true }) });
  assert.ok(!labels(one).some((l) => /judge-final/.test(l)), 'no builder can have merged later: no question');
});

test('recheck tip: an older tip with a new merge, and a moved tip without one, get the second try (an unchanged tip is accepted when the work was already merged: review9); the recheck never leaves the builder merged on a commit that is not in the tip', async () => {
  const first = (rr, items) => ({ ok: true, tip: sha(500), team_files: ['src/a.js'], builders: items.map((i) => (i.name === 'alpha' ? item('alpha', ['src/a.js']) : item(i.name, [], { note: 'no changes' }))) });
  const reply = (items, over) => ({ ok: true, tip: sha(900), team_files: ['src/a.js', 'src/b.js'], builders: items.map((i) => item(i.name, ['src/b.js'])), ...over });
  for (const [name, over] of [['older tip (the round start)', { tip: sha(1) }]]) {
    const r = await runTeam({ rounds: 1 }, { plan: () => two, check: () => GREEN, integ: (rr, items, p) => (/RECHECK/.test(p) ? reply(items, over) : first(rr, items)) });
    assert.ok(labels(r).includes('r1:integrate-recheck-retry'), name + ': ' + labels(r).join(' ')); assert.notEqual(r.result.status, 'done', name);
  }
  const r = await runTeam({ rounds: 1 }, { plan: () => two, check: () => GREEN, integ: (rr, items, p) => (/RECHECK/.test(p) ? reply(items, { builders: items.map((i) => item(i.name, [], { merged: false, committed: false, note: 'nothing' })) }) : first(rr, items)) });
  assert.ok(labels(r).includes('r1:integrate-recheck-retry'), 'a moved tip without any new merge: ' + labels(r).join(' '));
});

test('recheck: added_files, deleted_files and suspicious_lines of BOTH replies reach the protection (a skip marker in a new test, a deleted test)', async () => {
  const NEW = 'tests/helpers/new.test.ts', GONE = 'tests/helpers/gone.test.ts';
  const integ = (rr, items, p) => (/RECHECK/.test(p)
    ? { ok: true, tip: sha(900), team_files: ['src/a.js', NEW, 'src/b.js', 'src/c.js'], builders: items.map((i) => item(i.name, ['src/c.js'], { commit: sha(9) })) }
    : { ok: true, tip: sha(500), team_files: ['src/a.js', NEW, 'src/b.js'], builders: items.map((i) => (i.name === 'alpha' ? item('alpha', ['src/a.js', NEW], { left: ['?? src/c.js'], added_files: [NEW], deleted_files: [GONE], suspicious_lines: [`${NEW}:3:it.skip('x', () => 1)`] }) : item('beta', ['src/b.js']))) });
  const r = await runTeam({ rounds: 1 }, { plan: () => two, check: () => GREEN, integ });
  const kinds = (r.result.test_or_check_file_changes || []).map((e) => `${e.kind}:${e.file}`);
  assert.ok(kinds.some((k) => /^skip-marker-in-new-file:/.test(k) && k.includes(NEW)), 'the skip marker of the first reply, in a file ADDED by the first reply: ' + kinds.join(' '));
  assert.ok(kinds.some((k) => k.includes(GONE)), 'the deleted test of the first reply: ' + kinds.join(' '));
});

test('a builder that never merged anything and says it changed nothing is "not merged (it changed nothing)": never done; a plain disjoint glob pair stays apart', async () => {
  const integ = (rr, items) => ({ ok: true, tip: sha(1000 * rr), builders: items.map((i) => (i.name === 'alpha' ? item('alpha', ['src/a.js']) : item(i.name, [], { merged: false, committed: false, note: 'no changes' }))) });
  const r = await runTeam({ rounds: 1 }, { plan: () => two, check: () => GREEN, integ, build: build((rr, n) => n === 'alpha') });
  assert.equal(r.result.status, 'done_needs_review'); assert.match(r.result.reason, /beta is not merged \(it changed nothing\)/);
  const plan = { ...PLAN, workers: [{ name: 'alpha', assignment: 'a', owns: ['src/a.js'] }, { name: 'beta', assignment: 'b', owns: ['**/b.js'] }] };
  assert.deepEqual((await runTeam({ rounds: 1 }, { plan: () => plan })).result.deferred_builders, [], 'src/a.js against **/b.js: apart by the name');
});

test('build prompt and schema: changed_files is required and is taken from the printed git status', async () => {
  const r = await runTeam({ rounds: 1 }, { plan: () => two });
  const p = r.calls.find((c) => /^r1:alpha/.test(c.label)).prompt;
  assert.match(p, /changed_files \(true if git status --porcelain/); assert.match(p, /not from memory/);
  const b = r.calls.find((c) => /^r1:alpha/.test(c.label));
  assert.ok(b.opts && b.opts.schema && b.opts.schema.required.includes('changed_files') && b.opts.schema.properties.changed_files.type === 'boolean', 'required boolean field in the build schema');
});
