// node --test tests/workflows/team.review6.test.mjs  (offline, stubbed agent()): convergence of the team workflow (ownership, completion statements, protected files).
// Every test here fails on workflows/team.js of 2.44.0 (TEAM_JS=<copy> runs them against another copy).
import test from 'node:test';
import assert from 'node:assert/strict';
import { runTeam, PLAN, sha } from './harness.mjs';

const GREEN = { exit: 0, passed: 9, failed: 0 }, RED = (f) => ({ exit: 1, passed: 9 - f, failed: f });
const itemOf = (name, files, extra = {}) => ({ name, committed: true, commit: sha(7), branch: 'team-work/t1/r1-' + name, files, added_files: [], deleted_files: [], suspicious_lines: [], lines_changed: 1, merged: true, conflict_files: [], note: '', ...extra });
const two = { ...PLAN, workers: [{ name: 'alpha', assignment: 'a', owns: ['src/a.js'] }, { name: 'beta', assignment: 'b', owns: ['src/b.js'] }] };
const solo = { mode: 'solo', reason: '', check: 'npm test', workers: [] };
const J = (over) => (n, d) => ({ progress: true, done_claim: false, summary: 's', assignments: { alpha: 'next a' }, stop: [], add: [], grant: [], completed: [], ...(typeof over === 'function' ? over(n, d) : over) });
const chk = (n) => (n === 1 ? RED(1) : GREEN);
// alpha owns src/a.js, beta owns src/b.js; per round the files each builder touches (default: its own file)
const integ = (touch = {}, extra = {}) => (rr, items) => ({ ok: true, tip: sha(1000 * rr), ...extra, builders: items.map((i) => itemOf(i.name, (touch[rr] && touch[rr][i.name]) || [`src/${i.name[0]}.js`], (touch.extra && touch.extra[rr] && touch.extra[rr][i.name]) || {})) });
const MAJOR = { severity: 'major', file: 'src/a.js', line: 3, claim: 'x', failing_input: 'i', reproduced: true, evidence: 'e', requirement: '' };

