// node --test tests/workflows/team.review7.test.mjs (offline, stubbed agent(), real team.js + team-prompts.js): a false "done" must not come out of a judge statement, a recheck, a grant or a failed next round.
import test from 'node:test';
import assert from 'node:assert/strict';
import { runTeam, PLAN, sha } from './harness.mjs';

const GREEN = { exit: 0, passed: 9, failed: 0 }, RED = { exit: 1, passed: 8, failed: 1 };
const item = (name, files, extra = {}) => ({ name, committed: files.length > 0, commit: sha(7), branch: 'team-work/t1/r1-' + name, files, added_files: [], deleted_files: [], suspicious_lines: [], lines_changed: files.length, merged: files.length > 0, conflict_files: [], left: [], note: '', ...extra });
const two = { ...PLAN, workers: [{ name: 'alpha', assignment: 'a', owns: ['src/a.js'] }, { name: 'beta', assignment: 'b', owns: ['src/b.js'] }] };
const J = (over) => (n, d) => ({ progress: true, done_claim: false, summary: 's', assignments: { alpha: 'next a' }, stop: [], add: [], grant: [], completed: [], ...(typeof over === 'function' ? over(n, d) : over) });
const labels = (r) => r.calls.map((c) => c.label);
const mine = (touch) => (rr, items) => ({ ok: true, tip: sha(1000 * rr), builders: items.map((i) => item(i.name, (touch[rr] && touch[rr][i.name]) || [`src/${i.name[0]}.js`], (touch.extra && touch.extra[rr] && touch.extra[rr][i.name]) || {})) });
const COMPLETED = [{ builder: 'beta', by: 'alpha', reason: 'alpha merged the rest' }];
const betaPartial = (rr, n) => ({ status: n === 'beta' && rr === 1 ? 'partial' : 'done', worktree_path: `/w/${n}-${rr}`, summary: 'S-' + n, notes: '' });

test('completed: accepted only for a builder that RAN and ended partial/failed, without conflict or unintegrated work, and only when the named builder merged work AFTER that point', async () => {
  const base = { plan: () => two, build: betaPartial, check: (n) => (n === 1 ? RED : GREEN) };
  const honest = await runTeam({ rounds: 3 }, { ...base, judge: J((n) => (n === 2 ? { stop: ['beta'], completed: COMPLETED } : n === 1 ? { stop: ['beta'] } : {})) });
  assert.equal(honest.result.status, 'done_needs_review', 'the statement is accepted but never read as "all builders merged": the human sees it');
  assert.match(honest.result.reason, /beta ended partial.*completed by alpha.*alpha merged the rest/s); assert.ok(!/all builders merged/.test(honest.result.reason));
  assert.deepEqual(honest.result.completed_statements.map((c) => [c.builder, c.by]), [['beta', 'alpha']]);
  const conflict = await runTeam({ rounds: 4 }, { ...base, check: (n) => (n < 3 ? RED : GREEN), integ: mine({ extra: { 1: { beta: { merged: false, conflict_files: ['src/b.js'] } } } }), judge: J((n) => (n === 1 ? { stop: ['beta'], completed: COMPLETED } : {})) });
  assert.notEqual(conflict.result.status, 'done'); assert.match(conflict.result.reason, /beta/); assert.match(JSON.stringify(conflict.calls.filter((c) => /judge/.test(c.label)).map((c) => c.data.notices)), /completed beta rejected/);
  const deferred = await runTeam({ rounds: 3 }, { plan: () => ({ ...PLAN, workers: [{ name: 'alpha', assignment: 'a', owns: ['src/a.js'] }, { name: 'beta', assignment: 'b', owns: ['src/a.js'] }] }), check: (n) => (n === 1 ? RED : GREEN), judge: J((n) => (n === 1 ? { completed: COMPLETED } : {})) });
  assert.notEqual(deferred.result.status, 'done', 'a deferred builder never ran: nobody completed its work');
  const early = await runTeam({ rounds: 3 }, { ...base, build: () => ({ status: 'done', worktree_path: '/w/x', summary: '', notes: '' }), integ: mine({ 2: { alpha: [] }, extra: { 2: { alpha: { merged: false, committed: false } } } }), judge: J((n) => (n === 2 ? { stop: ['beta'], completed: COMPLETED } : n === 1 ? { stop: ['beta'] } : {})) });
  assert.ok(!/completed by/.test(early.result.reason || ''), 'a statement about a builder that did not end partial/failed is rejected');
});

