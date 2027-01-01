// node --test tests/workflows/team.integrate.test.mjs (offline): the integrator that reported "no changes" for finished work (four builders, round 1).
import test from 'node:test';
import assert from 'node:assert/strict';
import { runTeam, PLAN, sha } from './harness.mjs';

const GREEN = { exit: 0, passed: 9, failed: 0 }, RED = { exit: 1, passed: 8, failed: 1 };
const item = (name, files, extra = {}) => ({ name, committed: files.length > 0, commit: sha(7), branch: 'team-work/t1/r1-' + name, files, added_files: [], deleted_files: [], suspicious_lines: [], lines_changed: files.length * 100, merged: files.length > 0, conflict_files: [], left: [], note: '', ...extra });
const four = { mode: 'split', reason: 'four ports', check: 'npm test', workers: ['a', 'b', 's', 'n'].map((n) => ({ name: 'port-' + n, assignment: 'port ' + n, owns: [`hooks/${n}/**`] })) };
const own = (i) => [`hooks/${i.name.slice(5)}/port.sh`];
const solo = { mode: 'solo', reason: '', check: 'npm test', workers: [] };
const SILENT = (rr, items) => ({ ok: true, tip: sha(500), builders: items.map((i) => item(i.name, [], { note: 'no changes' })) });
const GOOD = (rr, items) => ({ ok: true, tip: sha(1000 * rr + 1), builders: items.map((i) => item(i.name, own(i))) });
const labels = (r) => r.calls.map((c) => c.label);
const judges = (r) => labels(r).filter((l) => /judge/.test(l)).length;

test('integrator: the first integrator says "no changes" for all four builders, the recheck finds the work: the run continues with it, no judge round is spent', async () => {
  const r = await runTeam({ rounds: 3, workers: 4 }, { plan: () => four, check: () => GREEN, integ: (rr, items, p) => (/RECHECK/.test(p) ? GOOD(rr, items) : SILENT(rr, items)) });
  assert.equal(r.result.status, 'done', r.result.reason); assert.equal(judges(r), 0, 'no judge round'); assert.equal(r.result.rounds, 1);
  assert.deepEqual(labels(r).filter((l) => /integrate/.test(l)), ['r1:integrate', 'r1:integrate-recheck']);
  const second = r.calls.find((c) => c.label === 'r1:integrate-recheck'), items = second.items;
  assert.equal(items.length, 4); assert.ok(items.every((i) => i.recheck === true && /port|summary|SUMMARY/i.test(i.builder_summary)), 'the summary of the builder is given as data'); assert.match(second.prompt, /RECHECK \(it replaces steps 2, 3 and 5 for every item marked recheck\)/); assert.match(second.prompt, /PRINTED status/);
  assert.equal(r.result.tip, sha(1001), 'tip and team_files come from the later reply');
});

test('only the suspicious items are rechecked; the good ones keep their first answer; the merged reply names every builder once', async () => {
  const first = (rr, items) => ({ ok: true, tip: sha(500), builders: items.map((i) => (i.name === 'port-a' ? item(i.name, [], { note: 'no changes' }) : item(i.name, own(i)))) });
  const r = await runTeam({ rounds: 2, workers: 4 }, { plan: () => four, check: () => GREEN, integ: (rr, items, p) => (/RECHECK/.test(p) ? { ok: true, tip: sha(2000), builders: items.map((i) => item(i.name, own(i))) } : first(rr, items)) });
  assert.equal(r.result.status, 'done', r.result.reason); assert.deepEqual(r.calls.find((c) => c.label === 'r1:integrate-recheck').items.map((i) => i.name), ['port-a']);
});