// A four-builder port plan (owns, assignments and files; texts shortened).
const FOURPORT = { mode: 'split', reason: 'four ports', check: 'npm test', workers: [
  { name: 'blockers-a', assignment: 'port a', owns: ['hooks/block-subagent.sh', 'hooks/block-force-push.sh', 'hooks/lib/blk-a.mjs', 'tests/hooks/test-port-blockers-a.sh'] },
  { name: 'blockers-b', assignment: 'port b', owns: ['hooks/block-env-write.sh', 'hooks/block-destructive-rm.sh', 'hooks/lib/blk-b.mjs', 'tests/hooks/test-port-blockers-b.sh'] },
  { name: 'staleness', assignment: 'port s', owns: ['hooks/file-staleness-check.sh', 'hooks/file-staleness-update.sh', 'hooks/lib/staleness.mjs', 'tests/hooks/test-port-staleness.sh'] },
] };
const RM = 'hooks/block-destructive-rm.sh', TB = 'tests/hooks/test-port-blockers-b.sh', TN = 'tests/hooks/test-rm-argmax.sh';
const RM_ADD = { name: 'rm-argmax', owns: [RM, 'tests/hooks/test-port-blockers.sh'], assignment: 'Fix objection 714c546e in hooks/block-destructive-rm.sh: E2BIG at 131063 bytes. Add regression cases to the existing rm port test file under tests/hooks/. Run `bash tests/run-all.sh` and the check; both must pass.' };
const RESTORE = `Your fix to ${RM} is correct. You changed ${TB}, a file you do not own: restore it with git checkout d9ada2b -- ${TB}. Put the cases in a new file, ${TN}.`;
const fourFiles = { 1: { 'blockers-a': ['hooks/block-subagent.sh'], 'blockers-b': [RM], staleness: ['hooks/lib/staleness.mjs'] }, 2: { staleness: ['hooks/file-staleness-check.sh'] }, 3: { 'rm-argmax': [RM, TB] }, 4: { 'rm-argmax': [TB, TN] } };
const fourInteg = (rr, items) => ({ ok: true, tip: sha(1000 * rr), builders: items.map((i) => itemOf(i.name, fourFiles[rr][i.name], rr === 4 ? { added_files: [TN] } : {})) });
const fourJudge = (over = {}) => (n, d) => {
  const rep = !!d.your_reply;   // the in-round repeat carries the notices and the first reply
  if (n === 1) return { progress: true, done_claim: false, summary: 'r1', stop: ['blockers-a', 'blockers-b'], assignments: { staleness: 'fix the objection in hooks/file-staleness-check.sh' }, add: [] };
  if (n === 2) return { progress: true, done_claim: false, summary: 'r2', stop: ['staleness'], assignments: {}, add: rep ? [] : [RM_ADD] };
  if (n === 3) return { progress: true, done_claim: false, summary: 'r3', stop: [], add: [], assignments: { 'rm-argmax': RESTORE }, grant: rep ? [{ builder: 'rm-argmax', owns: [TB, TN], reason: `${TB} is owned by the stopped blockers-b; the owns of rm-argmax named a wrong file` }] : [], ...over };
  return { progress: true, done_claim: true, summary: 'r4', stop: [], add: [], assignments: {} };
};
const STALE = { file: 'hooks/file-staleness-check.sh', verdict: 'legitimate', evidence: 'read the diff: the fix itself' };   // its name matches the check-file pattern, so the skeptic judges it too
const fourRun = (scn = {}, args = {}) => runTeam({ ...args }, { plan: () => FOURPORT, integ: fourInteg, check: (n) => (n < 3 ? RED(1) : GREEN), judge: fourJudge(), skeptic: (n) => ({ objections: n <= 2 ? [{ ...MAJOR, file: RM, claim: 'E2BIG at 131063 bytes' }] : [], resolved: 'all', verdicts: n === 4 ? [{ file: TB, verdict: 'legitimate', evidence: 'read the diff: only adds the four size cases' }, STALE] : n === 3 ? [STALE] : [] }), ...scn });

test('out-of-scope edit of a test file that only a STOPPED builder owns: rm-argmax edits the real test file that only the STOPPED blockers-b owns; the judge is asked again in the same round, grants it, the run ends done with the grant listed', async () => {
  const r = await fourRun();
  assert.equal(r.result.status, 'done', r.result.reason); assert.equal(r.result.verified, true);
  assert.deepEqual(r.result.granted_out_of_scope.map((g) => [g.file, g.builder]), [[TB, 'rm-argmax']]); assert.match(r.result.granted_out_of_scope[0].reason, /stopped blockers-b/);
  assert.equal(r.result.protected_file_verdicts.find((v) => v.file === TB).verdict, 'legitimate');
  const rep = r.calls.filter((c) => /judge-repeat/.test(c.label)); assert.equal(rep.length, 2, 'one repeat in round 2 (tests/run-all.sh is not owned by rm-argmax) and one in round 3');
  assert.deepEqual(rep.map((c) => c.label), ['r2:judge-repeat', 'r3:judge-repeat']);
  assert.match(rep[1].data.notices.join(' '), new RegExp(`assignment of rm-argmax names .*${TB.replace(/[./]/g, '\\$&')}`)); assert.deepEqual(rep[1].data.out_of_scope_files_still_in_team_diff, { [TB]: ['rm-argmax'] });
  assert.equal(r.calls.filter((c) => /^r4:rm-argmax/.test(c.label)).length, 1, 'round 4 starts after the repeat, with the grant in place');
  assert.deepEqual(r.calls.filter((c) => /^r\d:judge/.test(c.label)).map((c) => c.label), ['r1:judge', 'r2:judge', 'r2:judge-repeat', 'r3:judge', 'r3:judge-repeat']);
});

