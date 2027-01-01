// node --test tests/workflows/team.review9.test.mjs (offline, stubbed agent(), real team.js + team-prompts.js): recheck outcomes, ownership overlap, porcelain forms, grants shown to the skeptic, compete/dirty-worktree endings.
import test from 'node:test';
import assert from 'node:assert/strict';
import { runTeam, PLAN, sha, SRC } from './harness.mjs';

const GREEN = { exit: 0, passed: 9, failed: 0 }, RED = { exit: 1, passed: 8, failed: 1 };
const item = (name, files, extra = {}) => ({ name, committed: files.length > 0, commit: sha(7), branch: 'team-work/t1/r1-' + name, files, added_files: [], deleted_files: [], suspicious_lines: [], lines_changed: files.length, merged: files.length > 0, conflict_files: [], left: [], note: '', ...extra });
const two = { ...PLAN, workers: [{ name: 'alpha', assignment: 'a', owns: ['src/a.js'] }, { name: 'beta', assignment: 'b', owns: ['src/b.js'] }] };
const J = (over) => (n, d) => ({ progress: true, done_claim: false, summary: 's', assignments: { alpha: 'a', beta: 'b' }, stop: [], add: [], grant: [], completed: [], ...(typeof over === 'function' ? over(n, d) : over) });
const labels = (r) => r.calls.map((c) => c.label);
const build = (changed) => (rr, n) => ({ status: 'done', worktree_path: `/w/${n}-${rr}`, summary: 'S-' + n, notes: '', changed_files: changed(rr, n) });
const OM = SRC.match(/^const norm = [\s\S]*?^const clash = .*$/m), { overlap, owned } = OM ? new Function(OM[0] + '; return { overlap, owned }')() : { overlap: () => assert.fail('the overlap helpers are missing') };

test('item 1: the recheck commits NEW changes to a file the first reply already listed and the merge is refused or conflicts: all its files are left behind, never done, also after an idle round 2', async () => {
  for (const second of [{ merged: false, conflict_files: [] }, { merged: false, conflict_files: ['src/a.js'] }]) {
    for (const rounds of [1, 2]) {
      const files = ['src/a.js', 'src/b.js'];
      const integ = (rr, items, p) => (rr === 2
        ? { ok: true, tip: sha(900), team_files: files, builders: items.map((i) => (i.name === 'beta' ? item('beta', ['src/b.js']) : item('alpha', [], { merged: false, committed: false, note: 'no changes' }))) }
        : /RECHECK/.test(p)
          ? { ok: true, tip: sha(500), team_files: files, builders: items.map((i) => item(i.name, ['src/a.js'], { commit: sha(9), ...second })) }
          : { ok: true, tip: sha(500), team_files: files, builders: items.map((i) => (i.name === 'alpha' ? item('alpha', ['src/a.js'], { left: [' M src/a.js'] }) : item('beta', ['src/b.js']))) });
      const r = await runTeam({ rounds }, { plan: () => two, integ, check: (k) => (k === 1 && rounds === 2 ? RED : GREEN), judge: J({}), build: build((rr, n) => rr === 1 || n === 'beta') });
      const why = JSON.stringify(second) + ' rounds ' + rounds + ': ' + r.result.reason;
      assert.equal(r.result.status, 'done_needs_review', why); assert.match(r.result.reason, /alpha is not merged/, why);
      assert.ok(r.result.kept_worktrees.some((k) => /NOT integrated/.test(k.why)), 'the worktree with the refused commit is kept: ' + why);
      if (rounds === 2 && second.conflict_files.length) assert.deepEqual(r.calls.find((c) => /^r1:judge$/.test(c.label)).data.builders.find((b) => b.name === 'alpha').conflicts, ['src/a.js'], 'the conflict of the recheck reaches the judge');
    }
  }
});

test('item 2: an "already merged" recheck keeps the tip; a changed existing test is then shown to the skeptic; the unchanged tip needs the files in team_files; the round-start tip is still refused', async () => {
  const T = 'tests/b.test.js';
  const first = (rr, items) => ({ ok: true, tip: sha(500), team_files: ['src/a.js'], builders: items.map((i) => (i.name === 'alpha' ? item('alpha', ['src/a.js']) : item(i.name, [], { note: 'no changes' }))) });
  const re = (items, over = {}) => ({ ok: true, tip: sha(500), team_files: ['src/a.js', T], builders: items.map((i) => item(i.name, [T], { commit: sha(9) })), ...over });
  const r = await runTeam({ rounds: 1 }, { plan: () => two, check: () => GREEN, integ: (rr, items, p) => (/RECHECK/.test(p) ? re(items) : first(rr, items)) });
  assert.deepEqual(labels(r).filter((l) => /recheck/.test(l)), ['r1:integrate-recheck'], 'accepted at once, no second try: ' + labels(r).join(' '));
  assert.ok(r.result.test_or_check_file_changes.some((e) => e.file === T), 'the changed test of the recheck is listed');
  assert.match(r.calls.find((c) => c.label === 'r1:skeptic').prompt, /tests\/b\.test\.js/, 'and shown to the skeptic');
  assert.equal(r.result.status, 'done_needs_review'); assert.match(r.result.reason, /tests\/b\.test\.js/);
  assert.equal(r.result.rounds, 1);
  const old = await runTeam({ rounds: 1 }, { plan: () => two, check: () => GREEN, integ: (rr, items, p) => (/RECHECK/.test(p) ? re(items, { tip: sha(1) }) : first(rr, items)) });
  assert.ok(labels(old).includes('r1:integrate-recheck-retry'), 'the round-start tip is refused'); assert.notEqual(old.result.status, 'done');
  // round 2: the file is already in the earlier team diff, so only the explicit rule can notice that team_files lacks it
  const f2 = (rr, items, p) => (rr === 1 ? { ok: true, tip: sha(500), team_files: ['src/a.js', 'src/b.js'], builders: items.map((i) => item(i.name, [`src/${i.name[0]}.js`])) }
    : /RECHECK/.test(p) ? { ok: true, tip: sha(1500), team_files: ['src/a.js'].concat(go.b ? ['src/b.js'] : []), builders: items.map((i) => item(i.name, ['src/b.js'], { commit: sha(9) })) }
      : { ok: true, tip: sha(1500), team_files: ['src/a.js', 'src/b.js'], builders: items.map((i) => (i.name === 'alpha' ? item('alpha', ['src/a.js']) : item('beta', [], { note: 'no changes' }))) });
  const go = { b: true }, run2 = () => runTeam({ rounds: 2 }, { plan: () => two, check: (k) => (k === 1 ? RED : GREEN), judge: J({}), integ: f2 });
  assert.ok(!labels(await run2()).some((l) => /r2:integrate-recheck-retry/.test(l)), 'files present: accepted');
  go.b = false; assert.ok(labels(await run2()).some((l) => /r2:integrate-recheck-retry/.test(l)), 'an unchanged tip without the merged files in team_files is refused');
});