test('non-empty `left` after the commit is suspicious too: the recheck is asked, and a clean second answer is accepted', async () => {
  const dirty = (rr, items) => ({ ok: true, tip: sha(500), builders: items.map((i) => item(i.name, own(i), { left: [' M hooks/x.sh', '?? hooks/new.sh'] })) });
  const GOOD = (rr, items) => ({ ok: true, tip: sha(500), builders: items.map((i) => item(i.name, own(i))) });
  const r = await runTeam({ rounds: 2, workers: 4 }, { plan: () => four, check: () => GREEN, integ: (rr, items, p) => (/RECHECK/.test(p) ? GOOD(rr, items) : dirty(rr, items)) });
  assert.equal(r.result.status, 'done', r.result.reason); assert.equal(labels(r).filter((l) => /integrate-recheck/.test(l)).length, 1);
});

test('a builder that truly changed nothing costs one extra cheap call and nothing else (its earlier work is merged, or it is one of several)', async () => {
  const mixed = (rr, items, p) => ({ ok: true, tip: sha(1000 * rr), builders: items.map((i) => (i.name === 'port-n' ? item(i.name, [], { note: 'no changes' }) : item(i.name, own(i)))) });
  const r = await runTeam({ rounds: 2, workers: 4 }, { plan: () => four, check: () => GREEN, integ: mixed });
  assert.equal(labels(r).filter((l) => /^r1:.*recheck/.test(l)).length, 1, 'one recheck in round 1'); assert.ok(r.result.status.startsWith('done'), r.result.reason);
});

test('second failure: still no work seen although the builder claimed it: NOT reported as "no changes" but as unintegrated finished work, the worktree is kept, the judge is told the work exists', async () => {
  const r = await runTeam({ rounds: 2, workers: 4 }, { plan: () => four, check: () => RED, integ: SILENT });
  const bad = r.result.history[0].builders;
  assert.notEqual(r.result.status, 'done'); assert.ok(r.result.kept_worktrees.some((k) => /NOT integrated/.test(k.why)), 'kept on purpose, with the reason');
  const j = r.calls.find((c) => /r1:judge/.test(c.label)); assert.ok(j, 'the judge is asked');
  assert.ok(j.data.builders.every((b) => /reported finished work.*should exist in .*kept.*before ordering a rewrite/.test(b.unintegrated_work)), JSON.stringify(j.data.builders[0]));
  assert.ok(j.data.not_done_because.every((t) => /not merged: it reported finished work that the integrator could not see/.test(t)), JSON.stringify(j.data.not_done_because));
  assert.ok(!r.calls.find((c) => c.label === 'cleanup').entries.some((e) => e.kind === 'builder' && /wt-port/.test(e.path)), 'the worktrees with unintegrated work are not offered to cleanup');
  assert.ok(bad.length === 4);
});

test('`left` still not empty after the recheck: finished work that was not integrated', async () => {
  const dirty = (rr, items) => ({ ok: true, tip: sha(500), builders: items.map((i) => item(i.name, own(i), { left: [' M hooks/x.sh'] })) });
  const r = await runTeam({ rounds: 1, workers: 4 }, { plan: () => four, check: () => GREEN, integ: dirty });
  assert.notEqual(r.result.status, 'done'); assert.match(r.result.reason, /not merged: it reported finished work/); assert.ok(r.result.kept_worktrees.some((k) => /NOT integrated/.test(k.why)));
});

test('a DECLINED recheck (ok=false) is final: no third call; the first reply stands; a declined first integration stops as before', async () => {
  const r = await runTeam({ rounds: 2, workers: 4 }, { plan: () => four, check: () => RED, integ: (rr, items, p) => (/RECHECK/.test(p) ? { ok: false, reason: 'refused', tip: '', builders: [] } : SILENT(rr, items)) });
  assert.equal(labels(r).filter((l) => /^r1:integrate/.test(l)).length, 2, 'round 1: one recheck, no retry of a refusal'); assert.notEqual(r.result.status, 'done');
  const d = await runTeam({ rounds: 2, workers: 4 }, { plan: () => four, check: () => GREEN, integ: () => ({ ok: false, reason: 'no', tip: '', builders: [] }) });
  assert.equal(d.result.status, 'stopped'); assert.match(d.result.reason, /integration_failed/); assert.equal(labels(d).filter((l) => /integrate/.test(l)).length, 1);
});