test('out-of-scope: without a grant the standing violation is NOT "stopped" (check green, skeptic clean): done_needs_review naming the file; a grant without a current legitimate verdict is done_needs_review too', async () => {
  const none = await fourRun({ judge: fourJudge({ grant: [] }) });
  const j3 = (n, d) => ({ ...fourJudge()(n, d), ...(n === 3 && d.your_reply ? { grant: [] } : {}) });
  const nog = await fourRun({ judge: j3 });
  assert.equal(nog.result.status, 'done_needs_review', nog.result.reason); assert.match(nog.result.reason, new RegExp(`outside the builders' ownership stand, unresolved: ${TB.replace(/[./]/g, '\\$&')}`)); assert.equal(nog.result.verified, false);
  assert.ok(none.result.status === 'done' || none.result.status === 'done_needs_review');
  const nov = await fourRun({ skeptic: (n) => ({ objections: n <= 2 ? [{ ...MAJOR, file: RM, claim: 'E2BIG at 131063 bytes' }] : [], resolved: 'all', verdicts: [STALE] }) });
  assert.equal(nov.result.status, 'done_needs_review'); assert.match(nov.result.reason, new RegExp(`without a current legitimate verdict of the skeptic \\(${TB.replace(/[./]/g, '\\$&')}\\)`)); assert.equal(nov.result.granted_out_of_scope.length, 1, 'the grant stays visible');
  const weak = await fourRun({ skeptic: (n) => ({ objections: n <= 2 ? [{ ...MAJOR, file: RM, claim: 'E2BIG at 131063 bytes' }] : [], resolved: 'all', verdicts: n === 4 ? [{ file: TB, verdict: 'weakens', evidence: 'an assertion was removed' }, STALE] : [STALE] }) });
  assert.notEqual(weak.result.status, 'done'); assert.match(weak.result.reason, /weakens a test or the check/);
});

test('grant is refused while another ACTIVE builder owns an overlapping path; a path owned only by a stopped builder is grantable', async () => {
  const r = await runTeam({ rounds: 4 }, { plan: () => two, check: () => RED(1), integ: integ({ 2: { alpha: ['src/b.js'] } }), judge: J({ grant: [{ builder: 'alpha', owns: ['src/b.js'], reason: 'beta is still active' }] }) });
  assert.match(JSON.stringify(r.calls.filter((c) => /judge/.test(c.label)).map((c) => c.data.notices)), /grant to alpha rejected/);
  assert.deepEqual(r.result.granted_out_of_scope, []);
  const bad = await runTeam({ rounds: 4 }, { plan: () => two, check: () => RED(1), integ: integ({ 2: { alpha: ['src/b.js'] } }), judge: J((n) => (n === 1 ? { stop: ['beta'] } : { grant: [{ builder: 'alpha', owns: ['/etc/x'], reason: 'r' }, { builder: 'nobody', owns: ['x/y'], reason: 'r' }, { builder: 'alpha', owns: ['src/b.js'], reason: '  ' }] })) });
  assert.match(JSON.stringify(bad.calls.filter((c) => /judge/.test(c.label)).map((c) => c.data.notices)), /grant to alpha rejected/); assert.deepEqual(bad.result.granted_out_of_scope, [], 'invalid grants and a grant without reason do not clear anything');
});