test('completed: a statement made BEFORE the named builder merged anything afterwards is not enough; never reset by a new round of the same builder', async () => {
  const noWork = await runTeam({ rounds: 4 }, { plan: () => two, build: betaPartial, check: (n) => (n === 1 ? RED : GREEN), integ: mine({ 2: { alpha: [] }, 3: { alpha: [] }, extra: { 2: { alpha: { merged: false, committed: false } }, 3: { alpha: { merged: false, committed: false } } } }), judge: J((n) => (n === 2 ? { stop: ['beta'], completed: COMPLETED } : n === 1 ? { stop: ['beta'] } : {})) });
  assert.notEqual(noWork.result.status, 'done');
  const again = await runTeam({ rounds: 4 }, { plan: () => two, build: (rr, n) => ({ status: n === 'beta' && rr <= 9 ? 'partial' : 'done', worktree_path: `/w/${n}-${rr}`, summary: '', notes: '' }), check: (n) => (n < 3 ? RED : GREEN), judge: J((n) => (n === 1 ? { completed: COMPLETED } : { assignments: { alpha: 'a', beta: 'b' } })) });
  assert.ok(/beta ended partial/.test(again.result.reason || ''), 'beta ended partial again in round 2: the earlier statement no longer covers it: ' + again.result.reason);
});

test('completed is the only open point on a green round: the judge is asked once before settling, so an honest completion is not lost', async () => {
  const r = await runTeam({ rounds: 3 }, { plan: () => two, build: betaPartial, check: () => GREEN, judge: J((n, d) => ({ stop: ['beta'], completed: COMPLETED })) });
  assert.equal(labels(r).filter((l) => /^r1:judge/.test(l)).length, 1, 'asked once in round 1 although the round was green');
  assert.match(r.result.reason, /completed by alpha/); assert.equal(r.result.verified, false);
  const none = await runTeam({ rounds: 3 }, { plan: () => two, build: betaPartial, check: () => GREEN, judge: J({ stop: ['beta'] }) });
  assert.match(none.result.reason, /beta ended partial/);
});

test('recheck: its reply is COMBINED with the first one: a shorter team_files or merged:false for merged work cannot hide a changed existing test', async () => {
  const PROTECTED = 'tests/helpers/app.test.ts';
  const first = (rr, items) => ({ ok: true, tip: sha(500 * rr), team_files: rr === 1 ? ['src/a.js', PROTECTED] : ['src/a.js', PROTECTED, 'src/b.js', 'src/c.js'], builders: items.map((i) => (i.name === 'alpha' ? item('alpha', ['src/a.js', PROTECTED]) : rr === 1 ? item(i.name, [], { note: 'no changes' }) : item(i.name, ['src/b.js']))) });
  const mk = (second) => runTeam({ rounds: 2 }, { plan: () => two, check: () => GREEN, integ: (rr, items, p) => (/RECHECK/.test(p) ? second(items) : first(rr, items)) });
  const shorter = await mk((items) => ({ ok: true, tip: sha(900), team_files: ['src/b.js'], builders: items.map((i) => item(i.name, ['src/b.js'])) }));
  assert.notEqual(shorter.result.status, 'done', 'team_files that lost the changed test'); assert.match(shorter.result.reason + JSON.stringify(shorter.result.check_problems), /integration|team diff|app\.test\.ts/);
  const flip = await mk((items) => ({ ok: true, tip: sha(900), team_files: ['src/a.js', 'src/b.js'], builders: items.map((i) => item(i.name, ['src/b.js'])) }));
  assert.notEqual(flip.result.status, 'done');
  const okay = await mk((items) => ({ ok: true, tip: sha(900), team_files: ['src/a.js', PROTECTED, 'src/b.js'], builders: items.map((i) => item(i.name, ['src/b.js'])) }));
  assert.ok(okay.result.status !== 'stopped', okay.result.reason);
  const merged = await mk((items) => ({ ok: true, tip: sha(900), team_files: ['src/a.js', PROTECTED, 'src/b.js'], builders: items.map((i) => item(i.name, ['src/b.js'])) }));
  assert.match(JSON.stringify(merged.result.protected_file_verdicts) + merged.result.reason, /app\.test\.ts/, 'the changed existing test stays visible to the skeptic and the human');
});