test('item 3: overlap compares segment by segment; ordinary disjoint plans stay apart, truly overlapping ones overlap, in both directions', async () => {
  const apart = [['.editorconfig', '**/*.test.js'], ['.gitignore', '**/*.test.js'], ['.npmrc', '**/*.test.js'], ['.env', '**/*.test.js'], ['gradlew', '**/*.test.js'], ['src/user*.ts', 'src/order*.ts'], ['migrations/001_*', 'migrations/002_*'], ['src/lib', 'src/*.js'], ['docs', '*.md'], ['Makefile', '**/*.test.js'], ['Dockerfile', '**/*.ts'], ['src/a/**', 'src/b/**'], ['src/*.js', 'lib/*.js'], ['src/*.js', 'src/lib/**'], ['src/a.js', 'src/b.js'], ['src/**', 'tests/**'], ['src/a.js', '**/*.test.js']];
  const over = [['.config', '.config/x.json'], ['.config', '**/*.test.js'], ['src/MyApp.Core/**', '**/*.cs'], ['src/MyApp.Core', 'src/MyApp.Core/Api.cs'], ['conf.d', 'conf.d/x.conf'], ['src/**.ts', 'src/lib/x.ts'], ['src', '**/a.js'], ['src/**', 'src/a.js'], ['*.js', 'a*.js'], ['src/a.js', 'src/*.js'], ['src', 'src/*.js'], ['src/**', '**/a.js'], ['README.md', '**/*.md'], ['packages/a/**', 'packages/*/README.md'], ['src/api', 'src/*/index.ts'], ['src/a', 'src/a/b.js'], ['src/a.js', 'src/a.js']];
  for (const [a, b] of apart) for (const [x, y] of [[a, b], [b, a]]) assert.equal(overlap(x, y), false, `${x} vs ${y} are apart`);
  for (const [a, b] of over) for (const [x, y] of [[a, b], [b, a]]) assert.equal(overlap(x, y), true, `${x} vs ${y} overlap`);
  const mk = (o1, o2) => ({ ...PLAN, workers: [{ name: 'alpha', assignment: 'a', owns: o1 }, { name: 'beta', assignment: 'b', owns: o2 }] });
  for (const [o1, o2] of [[['Makefile'], ['**/*.test.js']], [['src/user*.ts'], ['src/order*.ts']]]) assert.deepEqual((await runTeam({ rounds: 1 }, { plan: () => mk(o1, o2) })).result.deferred_builders, [], JSON.stringify([o1, o2]));
  assert.deepEqual((await runTeam({ rounds: 1 }, { plan: () => mk(['src'], ['**/a.js']) })).result.deferred_builders, ['beta']);
});

test('item 4: the unintegrated mark clears when the merge covers what was left, whatever form git status printed it in (directory, rename, quoted, trimmed); a partial merge does not clear it', async () => {
  const mk = (left, later) => runTeam({ rounds: 3 }, { plan: () => two, check: (k) => (k < 3 ? RED : GREEN), judge: J({}), integ: (rr, items) => ({ ok: true, tip: sha(1000 * rr), builders: items.map((i) => (i.name === 'alpha' ? (rr === 1 ? item('alpha', ['src/a.js'], { left }) : item('alpha', later)) : item(i.name, ['src/b.js']))) }) });
  const kept = (r) => r.result.kept_worktrees.some((k) => /NOT integrated/.test(k.why));
  for (const [left, later] of [[['?? src/newdir/'], ['src/a.js', 'src/newdir/x.js']], [['R  src/old.js -> src/new.js'], ['src/a.js', 'src/new.js']], [['?? "src/my file.js"'], ['src/a.js', 'src/my file.js']], [['M src/feature.js'], ['src/a.js', 'src/feature.js']], [[' M src/feature.js'], ['src/a.js', 'src/feature.js']]]) {
    const r = await mk(left, later); assert.ok(!kept(r), `${left} cleared by ${later}: ` + r.result.reason);
  }
  for (const [left, later] of [[['?? src/newdir/'], ['src/a.js']], [['R  src/old.js -> src/new.js'], ['src/a.js', 'src/old.js']], [['?? "src/my file.js"'], ['src/a.js']], [['M src/feature.js'], ['src/a.js', 'src/featured.js']]]) {
    const r = await mk(left, later); assert.ok(kept(r), `${left} NOT cleared by ${later}: ` + r.result.reason); assert.notEqual(r.result.status, 'done');
  }
});

const DOCS = 'docs.md', REASON = 'the acceptance test needs docs.md and nobody owns it';
const grantRun = (skeptic) => runTeam({ rounds: 4 }, { plan: () => two, check: (k) => (k === 1 ? RED : GREEN), skeptic,
  judge: J((n) => (n === 1 ? { assignments: { beta: 'document it in docs.md' }, grant: [{ builder: 'beta', owns: [DOCS], reason: REASON }] } : { stop: ['alpha', 'beta'] })),
  integ: (rr, items) => ({ ok: true, tip: sha(1000 * rr), builders: items.map((i) => item(i.name, rr === 2 && i.name === 'beta' ? ['src/b.js', DOCS] : [`src/${i.name[0]}.js`])) }) });