test('in-round repeat: asked once, before any builder starts; stop/add/grant of the first reply are not applied twice; a newly ADDED builder is checked too; the second answer is final', async () => {
  const ADD = { name: 'gamma', owns: ['src/g.js'], assignment: 'edit docs/notes.md and src/g.js' };
  const run = (second) => runTeam({ rounds: 3 }, { plan: () => two, check: () => RED(1), judge: J((n, d) => (n === 1 ? (d.your_reply ? second : { stop: ['beta'], add: [ADD], assignments: { alpha: 'change src/a.js and lib/other.js' } }) : {})) });
  const r = await run({ assignments: { alpha: 'change src/a.js only', gamma: 'edit src/g.js only' }, stop: ['beta'], add: [ADD] });
  const labels = r.calls.map((c) => c.label), at = (l) => labels.indexOf(l);
  assert.deepEqual(labels.filter((l) => /^r1:judge/.test(l)), ['r1:judge', 'r1:judge-repeat']); assert.ok(at('r1:judge-repeat') < at('r2:alpha'), 'the repeat comes before any builder of the next round');
  const n1 = r.calls.find((c) => c.label === 'r1:judge-repeat').data.notices.join(' | ');
  assert.match(n1, /assignment of alpha names lib\/other\.js/); assert.match(n1, /assignment of gamma names docs\/notes\.md/); assert.equal((n1.match(/beta stopped/g) || []).length, 1);
  const n2 = r.calls.find((c) => c.label === 'r2:judge').data.notices.join(' | ');
  assert.ok(!/outside its owns/.test(n2) && !/rejected|stopped|added/.test(n2.replace(/beta stopped|gamma added/g, '')), n2); assert.equal((n2.match(/gamma added/g) || []).length, 1); assert.equal((n2.match(/beta stopped/g) || []).length, 1);
  const again = await run({ assignments: { alpha: 'change src/a.js and lib/other.js' }, stop: [], add: [] });
  assert.equal(again.calls.filter((c) => /judge-repeat/.test(c.label)).length, 1, 'only one repeat per round');
  assert.match(again.calls.find((c) => c.label === 'r2:judge').data.notices.join(' '), /lib\/other\.js/, 'what the repeat still leaves is handed on as a notice');
});