test('grant: concrete normalised file paths only: no glob, no ".", no "src//a.js" or "src/./a.js" as given; no overlap with an active builder', async () => {
  const bad = ['**/a.js', 'src/**', '.', './', 'src//a.js', 'src/./a.js', 'src/*.js', '', '/abs/x'];
  for (const owns of bad) {
    const r = await runTeam({ rounds: 3 }, { plan: () => two, check: () => RED, integ: mine({ 2: { alpha: ['src/b.js'] } }), judge: J((n) => (n === 1 ? { stop: ['beta'], grant: [{ builder: 'alpha', owns: [owns], reason: 'r' }] } : {})) });
    assert.deepEqual(r.result.granted_out_of_scope, [], JSON.stringify(owns)); assert.match(JSON.stringify(r.calls.filter((c) => /judge/.test(c.label)).map((c) => c.data.notices)), /grant to alpha rejected/, JSON.stringify(owns));
  }
  const glob = await runTeam({ rounds: 3 }, { plan: () => two, check: () => RED, integ: mine({ 2: { alpha: ['src/b.js'] } }), judge: J({ grant: [{ builder: 'alpha', owns: ['**/b.js'], reason: 'beta is active' }] }) });
  assert.deepEqual(glob.result.granted_out_of_scope, []);
  const ok = await runTeam({ rounds: 3 }, { plan: () => two, check: () => RED, integ: mine({ 1: { alpha: ['src/b.js'] } }), judge: J((n) => (n === 1 ? { stop: ['beta'], grant: [{ builder: 'alpha', owns: ['src/b.js'], reason: 'beta stopped' }] } : {})) });
  assert.deepEqual(ok.result.granted_out_of_scope.map((g) => g.file), ['src/b.js']);
});

test('build prompt: a builder with unintegrated work of its own may read and take over exactly that one named kept worktree; nothing else', async () => {
  const four = { mode: 'split', reason: '', check: 'npm test', workers: [{ name: 'alpha', assignment: 'a', owns: ['src/a.js'] }, { name: 'beta', assignment: 'b', owns: ['src/b.js'] }] };
  const r = await runTeam({ rounds: 3 }, { plan: () => four, check: () => RED, integ: (rr, items, p) => ({ ok: true, tip: sha(500), builders: items.map((i) => item(i.name, [], { note: 'no changes' })) }) });
  const b2 = r.calls.find((c) => /^r2:alpha/.test(c.label)); assert.ok(b2, 'alpha builds again in round 2');
  assert.match(b2.prompt, /UNINTEGRATED WORK OF YOUR OWN/); assert.match(b2.prompt, /\/w\/alpha-1|wt-alpha-1/); assert.match(b2.prompt, /read it and take over its changes \(cherry-pick|copy the files\)/); assert.match(b2.prompt, /that one worktree only/);
  const first = r.calls.find((c) => /^r1:alpha/.test(c.label)); assert.ok(!/UNINTEGRATED WORK OF YOUR OWN/.test(first.prompt), 'only when the work exists');
});

test('NOT integrated is cleared once that work was really merged later; a worktree is listed once, never in both lists', async () => {
  const integ = (rr, items) => ({ ok: true, tip: sha(1000 * rr), builders: items.map((i) => (rr === 1 ? item(i.name, [], { note: 'no changes' }) : item(i.name, [`src/${i.name[0]}.js`]))) });
  const r = await runTeam({ rounds: 3 }, { plan: () => two, check: (n) => (n < 3 ? RED : GREEN), integ, judge: J({ assignments: { alpha: 'a', beta: 'b' } }) });
  assert.ok(!/NOT integrated|could not see/.test(r.result.reason || ''), r.result.reason);
  assert.ok(r.result.kept_worktrees.every((k) => !/NOT integrated/.test(k.why)), 'no stale mark once the work was merged');
  assert.ok(!/UNINTEGRATED WORK OF YOUR OWN/.test(r.calls.find((c) => /^r3:alpha/.test(c.label)).prompt), 'the offer to take over ends when the work was merged');
  const paths = [...r.result.kept_worktrees.map((k) => k.path), ...r.result.other_worktrees_to_review];
  assert.equal(new Set(paths).size, paths.length, 'a path appears once: ' + paths.join(' '));
});