test('a missing reply on the recheck keeps the first answer (like an agent failure) and never crashes', async () => {
  const r = await runTeam({ rounds: 2, workers: 4 }, { plan: () => four, check: () => RED, integ: (rr, items, p) => (/RECHECK/.test(p) ? null : SILENT(rr, items)) });
  assert.ok(r.result.status); assert.notEqual(r.result.status, 'done');
});

test('compete mode: a builder with no files is not merged anyway and is not suspicious twice; the winner is chosen as before', async () => {
  const plan = { mode: 'compete', reason: '', check: 'npm test', workers: [{ name: 'p', assignment: 'a', owns: [] }, { name: 'q', assignment: 'b', owns: [] }] };
  const r = await runTeam({ rounds: 1 }, { plan: () => plan, check: () => GREEN, integ: (rr, items) => ({ ok: true, tip: sha(1), builders: items.map((i, k) => item(i.name, i.name === 'p' ? ['src/p.js'] : [], { merged: false, commit: sha(40 + k) })) }) });
  assert.ok(labels(r).filter((l) => /recheck/.test(l)).length <= 1); assert.ok(r.result.status);
});

test('the integrator prompt prescribes printed answers: no --quiet, no exit code decision, left, and the silent exit codes of the other prompts print a word', async () => {
  const r = await runTeam({ rounds: 1 }, { plan: () => solo, check: () => GREEN });
  const ip = r.calls.find((c) => /r1:integrate/.test(c.label)).prompt;
  assert.match(ip, /git -C path diff --cached --name-only/); assert.match(ip, /every line it prints is a staged file/); assert.match(ip, /never use --quiet, -q, --exit-code or \$\? for a decision/); assert.match(ip, /returns?.* in left|return every line it prints in left/); assert.match(ip, /test -L path && echo SYMLINK \|\| echo NOT-SYMLINK/);
  assert.ok(!/--quiet\b(?! |,)/.test(ip.replace(/never use --quiet, -q, --exit-code/, '')));
  assert.match(r.calls.find((c) => c.label === 'setup').prompt, /git branch --list team\/<name> prints its name/); assert.match(r.calls.find((c) => c.label === 'cleanup').prompt, /--is-ancestor HEAD \S+ && echo YES \|\| echo NO prints YES/);
  const comp = await runTeam({ rounds: 1 }, { plan: () => ({ mode: 'compete', reason: '', check: 'npm test', workers: [{ name: 'p', assignment: 'a', owns: [] }, { name: 'q', assignment: 'b', owns: [] }] }), check: () => GREEN });
  const adv = comp.calls.find((c) => /advance/.test(c.label)); if (adv) assert.match(adv.prompt, /&& echo YES \|\| echo NO prints YES/);
});

test('only a builder that REPORTED finished work (done/partial) is rechecked: a failed builder with no files is not suspicious', async () => {
  const build = (rr, n) => ({ status: n === 'port-a' ? 'failed' : 'done', worktree_path: `/w/${n}-${rr}`, summary: 'S-' + n, notes: '' });
  const r = await runTeam({ rounds: 1, workers: 4 }, { plan: () => four, build, check: () => GREEN, integ: (rr, items, p) => ({ ok: true, tip: sha(1000 * rr), builders: items.map((i) => (i.name === 'port-a' ? item(i.name, [], { note: 'no changes' }) : item(i.name, own(i)))) }) });
  assert.equal(labels(r).filter((l) => /recheck/.test(l)).length, 0, 'a failed builder does not trigger a recheck');
});

test('the integrator schema carries `left` (a list of printed status lines) and every step schema is an object with required fields', async () => {
  const r = await runTeam({ rounds: 1 }, { plan: () => solo, check: () => GREEN });
  const s = r.calls.find((c) => /r1:integrate/.test(c.label)).opts.schema.properties.builders.items;
  assert.deepEqual(s.properties.left, { type: 'array', items: { type: 'string' } }); assert.ok(s.required.includes('left'));
});