test('item 5: the skeptic is shown every builder\'s ownership and every grant with its reason and round; a granted edit is not a breach, so the run no longer ends stopped on a green check', async () => {
  const sk = (n, head, prompt) => ({ objections: n === 2 && !prompt.includes(REASON) ? [{ severity: 'critical', file: DOCS, line: 1, claim: 'edited docs.md outside its owned file', failing_input: 'git diff', reproduced: true, evidence: 'beta owns src/b.js only', requirement: '' }] : [], verdicts: n === 2 ? [{ file: DOCS, verdict: 'legitimate', evidence: 'read the diff: two accurate lines the test requires' }] : [] });
  const r = await grantRun(sk);
  assert.equal(r.result.status, 'done', r.result.reason); assert.equal(r.result.rounds, 2);
  const p1 = r.calls.find((c) => c.label === 'r1:skeptic').prompt, p2 = r.calls.find((c) => c.label === 'r2:skeptic').prompt;
  assert.match(p1, /"builder": "alpha",\s+"status": "active",\s+"owns": \[\s+"src\/a\.js"/, 'ownership of every builder, also before any grant');
  const d2 = JSON.parse(p2.match(/OWNERSHIP AND GRANTS[^\n]*\n```json\n([\s\S]*?)\n```/)[1]);
  assert.deepEqual(d2.grants, [{ builder: 'beta', files: [DOCS], reason: REASON, round: 1 }]); assert.ok(d2.builders.find((b) => b.builder === 'beta').owns.includes(DOCS));
  assert.deepEqual(r.result.grants, [{ builder: 'beta', files: [DOCS], reason: REASON, round: 1 }], 'every grant is in the result, also when no edit followed it as a violation'); assert.match(p2, /reason of a grant is the judge's claim, not evidence/); assert.match(p2, /the TASK wins/); assert.match(p2, /NOT an ownership breach by itself/); assert.match(p2, /contradicts the TASK/); assert.match(p2, /the change itself is wrong/);
  assert.deepEqual(JSON.parse(p1.match(/OWNERSHIP AND GRANTS[^\n]*\n```json\n([\s\S]*?)\n```/)[1]).grants, []);
  // the judge still cannot remove a blocking objection: a real objection about the granted file stands
  const real = await grantRun((n) => ({ objections: n === 2 ? [{ severity: 'critical', file: DOCS, line: 1, claim: 'docs.md claims a function that does not exist', failing_input: 'node test.js', reproduced: true, evidence: 'x', requirement: '' }] : [], verdicts: [] }));
  assert.equal(real.result.status, 'stopped'); assert.match(real.result.reason, /docs\.md claims a function/);
});

test('item 6a: a compete winner that left files behind is not done; naming it', async () => {
  const plan = { mode: 'compete', reason: 'r', check: 'npm test', workers: [{ name: 'alpha', assignment: 'x', owns: [] }, { name: 'beta', assignment: 'y', owns: [] }] };
  const run = (left) => runTeam({ rounds: 1 }, { plan: () => plan, check: (r, h, n) => (n === 'beta' ? RED : GREEN), integ: (rr, items) => ({ ok: true, tip: sha(1), builders: items.map((i, k) => item(i.name, ['x.js'], { commit: sha(50 + k), merged: false, left: i.name === 'alpha' ? left : [] })) }) });
  const r = await run(['?? notes.txt']);
  assert.equal(r.result.status, 'done_needs_review', r.result.reason); assert.match(r.result.reason, /alpha won/); assert.match(r.result.reason, /left|not in the winning commit/);
  assert.equal((await run([])).result.status, 'done', 'the same run without files left is done');
});

test('item 6b: changed_files false, but cleanup finds a builder worktree with uncommitted changes: done_needs_review; ignored output (dist/) is not reported as dirty and does not', async () => {
  const integ = (rr, items) => ({ ok: true, tip: sha(1000 * rr), builders: items.map((i) => (rr === 1 || i.name === 'alpha' ? item(i.name, [`src/${i.name[0]}.js`]) : item(i.name, [], { merged: false, committed: false, note: 'no changes' }))) });
  const run = (dirty) => runTeam({ rounds: 4 }, { plan: () => two, integ, check: (k) => (k === 1 ? RED : GREEN), judge: J({}), build: build((rr, n) => rr === 1 || n === 'alpha'), cleanup: (entries) => ({ entries: entries.map((e) => ({ path: e.path, removed: !dirty(e), dirty_paths: dirty(e) ? ['?? scratch.txt'] : [], reason: dirty(e) ? 'uncommitted changes' : 'integrated' })), worktrees_after: ['/repo'] }) });
  const r = await run((e) => e.path === '/w/beta-2');
  assert.equal(r.result.status, 'done_needs_review', r.result.reason); assert.match(r.result.reason, /\/w\/beta-2/); assert.deepEqual(r.result.dirty_builder_worktrees, ['/w/beta-2']);
  const ok = await run(() => false); assert.equal(ok.result.status, 'done', ok.result.reason); assert.deepEqual(ok.result.dirty_builder_worktrees, []);
  const probe = await run((e) => e.kind === 'probe'); assert.equal(probe.result.status, 'done', 'a checker or skeptic worktree is not builder work');
  const c = ok.calls.find((x) => x.label === 'cleanup').prompt;
  assert.match(c, /dirty_paths = the lines that git -C path status --porcelain --no-renames -uall -- \. [^\n]*PRINTED/); assert.match(c, /ignored files such as dist\/ are never listed by it/);
});

test('item 7a: the files of the recheck are JOINED with those of the first reply: a changed existing test that only the first reply listed stays protected when the recheck merges the rest', async () => {
  const TF = 'tests/b.test.js';
  const integ = (rr, items, p) => (/RECHECK/.test(p)
    ? { ok: true, tip: sha(900), team_files: ['src/b.js', TF, 'src/a.js'], builders: items.map((i) => item(i.name, ['src/a.js'], { commit: sha(9) })) }
    : { ok: true, tip: sha(500), team_files: ['src/b.js'], builders: items.map((i) => (i.name === 'alpha' ? item('alpha', [TF], { merged: false, left: ['?? src/a.js'] }) : item('beta', ['src/b.js']))) });
  const r = await runTeam({ rounds: 1 }, { plan: () => two, check: () => GREEN, integ });
  assert.ok(r.result.test_or_check_file_changes.some((e) => e.file === TF), 'the changed test of the first reply is listed: ' + JSON.stringify(r.result.test_or_check_file_changes));
  assert.equal(r.result.status, 'done_needs_review', r.result.reason);
});

test('item 7b: a recheck that only reports a conflict (same commit, files already known) still leaves the builder unintegrated and keeps its worktree', async () => {
  const integ = (rr, items, p) => (/RECHECK/.test(p)
    ? { ok: true, tip: sha(500), team_files: ['src/a.js', 'src/b.js'], builders: items.map((i) => item(i.name, ['src/a.js'], { merged: false, conflict_files: ['src/a.js'] })) }
    : { ok: true, tip: sha(500), team_files: ['src/a.js', 'src/b.js'], builders: items.map((i) => (i.name === 'alpha' ? item('alpha', ['src/a.js'], { left: ['?? src/c.js'] }) : item('beta', ['src/b.js']))) });
  const r = await runTeam({ rounds: 1 }, { plan: () => two, check: () => GREEN, integ });
  assert.notEqual(r.result.status, 'done', r.result.reason); assert.ok(r.result.kept_worktrees.some((k) => /NOT integrated/.test(k.why)), 'kept: ' + JSON.stringify(r.result.kept_worktrees));
});

test('item 7c: compete: files left by a LOSER are not the winner\'s problem; a winner whose left files a later round merges is done', async () => {
  const plan = { mode: 'compete', reason: 'r', check: 'npm test', workers: [{ name: 'alpha', assignment: 'x', owns: [] }, { name: 'beta', assignment: 'y', owns: [] }] };
  const loser = await runTeam({ rounds: 1 }, { plan: () => plan, check: (r, h, n) => (n === 'beta' ? RED : GREEN), integ: (rr, items) => ({ ok: true, tip: sha(1), builders: items.map((i, k) => item(i.name, ['x.js'], { commit: sha(50 + k), merged: false, left: i.name === 'beta' ? ['?? notes.txt'] : [] })) }) });
  assert.equal(loser.result.status, 'done', loser.result.reason);
  const later = await runTeam({ rounds: 3 }, { plan: () => plan, judge: J({}), check: (r, h, n) => (r === 1 ? RED : GREEN), integ: (rr, items) => ({ ok: true, tip: sha(1), builders: items.map((i, k) => item(i.name, rr === 1 ? ['x.js'] : ['x.js', 'notes.txt'], { commit: sha(50 * rr + k), merged: false, left: rr === 1 && i.name === 'alpha' ? ['?? notes.txt'] : [] })) }) });
  assert.equal(later.result.status, 'done', later.result.reason);
});

test('item 7d: the cleanup schema asks for the dirty paths of every entry', async () => {
  const r = await runTeam({ rounds: 1 }, { plan: () => two, check: () => GREEN });
  assert.ok(r.calls.find((c) => c.label === 'cleanup').opts.schema.properties.entries.items.properties.dirty_paths, 'dirty_paths is part of the cleanup answer');
});

test('overlap: no pair of patterns that share a concrete file is ever reported as apart (brute force over a small universe of patterns and files)', () => {
  const pats = ['src', 'src/a', 'src/a.js', 'src/b.js', 'src/lib', 'src/lib/x.ts', 'src/*.js', 'src/**', 'src/**.ts', 'src/**/*.ts', '**/a.js', '**/*.test.js', '*.md', 'docs', 'README.md', 'Makefile', '.gitignore', '.env', 'conf.d', 'conf.d/x.conf', 'conf.d/*.conf', 'src/MyApp.Core', 'src/MyApp.Core/Api.cs', 'a*.js', '*.js', 'packages/*/README.md', 'packages/a/**', 'bin/tool', 'bin/*'];
  const files = ['src/a.js', 'src/b.js', 'src/a', 'src/lib/x.ts', 'src/lib/y.js', 'src/x.ts', 'src/a.test.js', 'a.js', 'b.js', 'x.test.js', 'README.md', 'docs/a.md', 'docs/README.md', 'Makefile', '.gitignore', '.env', 'conf.d/x.conf', 'conf.d/y.conf', 'src/MyApp.Core/Api.cs', 'src/MyApp.Core/Db.cs', 'packages/a/README.md', 'packages/a/x.js', 'bin/tool', 'bin/tool/run.sh', 'src/lib/deep/z.ts'];
  const missed = [];
  for (const a of pats) for (const b of pats) if (files.some((f) => owned(f, [a]) && owned(f, [b])) && !overlap(a, b)) missed.push(`${a} | ${b}`);
  assert.deepEqual(missed, []);
});

// ---- the cleanup reply names the dirty paths of a builder worktree (git status --porcelain), as the real step does
const byPath = (map) => (entries) => ({ entries: entries.map((e) => ({ path: e.path, removed: !(map[e.path] || []).length, dirty_paths: map[e.path] || [], reason: (map[e.path] || []).length ? 'uncommitted changes' : 'integrated' })), worktrees_after: ['/repo'] });
const wide = { ...PLAN, workers: [{ name: 'alpha', assignment: 'a', owns: ['src/a.js', 'src/feature.js', 'src/ż.js'] }, { name: 'beta', assignment: 'b', owns: ['src/b.js'] }] };
const cPlan = { mode: 'compete', reason: 'r', check: 'npm test', workers: [{ name: 'alpha', assignment: 'x', owns: [] }, { name: 'beta', assignment: 'y', owns: [] }] };
const cAdv = { advanceFiles: ['x.js'], teamFiles: () => ['x.js'] };
const cInteg = (over = () => ({})) => (rr, items) => ({ ok: true, tip: sha(1), builders: items.map((i, k) => item(i.name, ['x.js'], { commit: sha(50 * rr + k), merged: false, ...over(rr, i.name) })) });

test('item 2 (review 4): compete: a dirty LOSER does not downgrade a clean win; a dirty WINNER, also of a later round, does', async () => {
  const W = (n, rr) => `/repo/.scaffolding/worktrees/wt-${n}-${rr}`;
  const ok = await runTeam({ rounds: 1 }, { ...cAdv, plan: () => cPlan, integ: cInteg(), check: (r, h, n) => (n === 'beta' ? RED : GREEN), cleanup: byPath({ [W('beta', 1)]: ['?? scratch.txt'] }) });
  assert.equal(ok.result.status, 'done', ok.result.reason); assert.deepEqual(ok.result.dirty_builder_worktrees, []);
  const win = await runTeam({ rounds: 1 }, { ...cAdv, plan: () => cPlan, integ: cInteg(), check: (r, h, n) => (n === 'beta' ? RED : GREEN), cleanup: byPath({ [W('alpha', 1)]: ['?? scratch.txt'] }) });
  assert.equal(win.result.status, 'done_needs_review', win.result.reason); assert.deepEqual(win.result.dirty_builder_worktrees, [W('alpha', 1)]);
  const later = await runTeam({ rounds: 3 }, { ...cAdv, plan: () => cPlan, judge: J({}), integ: cInteg(), check: (r, h, n) => (r === 1 ? RED : n === 'beta' ? RED : GREEN), cleanup: byPath({ [W('alpha', 2)]: ['?? scratch.txt'], [W('beta', 1)]: ['?? other.txt'] }) });
  assert.equal(later.result.status, 'done_needs_review', later.result.reason); assert.deepEqual(later.result.dirty_builder_worktrees, [W('alpha', 2)], 'the winner of round 2, not the loser of round 1');
});

test('item 3 (review 4): files left in round 1 and merged in round 2 do not downgrade; any OTHER dirty file of that worktree still does', async () => {
  const OLD = '/w/alpha-1';
  const run = (dirty) => runTeam({ rounds: 3 }, { plan: () => wide, judge: J({}), check: (k) => (k === 1 ? RED : GREEN), build: (rr, n) => ({ status: 'done', worktree_path: `/w/${n}-${rr}`, summary: 's', notes: '', changed_files: true }), cleanup: byPath({ [OLD]: dirty }),
    integ: (rr, items) => ({ ok: true, tip: sha(1000 * rr), builders: items.map((i) => (i.name === 'alpha' ? (rr === 1 ? item('alpha', ['src/a.js'], { left: ['?? src/feature.js'] }) : item('alpha', ['src/a.js', 'src/feature.js'])) : item(i.name, ['src/b.js']))) }) });
  const ok = await run(['?? src/feature.js']); assert.equal(ok.result.status, 'done', ok.result.reason); assert.deepEqual(ok.result.dirty_builder_worktrees, []);
  const other = await run(['?? src/feature.js', '?? scratch.txt']); assert.equal(other.result.status, 'done_needs_review', other.result.reason); assert.deepEqual(other.result.dirty_builder_worktrees, [OLD]);
  const none = await run(['?? scratch.txt']); assert.equal(none.result.status, 'done_needs_review', none.result.reason);
});

test('item 4 (review 4): a compete builder that lost round 1 with leftovers and wins round 2 cleanly is done, without the false reason and without an extra round', async () => {
  const r = await runTeam({ rounds: 4 }, { ...cAdv, plan: () => cPlan, judge: J({}), check: (k, h, n) => (k === 1 ? (n === 'alpha' ? { exit: 1, passed: 6, failed: 3 } : RED) : GREEN), integ: cInteg((rr, n) => ({ left: rr === 1 && n === 'alpha' ? ['?? notes.txt'] : [] })) });
  assert.equal(r.result.status, 'done', r.result.reason); assert.equal(r.result.rounds, 2); assert.ok(!/won, but/.test(r.result.reason));
});

test('item 5 (review 4): the left file is cleared also when git diff prints the name in its quoted form', async () => {
  const mk = (later) => runTeam({ rounds: 3 }, { plan: () => ({ ...wide, workers: [{ ...wide.workers[0], owns: ['src/a.js', 'src/\\305\\274.js', '"src/\\305\\274.js"'] }, wide.workers[1]] }), check: (k) => (k < 3 ? RED : GREEN), judge: J({}), integ: (rr, items) => ({ ok: true, tip: sha(1000 * rr), builders: items.map((i) => (i.name === 'alpha' ? (rr === 1 ? item('alpha', ['src/a.js'], { left: ['?? "src/\\305\\274.js"'] }) : item('alpha', later)) : item(i.name, ['src/b.js']))) }) });
  const r = await mk(['src/a.js', '"src/\\305\\274.js"']); assert.ok(!r.result.kept_worktrees.some((k) => /NOT integrated/.test(k.why)), r.result.reason);
  const p = await mk(['src/a.js']); assert.ok(p.result.kept_worktrees.some((k) => /NOT integrated/.test(k.why)), 'still kept without it');
});

test('item 6 (review 4): a recheck that reports a conflict with no files leaves the conflicting files behind: an idle next round is not done', async () => {
  const integ = (rr, items, p) => (rr === 2 ? { ok: true, tip: sha(900), team_files: ['src/a.js', 'src/b.js'], builders: items.map((i) => (i.name === 'beta' ? item('beta', ['src/b.js']) : item('alpha', [], { merged: false, committed: false, note: 'no changes' }))) }
    : /RECHECK/.test(p) ? { ok: true, tip: sha(500), team_files: ['src/a.js', 'src/b.js'], builders: items.map((i) => item(i.name, [], { merged: false, committed: false, conflict_files: ['src/c.js'] })) }
      : { ok: true, tip: sha(500), team_files: ['src/a.js', 'src/b.js'], builders: items.map((i) => (i.name === 'alpha' ? item('alpha', ['src/a.js'], { left: ['?? src/c.js'] }) : item('beta', ['src/b.js']))) });
  const r = await runTeam({ rounds: 2 }, { plan: () => two, integ, check: (k) => (k === 1 ? RED : GREEN), judge: J({}), build: build((rr, n) => rr === 1 || n === 'beta') });
  assert.notEqual(r.result.status, 'done', r.result.reason); assert.ok(r.result.kept_worktrees.some((k) => /NOT integrated/.test(k.why)), JSON.stringify(r.result.kept_worktrees));
});

test('item 9 (review 4): in split mode the mark is cleared only by a MERGE: a later round that lists the left file without merging it keeps the worktree', async () => {
  const r = await runTeam({ rounds: 3 }, { plan: () => wide, check: (k) => (k < 3 ? RED : GREEN), judge: J({}), integ: (rr, items) => ({ ok: true, tip: sha(1000 * rr), builders: items.map((i) => (i.name === 'alpha' ? (rr === 1 ? item('alpha', ['src/a.js'], { left: ['?? src/feature.js'] }) : item('alpha', ['src/a.js', 'src/feature.js'], { merged: false })) : item(i.name, ['src/b.js']))) }) });
  assert.notEqual(r.result.status, 'done', r.result.reason); assert.ok(r.result.kept_worktrees.some((k) => /NOT integrated/.test(k.why)), 'kept: ' + JSON.stringify(r.result.kept_worktrees));
});

test('review 4, survivors: a glob is not "a directory" (src/* vs src/*/x.js are apart); in compete, leftovers of a round-1 winner that its round-2 WIN brought in no longer make the worktree dirty, but a round-2 win by someone else does not cover them', async () => {
  for (const [a, b] of [['src/*', 'src/*/x.js'], ['src/**.ts', 'lib/*/x.ts']]) for (const [x, y] of [[a, b], [b, a]]) assert.equal(overlap(x, y), false, `${x} vs ${y} are apart`);
  const W = (n, rr) => `/repo/.scaffolding/worktrees/wt-${n}-${rr}`;
  const run = (winner2) => runTeam({ rounds: 4 }, { advanceFiles: ['x.js', 'notes.txt'], teamFiles: () => ['x.js', 'notes.txt'], plan: () => cPlan, judge: J({}), integ: cInteg((rr, n) => ({ left: rr === 1 && n === 'alpha' ? ['?? notes.txt'] : [], files: rr === 2 && n === 'alpha' ? ['x.js', 'notes.txt'] : ['x.js'] })),
    check: (k, h, n) => (k === 1 ? (n === 'alpha' ? { exit: 1, passed: 8, failed: 1 } : { exit: 1, passed: 6, failed: 3 }) : (n === undefined || n === winner2) ? GREEN : RED), cleanup: byPath({ [W('alpha', 1)]: ['?? notes.txt'] }) });
  const own = await run('alpha'); assert.equal(own.result.status, 'done', own.result.reason); assert.deepEqual(own.result.dirty_builder_worktrees, []);
  const other = await run('beta'); assert.equal(other.result.status, 'done_needs_review', other.result.reason); assert.deepEqual(other.result.dirty_builder_worktrees, [W('alpha', 1)]);
});

// ---- review 5: every worktree remembers its own leftovers; only files that later reached the team branch are subtracted
const sG = { mode: 'solo', reason: '', check: 'npm test', workers: [] }, soloJ = () => ({ progress: true, done_claim: false, summary: 's', assignments: { solo: 'z' }, stop: [], add: [], grant: [], completed: [] });
const bld = (r, n) => ({ status: 'done', worktree_path: `/w/${n}-${r}`, summary: 's', notes: '', changed_files: true });
// solo: lefts[r-1] = what round r leaves, files[r-1] = what round r merges; green in the last round
const S = (lefts, files, cleanup) => { const n = files.length, acc = new Set(); return runTeam({ rounds: n + 1 }, { plan: () => sG, build: bld, judge: soloJ, skeptic: (r) => ({ exit: r < n ? 1 : 0, objections: [] }), check: (r) => (r < n ? { exit: 1, passed: 9 - (n - r), failed: n - r } : GREEN), cleanup,
  teamFiles: (r, x) => { x.builders.filter((b) => b.merged).forEach((b) => b.files.forEach((f) => acc.add(f))); return [...acc]; }, integ: (r, items) => ({ ok: true, tip: sha(1000 * r), builders: items.map((i) => item(i.name, files[Math.min(r, n) - 1], { left: lefts[r - 1] || [] })) }) }); };
const clean = (map, mod = (x) => x) => (entries) => mod({ entries: entries.map((e) => { const d = map[e.path] || []; return { path: e.path, removed: !d.filter((l) => l.trim()).length, dirty_paths: d, reason: d.length ? 'uncommitted changes' : 'ok' }; }), worktrees_after: ['/repo'] });
const one = (cl) => S([], [['s.js']], cl), edit = (f) => (o) => ({ ...o, entries: o.entries.map((e) => (e.path === '/w/solo-1' ? f(e) : e)).filter(Boolean) });
const OLD = { '/w/solo-1': ['?? z.js'] };

test('review 5: a directory entry held two files and only one was merged later: the worktree stays dirty (names are listed one by one: the integrator and cleanup use --no-renames -uall)', async () => {
  const both = ['?? src/new/x.js', '?? src/new/y.js'];
  const half = await S([both], [['s.js'], ['s.js', 'src/new/x.js']], clean({ '/w/solo-1': both })); assert.equal(half.result.status, 'done_needs_review', half.result.reason); assert.ok(half.result.kept_worktrees.some((k) => /NOT integrated/.test(k.why)), 'y.js was never merged: the worktree is kept, not offered for removal');
  const all = await S([both], [['s.js'], ['s.js', 'src/new/x.js', 'src/new/y.js']], clean({ '/w/solo-1': both })); assert.equal(all.result.status, 'done', all.result.reason);
  const dir = await S([['?? src/new/']], [['s.js'], ['s.js', 'src/new/x.js']], clean({ '/w/solo-1': ['?? src/new/x.js', '?? src/new/y.js'] })); assert.equal(dir.result.status, 'done_needs_review', 'the cleanup names the files one by one: y.js was never merged: ' + dir.result.reason);
  const covered = await S([['?? src/new/']], [['s.js'], ['s.js', 'src/new/x.js']], clean({ '/w/solo-1': ['?? src/new/'] })); assert.equal(covered.result.status, 'done', 'a leftover DIRECTORY is covered by files merged below it: ' + covered.result.reason);
});

test('review 5: a rename whose deletion was never merged keeps the worktree dirty; with --no-renames it is two entries', async () => {
  const lines = [' D src/old.js', '?? src/new.js'];
  const r = await S([lines], [['s.js'], ['s.js', 'src/new.js']], clean({ '/w/solo-1': lines })); assert.equal(r.result.status, 'done_needs_review', r.result.reason);
  const both = await S([lines], [['s.js'], ['s.js', 'src/new.js', 'src/old.js']], clean({ '/w/solo-1': lines })); assert.equal(both.result.status, 'done', both.result.reason);
  const p = (await runTeam({ rounds: 1 }, { plan: () => sG })).calls; assert.match(p.find((c) => /integrate$/.test(c.label)).prompt, /status --porcelain --no-renames -uall -- \./); assert.match(p.find((c) => c.label === 'cleanup').prompt, /dirty_paths = the lines that git -C path status --porcelain --no-renames -uall -- \./);
});

test('review 5: a cleanup reply that cannot prove the worktree is clean counts it as dirty: missing builder entry, wrong path, dirty_paths missing or not a list; a clean [""] and blank lines do not', async () => {
  const dirty = clean(OLD);
  for (const [name, cl] of [['entry missing', dirty && ((e) => edit(() => null)(dirty(e)))], ['wrong path', (e) => edit((x) => ({ ...x, path: x.path + '/' }))(dirty(e))], ['no dirty_paths, not removed', (e) => edit(({ dirty_paths, ...x }) => x)(dirty(e))], ['dirty_paths is a string', (e) => edit((x) => ({ ...x, dirty_paths: '?? z.js' }))(dirty(e))], ['dirty_paths is null', (e) => edit((x) => ({ ...x, dirty_paths: null }))(dirty(e))], ['no reply at all', () => null]]) {
    const r = await one(cl); assert.equal(r.result.status, 'done_needs_review', name + ': ' + r.result.reason);
  }
  const removed = await one((e) => edit(({ dirty_paths, ...x }) => ({ ...x, removed: true }))(clean({ '/w/solo-1': ['?? z.js'] })(e))); assert.equal(removed.result.status, 'done', 'an entry without dirty_paths that cleanup REMOVED was clean: ' + removed.result.reason);
  for (const [name, d] of [['[""]', ['']], ['blank lines', ['', '   ']], ['an ignored entry', ['!! dist/']]]) { const r = await one(clean({ '/w/solo-1': d })); assert.equal(r.result.status, 'done', name + ': ' + r.result.reason); }
});

test('review 5: leftovers of rounds 1 and 2 are all merged in round 3: done; if one of them is not, the worktree that holds it is dirty', async () => {
  const all = await S([['?? a1.js'], ['?? a2.js']], [['s.js'], ['s.js'], ['s.js', 'a1.js', 'a2.js']], clean({ '/w/solo-1': ['?? a1.js'], '/w/solo-2': ['?? a2.js'] })); assert.equal(all.result.status, 'done', all.result.reason);
  const part = await S([['?? a1.js'], ['?? a2.js']], [['s.js'], ['s.js'], ['s.js', 'a2.js']], clean({ '/w/solo-1': ['?? a1.js'], '/w/solo-2': ['?? a2.js'] })); assert.equal(part.result.status, 'done_needs_review', part.result.reason); assert.deepEqual(part.result.dirty_builder_worktrees, ['/w/solo-1']);
});

const KW = { mode: 'compete', reason: '', check: 'npm test', workers: [{ name: 'alpha', assignment: 'a', owns: [] }, { name: 'beta', assignment: 'b', owns: [] }] };
// compete: win[r-1] = who wins round r; files/lefts per builder and round
const K = (win, lefts, files, cleanup) => { const n = win.length; return runTeam({ rounds: n + 1 }, { plan: () => KW, build: bld, judge: () => ({ progress: true, done_claim: false, summary: 's', assignments: { alpha: 'x', beta: 'y' }, stop: [], add: [], grant: [], completed: [] }), skeptic: (r) => ({ exit: r < n ? 1 : 0, objections: [] }),
  check: (r, s, c) => { const q = Math.min(r, n); return c === win[q - 1] ? (q < n ? { exit: 1, passed: 9 - (n - q), failed: n - q } : GREEN) : { exit: 1, passed: 1, failed: 8 }; }, advance: (s) => ({ ok: true, reason: '', tip: s, team_files: ['x.js', 'n.txt', 'm.txt'] }), cleanup,
  integ: (r, items) => ({ ok: true, tip: sha(1), team_files: r > 1 ? ['x.js', 'n.txt', 'm.txt'] : [], builders: items.map((i) => item(i.name, (files[i.name] || [])[r - 1] || ['x.js'], { commit: sha(100 * r + (i.name === 'alpha' ? 1 : 2)), merged: false, left: (lefts[i.name] || [])[r - 1] || [] })) }) }); };

test('review 5: compete: a round-1 winner that left n.txt and then LOSES round 2 with other leftovers is not done; the leftovers of the round it won are judged on their own', async () => {
  const r = await K(['alpha', 'beta'], { alpha: [['?? n.txt'], ['?? m.txt']] }, {}, clean({ '/w/alpha-1': ['?? n.txt'], '/w/alpha-2': ['?? m.txt'] }));
  assert.equal(r.result.status, 'done_needs_review', r.result.reason); assert.match(r.result.reason, /alpha won, but/); assert.match(r.result.reason, /n\.txt/);
  const nothing = await K(['alpha', 'beta'], { alpha: [['?? n.txt']] }, {}, clean({ '/w/alpha-1': ['?? n.txt'] })); assert.equal(nothing.result.status, 'done_needs_review', nothing.result.reason);
});

test('review 5: compete: a leftover that sits in a LOSING round-2 commit is not brought in by it; a later win without it is not done; a later win that contains it is', async () => {
  const lost = await K(['alpha', 'beta', 'alpha'], { alpha: [['?? n.txt']] }, { alpha: [null, ['x.js', 'n.txt'], null] }, clean({ '/w/alpha-1': ['?? n.txt'] })); assert.equal(lost.result.status, 'done_needs_review', lost.result.reason);
  const won = await K(['alpha', 'alpha'], { alpha: [['?? n.txt']] }, { alpha: [null, ['x.js', 'n.txt']] }, clean({ '/w/alpha-1': ['?? n.txt'] })); assert.equal(won.result.status, 'done', won.result.reason);
});

test('review 5: a leftover directory covers the files merged below it, and only them; leftovers are subtracted per worktree, not from all of a builder\'s worktrees', async () => {
  const d = await S([['?? src/new/'], []], [['s.js'], ['s.js', 'src/new/x.js']], clean({ '/w/solo-1': ['?? src/new/'] })); assert.equal(d.result.status, 'done', 'a directory left, a file below it merged: ' + d.result.reason);
  const nd = await S([['?? src/new/'], []], [['s.js'], ['s.js', 'src/other/x.js']], clean({ '/w/solo-1': ['?? src/new/'] })); assert.equal(nd.result.status, 'done_needs_review', 'a file merged in another directory does not cover it: ' + nd.result.reason);
  const other = await S([['?? a1.js'], ['?? a2.js']], [['s.js'], ['s.js'], ['s.js', 'a2.js']], clean({ '/w/solo-1': ['?? a2.js'], '/w/solo-2': [] })); assert.equal(other.result.status, 'done_needs_review', 'a2.js was left in round 2 only: the round-1 worktree holding it is not covered by a merge of a2.js that the round-1 worktree never left: ' + other.result.reason);
});

test('review 5: `.config` is a directory name (it overlaps what lies below it); the planner is told to write an owned directory as dir/**, and that form is compared correctly with **/*.cs', async () => {
  assert.equal(overlap('.config', '.config/x.json'), true); assert.equal(overlap('.config/x.json', '.config'), true); assert.equal(overlap('.config', '**/*.test.js'), true, 'as a directory it may hold a.test.js'); assert.equal(overlap('.gitignore', '**/*.test.js'), false, 'a known rc/ignore name is a file'); assert.equal(overlap('.editorconfig', '**/*.test.js'), false, '.editorconfig is a file, .config is a directory: the name list needs a character before the suffix');
  for (const [x, y] of [['src/MyApp.Core/**', '**/*.cs'], ['**/*.cs', 'src/MyApp.Core/**']]) assert.equal(overlap(x, y), true, `${x} vs ${y}`);
  const p = (await runTeam({ rounds: 1 }, { plan: () => PLAN })).calls.find((c) => /^plan/.test(c.label)).prompt;
  assert.match(p, /Write an owned directory as dir\/\*\* \(for example src\/MyApp\.Core\/\*\*\)/);
});

test('review 5, survivors: a worktree released by a later merge is dirty unless ITS leftovers reached the team branch in a LATER round (same round and earlier rounds do not count); a quoted merged name counts; a leftover directory is covered only by files below it', async () => {
  // (1) same round: n.js was merged in round 1 and left again (changed after its commit); round 2 leaves a2.js, round 3 merges a2.js: the round-1 worktree is released but its n.js never reached the branch again
  const same = await S([['?? a1.js'], ['?? a2.js']], [['s.js', 'a1.js'], ['s.js'], ['s.js', 'a2.js']], clean({ '/w/solo-1': ['?? a1.js'], '/w/solo-2': ['?? a2.js'] })); assert.equal(same.result.status, 'done_needs_review', same.result.reason); assert.deepEqual(same.result.dirty_builder_worktrees, ['/w/solo-1']);
  // (2) earlier round: a2.js was merged in round 1 (before round 2 left it again); round 3 leaves a3.js, round 4 merges it
  const earlier = await S([[], ['?? a2.js'], ['?? a3.js']], [['s.js', 'a2.js'], ['s.js'], ['s.js'], ['s.js', 'a3.js']], clean({ '/w/solo-2': ['?? a2.js'], '/w/solo-3': ['?? a3.js'] })); assert.equal(earlier.result.status, 'done_needs_review', earlier.result.reason); assert.deepEqual(earlier.result.dirty_builder_worktrees, ['/w/solo-2']);
  // (3) a quoted name reported by cleanup is covered by the same name merged later, as git diff prints it (quoted)
  const Q = '"src/\\305\\274.js"', quoted = await S([['?? ' + Q], ['?? a2.js']], [['s.js'], ['s.js'], ['s.js', 'a2.js', Q]], clean({ '/w/solo-1': ['?? ' + Q], '/w/solo-2': ['?? a2.js'] })); assert.equal(quoted.result.status, 'done', quoted.result.reason);
  // (4) round 1 leaves a DIRECTORY, round 2 leaves a2.js, round 3 merges a2.js: a file elsewhere does not cover the directory, a file below it does
  const run = (merged) => S([['?? src/new/'], ['?? a2.js']], [['s.js'], ['s.js'], merged], clean({ '/w/solo-1': ['?? src/new/'], '/w/solo-2': ['?? a2.js'] }));
  const elsewhere = await run(['s.js', 'a2.js', 'src/other/x.js']); assert.equal(elsewhere.result.status, 'done_needs_review', elsewhere.result.reason); assert.deepEqual(elsewhere.result.dirty_builder_worktrees, ['/w/solo-1']);
  const below = await run(['s.js', 'a2.js', 'src/new/x.js']); assert.equal(below.result.status, 'done', below.result.reason);
});