test('finished work the integrator cannot see is reported also when the builder merged something EARLIER', async () => {
  const integ = (rr, items) => ({ ok: true, tip: sha(1000 * rr), builders: items.map((i) => (rr === 1 ? item(i.name, [`src/${i.name[0]}.js`]) : item(i.name, [], { note: 'no changes' }))) });
  const r = await runTeam({ rounds: 2 }, { plan: () => two, check: (n) => (n === 1 ? RED : GREEN), integ, judge: J({ assignments: { alpha: 'a', beta: 'b' } }) });
  assert.notEqual(r.result.status, 'done'); assert.match(r.result.reason, /reported finished work/);
  assert.ok(r.result.kept_worktrees.some((k) => /NOT integrated/.test(k.why)), 'kept on purpose');
});

test('a green, clean run whose only open point is an out-of-scope file ends done_needs_review also when the judge fails twice or all next-round builders fail; red or a standing objection never becomes that', async () => {
  const touch = { 1: { alpha: ['src/a.js', 'tests/new.sh'] } };
  const dead = await runTeam({ rounds: 3 }, { plan: () => two, check: () => GREEN, integ: mine(touch), judge: () => null });
  assert.equal(dead.result.status, 'done_needs_review', dead.result.reason); assert.match(dead.result.reason, /tests\/new\.sh/); assert.equal(dead.result.verified, false);
  const all = await runTeam({ rounds: 3 }, { plan: () => two, check: () => GREEN, integ: mine(touch), build: (rr) => (rr === 1 ? { status: 'done', worktree_path: '/w/x' + rr, summary: '', notes: '' } : { status: 'failed', worktree_path: '', summary: '', notes: '' }), judge: J({ assignments: { alpha: 'a', beta: 'b' } }) });
  assert.equal(all.result.status, 'done_needs_review', all.result.reason);
  const red = await runTeam({ rounds: 3 }, { plan: () => two, check: () => RED, integ: mine(touch), judge: () => null });
  assert.equal(red.result.status, 'stopped'); assert.match(red.result.reason, /judge_failed_twice/);
  const MAJOR = { severity: 'major', file: 'src/a.js', line: 3, claim: 'x', failing_input: 'i', reproduced: true, evidence: 'e', requirement: '' };
  const obj = await runTeam({ rounds: 3 }, { plan: () => two, check: () => GREEN, integ: mine(touch), skeptic: () => ({ objections: [MAJOR] }), judge: () => null });
  assert.equal(obj.result.status, 'stopped');
});

test('the child workflow failing AFTER setup: the real cause is in the reason, not just "all_builders_failed"', async () => {
  const r = await runTeam({ rounds: 2 }, { plan: () => two, check: () => GREEN, prompts: (a, real) => { if (a.step === 'build') throw new Error('workflow scaffolding:team-prompts crashed: ENOENT'); return real(); } });
  assert.equal(r.result.status, 'stopped'); assert.match(r.result.reason, /all_builders_failed/); assert.match(r.result.reason, /scaffolding:team-prompts could not be loaded or returned no prompt .*ENOENT/);
});