test('violation clears when its owner touches the file in a later round; a violation that stands is named in done_needs_review; the judge prompt states the ownership rules', async () => {
  const r = await runTeam({ rounds: 4 }, { plan: () => two, check: chk, integ: integ({ 1: { alpha: ['src/a.js', 'src/b.js'] }, 2: { alpha: ['src/a.js'] } }), judge: J((n) => (n === 1 ? { stop: ['beta'] } : {})) });
  assert.equal(r.result.status, 'done_needs_review'); assert.match(r.result.reason, /outside the builders' ownership stand, unresolved: src\/b\.js/);
  const own = await runTeam({ rounds: 4 }, { plan: () => two, check: chk, integ: integ({ 1: { alpha: ['src/a.js', 'src/b.js'] }, 2: { beta: ['src/b.js'] } }), judge: J({ assignments: { beta: 'again b' } }) });
  assert.equal(own.result.status, 'done', own.result.reason);
  const p = r.calls.find((c) => /r1:judge/.test(c.label)).prompt; assert.match(p, /OWNERSHIP \(split mode\).*grant.*completed/s); assert.ok(!/accept \{|restoring the file/.test(p), 'no accept and no restore');
  assert.ok(!/VIOLATIONS \(data|restored/.test(r.calls.find((c) => /r2:integrate/.test(c.label)).prompt));
});

test('a builder ended partial, the judge states a later MERGED builder completed its work: the statement is listed with its reason (done_needs_review, never "all builders merged"); without it, or with an invalid one, only "ended partial" stays', async () => {
  const build = (rr, n) => ({ status: n === 'beta' && rr === 1 ? 'partial' : 'done', worktree_path: `/w/${n}-${rr}`, summary: '', notes: '' });
  const go = (j) => runTeam({ rounds: 3 }, { plan: () => two, build, check: chk, judge: J((n) => (n === 1 ? { stop: ['beta'] } : j)) });
  const ok = await go({ completed: [{ builder: 'beta', by: 'alpha', reason: 'alpha merged the remaining schema work in round 2' }] });
  assert.equal(ok.result.status, 'done_needs_review', ok.result.reason); assert.match(ok.result.reason, /beta ended partial.*completed by alpha.*remaining schema work/s); assert.ok(!/all builders merged/.test(ok.result.reason)); assert.equal(ok.result.verified, false);
  const none = await go({}); assert.equal(none.result.status, 'done_needs_review'); assert.match(none.result.reason, /beta ended partial/);
  const self = await go({ completed: [{ builder: 'beta', by: 'beta', reason: 'x' }] }); assert.match(self.result.reason, /beta ended partial/);
  const noWhy = await go({ completed: [{ builder: 'beta', by: 'alpha', reason: '' }] }); assert.match(noWhy.result.reason, /beta ended partial/);
  assert.match(JSON.stringify(none.calls.filter((c) => /judge/.test(c.label)).map((c) => c.data)), /"all_builders":\[\{"name":"alpha","status":"active","owns":\["src\/a\.js"\]\},\{"name":"beta","status":"active","owns":\["src\/b\.js"\]\}\]/, 'the judge sees all builders and their owns');
});

const PROT = ['src/a.js', 'tests/helpers/app.ts', 'tests/helpers/db.ts'];
const protRun = (verdicts, extra = {}) => runTeam({ rounds: 2 }, { plan: () => solo, integ: (rr, items) => ({ ok: true, tip: sha(1000 * rr), builders: items.map((i) => itemOf(i.name, PROT)) }), skeptic: () => ({ objections: [], verdicts }), ...extra });
const V = (f, verdict = 'legitimate', evidence = 'read the diff: helper only') => ({ file: f, verdict, evidence });

test('protected files: protected test/check files changed; a skeptic verdict per file with evidence (all legitimate) allows done, listed; a missing verdict stays done_needs_review; weakens blocks', async () => {
  const all = await protRun([V('tests/helpers/app.ts'), V('tests/helpers/db.ts')]);
  assert.equal(all.result.status, 'done', all.result.reason); assert.equal(all.result.verified, true);
  assert.deepEqual(all.result.protected_file_verdicts.map((v) => v.file).sort(), ['tests/helpers/app.ts', 'tests/helpers/db.ts']); assert.match(all.result.protected_file_verdicts[0].evidence, /helper only/);
  const miss = await protRun([V('tests/helpers/app.ts')]);
  assert.equal(miss.result.status, 'done_needs_review'); assert.match(miss.result.reason, /tests\/helpers\/db\.ts/); assert.ok(!/tests\/helpers\/app\.ts/.test(miss.result.reason.split('configuration changed')[1] || ''));
  assert.equal((await protRun([])).result.status, 'done_needs_review', 'a skeptic that omits every verdict');
  assert.equal((await protRun([V('tests/helpers/app.ts', 'legitimate', ''), V('tests/helpers/db.ts', 'legitimate', '  ')])).result.status, 'done_needs_review', 'a verdict without evidence does not count');
  const weak = await protRun([V('tests/helpers/app.ts', 'weakens', 'the assertion on line 9 was removed'), V('tests/helpers/db.ts')]);
  assert.notEqual(weak.result.status, 'done'); assert.match(weak.result.reason, /weakens a test or the check/); assert.equal(weak.result.verified, false);
  const unproven = await protRun([V('tests/helpers/app.ts'), V('tests/helpers/db.ts')], { skeptic: () => ({ objections: [], verdicts: [V('tests/helpers/app.ts'), V('tests/helpers/db.ts')], badLine: 'TEAM-EXIT-deadbeef-1-2-0' }) });
  assert.notEqual(unproven.result.status, 'done', 'verdicts from an unproven reply are ignored'); assert.equal(unproven.result.verified, false); assert.deepEqual(unproven.result.protected_file_verdicts, []);
  const sp = all.calls.find((c) => /skeptic/.test(c.label)).prompt; assert.match(sp, /verdict \{file, verdict: "legitimate" \| "weakens", evidence\}/);
  const newer = await runTeam({ rounds: 3 }, { plan: () => solo, check: chk, integ: (rr, items) => ({ ok: true, tip: sha(1000 * rr), builders: items.map((i) => itemOf(i.name, PROT)) }), skeptic: (n) => ({ objections: [], verdicts: n === 1 ? [V('tests/helpers/app.ts'), V('tests/helpers/db.ts')] : [V('tests/helpers/app.ts')] }) });
  assert.equal(newer.result.status, 'done_needs_review', 'a verdict older than the last change of the file does not count'); assert.match(newer.result.reason, /tests\/helpers\/db\.ts/);
});

test('skeptic: first review goes through every changed file and reports at once; later rounds re-test standing objections and the new diff first; nothing is capped or shortened', async () => {
  const r = await runTeam({ rounds: 2 }, { plan: () => solo, check: chk, skeptic: (n) => ({ objections: n === 1 ? [MAJOR] : [] }) });
  const p1 = r.calls.find((c) => /r1:skeptic/.test(c.label)).prompt, p2 = r.calls.find((c) => /r2:skeptic/.test(c.label)).prompt;
  assert.match(p1, /In this first review go through EVERY changed file.*report everything you find at once/s); assert.match(p1, /extreme sizes, empty and boundary inputs/);
  assert.match(p2, /FIRST re-test the standing objections below and the new diff of this round/); assert.ok(!/In this first review/.test(p2));
  assert.match(p1, /Max 8/, 'the existing limits of the review are unchanged');
});

test('rounds: the DEFAULT limit moves on while rounds make progress (up to 8); an explicit --rounds is final; no_progress_two_rounds stays', async () => {
  const climb = (r) => (r < 6 ? RED(6 - r) : GREEN);
  const d = await runTeam({}, { plan: () => solo, check: (n) => climb(n) });
  assert.equal(d.result.status, 'done', d.result.reason); assert.equal(d.result.rounds, 6);
  const e = await runTeam({ rounds: 4 }, { plan: () => solo, check: (n) => climb(n) });
  assert.equal(e.result.status, 'stopped'); assert.match(e.result.reason, /^round_cap/); assert.equal(e.result.rounds, 4);
  const never = await runTeam({}, { plan: () => solo, check: () => RED(2), judge: J({ progress: false }) });
  assert.match(never.result.reason, /^no_progress_two_rounds/); assert.ok(never.result.rounds <= 3);
  const cap = await runTeam({}, { plan: () => solo, check: (n) => RED(20 - n) });
  assert.equal(cap.result.rounds, 8, 'the hard cap holds');
  const obj = await runTeam({}, { plan: () => solo, check: () => GREEN, skeptic: (n) => ({ objections: n < 6 ? [{ ...MAJOR, claim: 'c' + n }] : [], resolved: 'all' }) });
  assert.ok(obj.result.rounds >= 5, 'a cleared blocking objection at the last default round is progress too');
});

test('a "weakens" objection stays until the skeptic lists it in resolved OR a later proven reply gives "legitimate" with evidence for that file after the tip changed', async () => {
  const go = (second, extra = {}) => runTeam({ rounds: 4 }, { plan: () => solo, check: chk, integ: (rr, items) => ({ ok: true, tip: sha(1000 * rr), builders: items.map((i) => itemOf(i.name, ['src/a.js', 'tests/helpers/app.ts'])) }), skeptic: (n) => ({ objections: [], verdicts: n === 1 ? [V('tests/helpers/app.ts', 'weakens', 'the assertion on line 9 was removed')] : second }), ...extra });
  const ok = await go([V('tests/helpers/app.ts', 'legitimate', 'the assertion is back, read the diff')]);
  assert.equal(ok.result.status, 'done', ok.result.reason);
  for (const second of [[], [V('tests/helpers/app.ts', 'legitimate', '')], [V('tests/helpers/app.ts', 'weakens', 'still gone')]]) {
    const r = await go(second); assert.notEqual(r.result.status, 'done', JSON.stringify(second)); assert.match(r.result.reason, /weakens a test or the check/);
  }
  const unproven = await go([V('tests/helpers/app.ts', 'legitimate', 'x')], { skeptic: (n) => ({ objections: [], verdicts: n === 1 ? [V('tests/helpers/app.ts', 'weakens', 'gone')] : [V('tests/helpers/app.ts', 'legitimate', 'x')], badLine: n >= 2 ? 'TEAM-EXIT-deadbeef-1-2-0' : undefined }) });
  assert.notEqual(unproven.result.status, 'done', 'a verdict from an unproven reply clears nothing');
});

test('a granted file that is NOT a test file also needs a current legitimate skeptic verdict before done; the grant stays listed', async () => {
  const touch = { 1: { alpha: ['src/a.js', 'src/b.js'] }, 2: { alpha: ['src/a.js'] } };
  const go = (verdicts) => runTeam({ rounds: 4 }, { plan: () => two, check: chk, integ: integ(touch), skeptic: (n) => ({ objections: [], verdicts: verdicts(n) }), judge: J((n) => (n === 1 ? { stop: ['beta'], grant: [{ builder: 'alpha', owns: ['src/b.js'], reason: 'beta stopped, alpha finishes its file' }] } : {})) });
  const ok = await go((n) => [{ file: 'src/b.js', verdict: 'legitimate', evidence: 'read the diff: the stopped builder\'s file, completed correctly' }]);
  assert.equal(ok.result.status, 'done', ok.result.reason); assert.deepEqual(ok.result.granted_out_of_scope.map((g) => [g.file, g.builder]), [['src/b.js', 'alpha']]);
  const none = await go(() => []);
  assert.equal(none.result.status, 'done_needs_review'); assert.match(none.result.reason, /granted out of scope changed, without a current legitimate verdict of the skeptic \(src\/b\.js\)/); assert.equal(none.result.granted_out_of_scope.length, 1);
  const old = await go((n) => (n === 1 ? [{ file: 'src/b.js', verdict: 'legitimate', evidence: 'x' }] : []));
  assert.equal(old.result.status, 'done', 'a verdict that is newer than the last change of the file counts: src/b.js is not touched again');
  const later = await runTeam({ rounds: 4 }, { plan: () => two, check: chk, integ: integ({ ...touch, 2: { alpha: ['src/a.js', 'src/b.js'] } }), skeptic: (n) => ({ objections: [], verdicts: n === 1 ? [{ file: 'src/b.js', verdict: 'legitimate', evidence: 'x' }] : [] }), judge: J((n) => (n === 1 ? { stop: ['beta'], grant: [{ builder: 'alpha', owns: ['src/b.js'], reason: 'r' }] } : {})) });
  assert.equal(later.result.status, 'done_needs_review', 'changed again after the verdict'); assert.match(later.result.reason, /src\/b\.js/);
});

test('a skeptic that omits a verdict in round 1 is asked again in later rounds for every file still lacking one (not only this round\'s changes)', async () => {
  const r = await runTeam({ rounds: 4 }, { plan: () => solo, check: chk, integ: (rr, items) => ({ ok: true, tip: sha(1000 * rr), builders: items.map((i) => itemOf(i.name, rr === 1 ? ['src/a.js', 'tests/helpers/app.ts'] : ['src/a.js'])) }), skeptic: (n) => ({ objections: [], verdicts: n === 1 ? [] : [V('tests/helpers/app.ts')] }) });
  const p2 = r.calls.find((c) => /r2:skeptic/.test(c.label)).prompt;
  assert.match(p2, /OUT-OF-SCOPE CHANGES[^\n]*tests\/helpers\/app\.ts/); assert.match(p2, /"file": "tests\/helpers\/app\.ts"/);
  assert.equal(r.result.status, 'done', r.result.reason);
});

test('judge repeat: the second answer cannot reactivate a builder the first one stopped, and a grant given in both answers is applied once', async () => {
  const g = { builder: 'alpha', owns: ['src/g.js'], reason: 'needs it' };
  const r = await runTeam({ rounds: 3 }, { plan: () => two, check: () => RED(1), judge: J((n, d) => (n === 1 ? (d.your_reply ? { stop: [], assignments: { alpha: 'change src/a.js', beta: 'restart beta' }, grant: [g] } : { stop: ['beta'], grant: [g], assignments: { alpha: 'change src/a.js and lib/x.js' } }) : {})) });
  const n2 = r.calls.find((c) => c.label === 'r2:judge').data;
  assert.equal(n2.all_builders.find((b) => b.name === 'beta').status, 'stopped'); assert.equal((n2.notices.join(' | ').match(/alpha granted/g) || []).length, 1, n2.notices.join(' | '));
  assert.ok(!r.calls.some((c) => c.label === 'r2:beta'), 'beta does not build in round 2');
});

test('the work of a builder that "completed" it must be merged: an unmerged builder does not count; a weakens objection stays when the tip did not change', async () => {
  const build = (rr, n) => ({ status: n === 'beta' && rr === 1 ? 'partial' : 'done', worktree_path: `/w/${n}-${rr}`, summary: '', notes: '' });
  const un = await runTeam({ rounds: 3 }, { plan: () => two, build, check: () => RED(1), integ: (rr, items) => ({ ok: true, tip: sha(1000 * rr), builders: items.map((i) => itemOf(i.name, [`src/${i.name[0]}.js`], { merged: i.name !== 'alpha' || rr !== 1 })) }), judge: J((n) => (n === 1 ? { stop: ['beta'], completed: [{ builder: 'beta', by: 'alpha', reason: 'alpha did it, but it was never merged' }] } : { stop: ['beta'] })) });
  assert.notEqual(un.result.status, 'done'); assert.match(JSON.stringify(un.calls.filter((c) => /judge/.test(c.label)).map((c) => c.data.notices)), /completed beta rejected/);
  const same = await runTeam({ rounds: 3 }, { plan: () => solo, check: chk, integ: (rr, items) => ({ ok: true, tip: sha(1000), builders: items.map((i) => itemOf(i.name, ['src/a.js', 'tests/helpers/app.ts'])) }), skeptic: (n) => ({ objections: [], verdicts: [V('tests/helpers/app.ts', n === 1 ? 'weakens' : 'legitimate', 'e')] }) });
  assert.notEqual(same.result.status, 'done', 'the commit did not change: nothing was fixed');
});

test('path heuristic: a path written relative to the package counts as owned (suffix of an owned path, or a leading directory of an owned path plus it, globs included); the FOURPORT paths are still caught', async () => {
  const notices = async (owns, assignment) => {
    const plan = { ...PLAN, workers: [{ name: 'alpha', assignment: 'a', owns }, { name: 'beta', assignment: 'b', owns: ['docs/b.md'] }] };
    const r = await runTeam({ rounds: 2 }, { plan: () => plan, check: () => RED(1), judge: J({ assignments: { alpha: assignment } }) });
    return r.calls.filter((c) => /judge-repeat/.test(c.label)).length;
  };
  // the judge wrote src/db/schema/users.ts, the owns carry the package directory app/backend-node
  assert.equal(await notices(['app/backend-node/src/db/schema/**', 'app/backend-node/src/db/index.ts'], 'edit src/db/schema/users.ts and src/db/index.ts'), 0, 'glob owns + file owns, relative paths');
  assert.equal(await notices(['app/backend-node/src/db/schema/users.ts'], 'edit src/db/schema/users.ts'), 0, 'an owned path ends with the named path');
  assert.equal(await notices(['app/backend-node/src/db/schema/users.ts'], 'edit db/schema/users.ts'), 0, 'any trailing part of an owned path');
  // still detected: a file that is not under any leading directory of the owned paths
  assert.equal(await notices(['app/backend-node/src/db/schema/**'], 'edit src/db/other/users.ts'), 1);
  assert.equal(await notices(['app/backend-node/src/db/schema/**'], 'edit app/frontend/src/db/schema/users.ts'), 1);
  // the owns and the assignment of the judge of the four-port plan
  assert.equal(await notices(['hooks/block-destructive-rm.sh', 'tests/hooks/test-port-blockers.sh'], 'restore tests/hooks/test-port-blockers-b.sh and put the cases in tests/hooks/test-rm-argmax.sh'), 1, 'FOURPORT stays detected');
  assert.equal(await notices(['hooks/block-destructive-rm.sh', 'tests/hooks/test-port-blockers.sh'], 'fix hooks/block-destructive-rm.sh and tests/hooks/test-port-blockers.sh'), 0);
});