test('completed: every rejection reason stands on its own (done-but-unmerged, stuck, conflicted, no reason), an accepted statement is dropped when the builder runs again', async () => {
  const bp = (status) => (rr, n) => ({ status: n === 'beta' && rr === 1 ? status : 'done', worktree_path: `/w/${n}-${rr}`, summary: '', notes: '' });
  const late = (extra, over = {}) => runTeam({ rounds: 5 }, { plan: () => two, build: bp('partial'), check: (n) => (n < 3 ? RED : GREEN), integ: mine({ extra: { 1: { beta: extra } } }), judge: J((n) => (n === 1 ? { stop: ['beta'] } : n === 2 ? { completed: [{ builder: 'beta', by: 'alpha', reason: 'alpha did it', ...over }] } : {})) });
  const noticeOf = (r) => JSON.stringify(r.calls.filter((c) => /judge/.test(c.label)).map((c) => c.data.notices));
  const control = await late({}); assert.equal(control.result.completed_statements.length, 1);
  const conflict = await late({ merged: false, conflict_files: ['src/b.js'] }); assert.equal(conflict.result.completed_statements.length, 0); assert.match(conflict.result.reason, /beta ended partial/); assert.ok(!/completed by/.test(conflict.result.reason));
  const stuck = await late({ files: [], committed: false, merged: false, note: 'no changes' }); assert.equal(stuck.result.completed_statements.length, 0); assert.match(stuck.result.reason, /beta ended partial/); assert.ok(!/completed by/.test(stuck.result.reason));
  const noWhy = await late({}, { reason: '' }); assert.equal(noWhy.result.completed_statements.length, 0); assert.ok(!/completed by/.test(noWhy.result.reason));
  const doneNotMerged = await runTeam({ rounds: 5 }, { plan: () => two, check: (n) => (n < 3 ? RED : GREEN), integ: mine({ extra: { 1: { beta: { merged: false } } } }), judge: J((n) => (n === 1 ? { stop: ['beta'] } : n === 2 ? { completed: COMPLETED } : {})) });
  assert.equal(doneNotMerged.result.completed_statements.length, 0); assert.match(doneNotMerged.result.reason, /beta is not merged/);
  const again = await runTeam({ rounds: 6 }, { plan: () => two, build: (rr, n) => ({ status: n === 'beta' && rr !== 2 ? 'partial' : 'done', worktree_path: `/w/${n}-${rr}`, summary: '', notes: '' }), check: (n) => (n < 3 ? RED : GREEN), judge: J((n) => (n === 1 ? { stop: ['beta'] } : n === 2 ? { completed: COMPLETED, assignments: { alpha: 'a', beta: 'b' } } : { assignments: { alpha: 'a', beta: 'b' } })) });
  assert.equal(again.result.completed_statements.length, 1); assert.match(again.result.reason, /beta ended partial/); assert.ok(!/completed by alpha/.test(again.result.reason), 'the old statement does not cover the new partial result: ' + again.result.reason);
});

test('recheck: a merged first reply with files left stays merged with its files when the recheck reply is empty; files of both replies are kept (a changed test stays visible)', async () => {
  const PROTECTED = 'tests/helpers/app.test.ts';
  const integ = (rr, items, p) => (/RECHECK/.test(p)
    ? { ok: true, tip: sha(500), team_files: ['src/a.js', PROTECTED, 'src/b.js'], builders: items.map((i) => item(i.name, [], { merged: false, committed: false, note: 'nothing more' })) }
    : { ok: true, tip: sha(500), team_files: ['src/a.js', PROTECTED, 'src/b.js'], builders: items.map((i) => (i.name === 'alpha' ? item('alpha', ['src/a.js', PROTECTED], { left: ['src/a2.js'] }) : item('beta', ['src/b.js']))) });
  const r = await runTeam({ rounds: 2 }, { plan: () => two, check: () => GREEN, integ });
  assert.ok(!/alpha is not merged/.test(r.result.reason), r.result.reason);
  assert.match(JSON.stringify(r.result.protected_file_verdicts) + r.result.reason, /app\.test\.ts/, 'the files of the first reply stay');
});

test('a kept worktree that is also in worktrees_after is listed once (kept), not again among the other worktrees', async () => {
  const kept = '/repo/.scaffolding/worktrees/wt-alpha-1';
  const r = await runTeam({ rounds: 2 }, { plan: () => two, check: () => RED, integ: (rr, items) => ({ ok: true, tip: sha(500), builders: items.map((i) => item(i.name, [], { note: 'no changes' })) }), cleanup: (entries) => ({ entries: entries.map((e) => ({ path: e.path, removed: true, reason: 'integrated' })), worktrees_after: ['/repo', kept] }) });
  assert.ok(r.result.kept_worktrees.some((k) => k.path === kept), 'kept');
  assert.ok(!r.result.other_worktrees_to_review.includes(kept), 'not listed twice');
});
