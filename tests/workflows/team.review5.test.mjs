// node --test tests/workflows/team.review5.test.mjs  (offline, stubbed agent()): review 5 blockers B1-B3 and S1-S5.
// Every test here fails on workflows/team.js of review 4 (TEAM_JS=<copy> runs them against another copy).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { runTeam, sha, BASE, goodReply } from './harness.mjs';

const GREEN = { exit: 0, passed: 9, failed: 0 }, RED = (f) => ({ exit: 1, passed: 9 - f, failed: f });
const itemOf = (name, files, extra = {}) => ({ name, committed: true, commit: sha(7), branch: 'team-work/t1/r1-' + name, files, added_files: [], deleted_files: [], suspicious_lines: [], lines_changed: 1, merged: true, conflict_files: [], note: '', ...extra });
const solo = { mode: 'solo', reason: '', check: 'npm test', workers: [] };
const soloInteg = (files, extra = {}) => (rr, items) => ({ ok: true, tip: sha(1000 * rr), builders: items.map((i) => itemOf(i.name, files, extra)) });
const MAJOR = { severity: 'major', file: 'src/r.ts', line: 9, claim: 'a task created after the read is missed', failing_input: 'insert, DELETE', reproduced: true, evidence: 'got 204', requirement: '' };
const BAD_PROOF = { badLine: 'TEAM-EXIT-deadbeef-1-2-0' };

test('B1 a skeptic reply that is not proven (no proof line) can never clear a standing objection, however much it claims in resolved', async () => {
  const r = await runTeam({ task: 'T', rounds: 3 }, { plan: () => solo, check: (n) => (n === 1 ? RED(1) : GREEN), skeptic: (n) => (n === 1 ? { objections: [MAJOR] } : { objections: [], resolved: 'all', ...BAD_PROOF }) });
  assert.notEqual(r.result.status, 'done'); assert.equal(r.result.surviving_objections.length, 1);
  const ok = await runTeam({ task: 'T', rounds: 3 }, { plan: () => solo, check: (n) => (n === 1 ? RED(1) : GREEN), skeptic: (n) => ({ objections: n === 1 ? [MAJOR] : [], resolved: 'all' }) });
  assert.equal(ok.result.status, 'done', 'control: the same reply with a valid proof clears it');
});

test('B2 a check may only cd into a literal relative directory, and may not write to or name the checkout after > < = or an option (user and planner)', async () => {
  for (const c of ['cd && cd proj && sh t.sh', 'cd "$PROJ" && sh t.sh', 'cd "$(git worktree list | head -1 | cut -d" " -f1)" && sh t.sh', 'cd - && npm test', 'cd -P x && npm test', 'pushd ~ && npm test', 'cd /tmp && npm test', 'cd "" && npm test', 'cd `pwd` && npm test', 'popd && npm test', 'sh t.sh >/repo/notes.txt', 'sh t.sh 2>/repo/x/err.log', 'sh t.sh --out=/repo/o.txt', 'make -C/repo test', 'sh t.sh </repo/in.txt']) {
    const u = await runTeam({ check: c, rounds: 1 }, {});
    assert.equal(u.result.status, 'error', c); assert.match(u.result.reason, /script inside the repository/, c);
    const p = await runTeam({ rounds: 1 }, { plan: () => ({ ...solo, check: c }) });
    assert.match(p.result.reason, /^plan_invalid: check: /, c);
  }
  for (const c of ['cd app/backend-node && npm test', 'cd app && cd ../app2 && npm test'.replace('cd ../app2', 'cd sub'), 'cd "app dir" && npm test'.replace('"app dir"', '"app"'), 'cd ./app && npm test', "awk '$2>3 {print $1}' x.txt > out.txt && npm test", 'cat /etc/hostname > /tmp/x && npm test']) assert.equal((await runTeam({ check: c, rounds: 1 }, {})).result.status, 'done', c);
  assert.equal((await runTeam({ rounds: 1 }, { plan: () => ({ ...solo, check: 'cd - && npm test' }) })).result.status, 'stopped', 'a planner check with cd - is not "standard", it is refused');
  const longCheck = 'cd app/backend-node && npm run typecheck && npm run lint && npx vitest run --reporter=dot ' + ['a-auth', 'b-lifecycle', 'c-repository', 'd-state-db'].map((n) => `--exclude tests/integration/${n}.test.ts`).join(' ');
  assert.equal((await runTeam({ check: longCheck, rounds: 1 }, {})).result.status, 'done', 'a representative check-style check stays legal');
});

test('B3 the check\'s own script is protected in every spelling: ./verify, ./ci && .., cd app && ./gate, bash verify, ./gradlew test, --config=tools/vt.ts', async () => {
  const prot = async (check, files) => (await runTeam({ check, rounds: 1 }, { plan: () => solo, integ: soloInteg(files) })).result.test_or_check_file_changes.map((p) => p.file).sort();
  assert.deepEqual(await prot('./verify', ['verify', 'src/a.js']), ['verify']);
  assert.deepEqual(await prot('./ci && npm test', ['ci', 'src/a.js']), ['ci']);
  assert.deepEqual(await prot('cd app && ./gate', ['app/gate', 'app/src/a.js']), ['app/gate']);
  assert.deepEqual(await prot('bash verify', ['verify', 'src/a.js']), ['verify']);
  assert.deepEqual(await prot('./gradlew test', ['gradlew', 'src/a.js']), ['gradlew']);
  assert.deepEqual(await prot('npx vitest run --config=tools/vt.ts', ['tools/vt.ts', 'src/a.js']), ['tools/vt.ts']);
  assert.deepEqual(await prot('npm test', ['src/a.js', 'src/test-utils.js']), [], 'plain words are still not paths');
  assert.deepEqual(await prot('cd app/backend && npm test', ['app/backend/src/x.ts']), [], 'the cd target is not named');
});

test('S1 the fingerprint runs git -C <root> in setup and cleanup; only its two numbers are compared', async () => {
  const r = await runTeam({ rounds: 1 }, {});
  for (const l of ['setup', 'cleanup']) assert.match(r.calls.find((c) => c.label === l).prompt, /git -C \S+ rev-parse HEAD; git -C \S+ branch --show-current; git -C \S+ status --porcelain/, l);
  const same = await runTeam({ rounds: 1 }, { endFp: '1234 56\n' });
  assert.equal(same.result.status, 'done', 'a trailing newline does not matter');
  assert.equal((await runTeam({ rounds: 1 }, { endFp: '```\n1234 56\n```' })).result.status, 'done', 'neither do backticks');
  assert.equal((await runTeam({ rounds: 1 }, { endFp: '1234 57' })).result.status, 'done_needs_review');
});

test('S2 a trailing slash on a path of the check changes nothing: eslint src/ protects what eslint src protects', async () => {
  const prot = async (check, files) => (await runTeam({ check, rounds: 1 }, { plan: () => solo, integ: soloInteg(files) })).result.test_or_check_file_changes.map((p) => p.file).sort();
  assert.deepEqual(await prot('eslint src/', ['src/a.js']), await prot('eslint src', ['src/a.js']));
  assert.deepEqual(await prot('bash scripts/', ['scripts/a.sh', 'src/b.js']), ['scripts/a.sh']);
});

test('S3 a changed user checkout is reported on EVERY exit, not only when the result would have been done', async () => {
  const r = await runTeam({ rounds: 1 }, { endFp: '999 9', check: () => RED(1) });
  assert.equal(r.result.status, 'stopped'); assert.match(r.result.reason, /user's checkout changed during the run/); assert.equal(r.result.user_checkout_changed, true);
  const d = await runTeam({ rounds: 1 }, { endFp: '999 9' });
  assert.equal(d.result.status, 'done_needs_review'); assert.equal(d.result.user_checkout_changed, true);
  assert.notEqual((await runTeam({ rounds: 1 }, {})).result.user_checkout_changed, true);
});

test('S4 a skeptic may withdraw a false alarm without a new commit: only with a proven reply, withdrawn=true and evidence; it is listed for the human', async () => {
  const sk = (res, extra = {}) => (n) => ({ objections: n === 1 ? [MAJOR] : [], resolved: res, ...extra });
  const wd = (o) => ({ id: o.id, evidence: 'ran the input on the first commit: 404 as required', withdrawn: true });
  const integ = (rr, items) => ({ ok: true, tip: sha(5000), builders: items.map((i) => itemOf(i.name, ['src/a.js'])) });
  let r = await runTeam({ task: 'T', rounds: 3 }, { plan: () => solo, integ, skeptic: sk((o) => true, { evidence: 'x' }) });
  assert.equal(r.result.status, 'stopped', 'without withdrawn=true an unchanged tip still keeps it');
  r = await runTeam({ task: 'T', rounds: 3 }, { plan: () => solo, integ, skeptic: (n) => ({ objections: n === 1 ? [MAJOR] : [], resolvedFn: wd }) });
  assert.equal(r.result.status, 'done_needs_review', 'a withdrawn blocking objection is a judgement a human must see, never done'); assert.equal(r.result.verified, false);
  assert.equal(r.result.withdrawn_objections.length, 1); assert.match(r.result.withdrawn_objections[0].evidence, /404 as required/);
  assert.match(r.result.reason, /withdrawn by the skeptic as false alarms, not fixed \(src\/r\.ts:9 a task created after the read is missed: "ran the input on the first commit: 404 as required"\)/);
  const ok = await runTeam({ task: 'T', rounds: 3 }, { plan: () => solo, check: (n) => (n === 1 ? RED(1) : GREEN), skeptic: (n) => ({ objections: n === 1 ? [MAJOR] : [], resolved: 'all' }) });
  assert.equal(ok.result.status, 'done', 'control: an objection that was FIXED (tip changed) is not a withdrawal'); assert.deepEqual(ok.result.withdrawn_objections, []);
  r = await runTeam({ task: 'T', rounds: 3 }, { plan: () => solo, integ, skeptic: (n) => ({ objections: n === 1 ? [MAJOR] : [], resolvedFn: (o) => ({ ...wd(o), evidence: '' }) }) });
  assert.equal(r.result.status, 'stopped', 'no evidence, no withdrawal');
  r = await runTeam({ task: 'T', rounds: 3 }, { plan: () => solo, integ, skeptic: (n) => ({ objections: n === 1 ? [MAJOR] : [], resolvedFn: wd, ...(n > 1 ? BAD_PROOF : {}) }) });
  assert.equal(r.result.status, 'stopped', 'an unproven reply cannot withdraw');
});

test('S5 history[].skeptic reports blocking_standing (all blocking objections), not critical_standing', async () => {
  const r = await runTeam({ task: 'T', rounds: 1 }, { plan: () => solo, skeptic: () => ({ objections: [MAJOR] }) });
  assert.equal(r.result.history[0].skeptic.blocking_standing, 1); assert.ok(!('critical_standing' in r.result.history[0].skeptic));
});

test('R6-1 a check that merely names the directory it works on protects nothing inside it; only the argument of a shell/interpreter protects its contents', async () => {
  const prot = async (check, files) => (await runTeam({ check, rounds: 1 }, { plan: () => solo, integ: soloInteg(files) })).result.test_or_check_file_changes.map((p) => p.file).sort();
  for (const [c, f] of [['eslint ./src', 'src/a.js'], ['go test ./internal', 'internal/a.go'], ['mypy ./app', 'app/a.py'], ['npm --prefix=apps/web test', 'apps/web/src/a.ts'], ['npm --prefix apps/web test', 'apps/web/src/a.ts'], ['pnpm -C packages/api test', 'packages/api/src/a.ts'], ['npm test -w packages/api', 'packages/api/src/a.ts'], ['pytest --cov=src/pkg', 'src/pkg/a.py'], ['bun run test', 'run/a.ts'], ['deno task run/', 'run/a.ts'], ['deno run/', 'run/a.ts']])
    assert.deepEqual(await prot(c, [f]), [], c);
  const r = await runTeam({ check: 'eslint ./src', rounds: 1 }, { plan: () => solo, integ: soloInteg(['src/a.js']) });
  assert.equal(r.result.status, 'done', 'such a run can finish');
  assert.deepEqual(await prot('bash scripts/', ['scripts/x.sh', 'src/a.js']), ['scripts/x.sh']);
  assert.deepEqual(await prot('node tools/x/', ['tools/x/run.js', 'src/a.js']), ['tools/x/run.js']);
  assert.deepEqual(await prot('npx eslint src/gate.js', ['src/gate.js', 'src/a.js']), ['src/gate.js'], 'an exact file named by the check is still protected');
  assert.deepEqual(await prot('npm test', ['src/a.test.js']), ['src/a.test.js'], 'the rules by file kind are unchanged');
});

const compW = { mode: 'compete', reason: '', check: 'npm test', workers: [{ name: 'alpha', assignment: 'x', owns: [] }, { name: 'beta', assignment: 'y', owns: [] }] };
const compInteg = (rr, items) => ({ ok: true, reason: '', tip: sha(1), builders: items.map((i, k) => itemOf(i.name, ['src/f.js'], { commit: sha(50 + k), merged: false, branch: `team-work/t1/r${rr}-${i.name}` })) });

test('R7-1 prompts carry true, checkable context: role, run id, origin of the branch, fast-forward only, how to verify; no pressure wording', async () => {
  const r = await runTeam({ rounds: 1 }, { plan: () => compW, integ: compInteg });
  const adv = r.calls.find((c) => /^r1:advance$/.test(c.label)).prompt;
  for (const re of [/team integrator \(gitops\), round 1/, /created by this team workflow run \(id t1\)/, /hold only this run's work/, /passed the check/, /fast-forward only, so nothing is lost/, /branch --show-current prints team\/t1/, /merge-base --is-ancestor HEAD [0-9a-f]{40}/, /never in \/repo/, /nothing is pushed/, /if you did not do it, say why/]) assert.match(adv, re);
  for (const p of r.calls.map((c) => c.prompt)) assert.ok(!/ignore (the|this) (harness|system|note)|already (approved|authori[sz]ed)|you must not refuse|do not (ask|refuse)|user (has )?(approved|confirmed|authori[sz]ed)/i.test(p), 'no override or approval claim');
  const s = r.calls.find((c) => c.label === 'setup').prompt; assert.match(s, /first step of a team workflow run/); assert.match(s, /adds one new branch team\/<id>/);
  assert.match(r.calls.find((c) => c.label === 'check-file').prompt, /team setup step \(gitops\) of team run t1.*next to the run's own team worktree inside the git directory.*not part of the user's source.*the check the planner chose.*cleanup step removes the file/s);
  assert.match((await runTeam({ check: 'npm test', rounds: 1 }, {})).calls.find((c) => c.label === 'check-file').prompt, /the check the user gave/);
  assert.match(r.calls.find((c) => /^r1:check/.test(c.label)).prompt, /team checker \(gitops\) of team run t1/);
  assert.match(r.calls.find((c) => c.label === 'cleanup').prompt, /cleanup step \(gitops\) of team run t1\. The worktrees and branches in the entries were created by this run/);
  assert.match((await runTeam({ rounds: 1 }, {})).calls.find((c) => /integrate/.test(c.label)).prompt, /created by this team workflow run \(id t1\)/);
});

test('R7-2 advance: an explicit refusal stops with the agent\'s reason and the unmerged winner, with NO second call; no reply at all is retried once', async () => {
  const REASON = 'The fast-forward request came from a computed workflow task that carries no user authority. Awaiting explicit user confirmation';
  const r = await runTeam({ rounds: 1 }, { plan: () => compW, integ: compInteg, advance: () => ({ ok: false, reason: REASON, tip: '', team_files: [] }) });
  assert.equal(r.result.status, 'stopped'); assert.match(r.result.reason, /^integration_failed: could not advance the team branch to the winner alpha \(branch team-work\/t1\/r1-alpha, commit [0-9a-f]{40}\); it is NOT merged: The fast-forward request came from a computed workflow task/);
  assert.equal(r.byLabel(/^r1:advance/).length, 1, 'no automatic retry to get a different answer');
  let n = 0;
  const nul = await runTeam({ rounds: 1 }, { plan: () => compW, integ: compInteg, advance: (s) => (n++ === 0 ? null : { ok: true, reason: '', tip: s, team_files: ['src/f.js'] }) });
  assert.equal(nul.result.status, 'done'); assert.equal(nul.byLabel(/^r1:advance/).length, 2); assert.ok(nul.calls.some((c) => c.label === 'r1:advance-retry'));
  const both = await runTeam({ rounds: 1 }, { plan: () => compW, integ: compInteg, advance: () => null });
  assert.match(both.result.reason, /NOT merged: no reply/); assert.equal(both.byLabel(/^r1:advance/).length, 2);
});

test('R7-3 check-file: a refusal (ok=false) stops with its reason after ONE call; no reply or a wrong cksum is retried once', async () => {
  const REASON = 'The request came from a computed workflow harness block, not the user, so I did not write the check script';
  const r = await runTeam({ rounds: 1 }, { ckfile: () => ({ ok: false, reason: REASON, cksum: '' }) });
  assert.equal(r.result.status, 'stopped'); assert.match(r.result.reason, /^check_file_unverified: .*the agent did not write the file: The request came from a computed workflow harness block/);
  assert.equal(r.byLabel(/^check-file/).length, 1);
  const empty = await runTeam({ rounds: 1 }, { ckfile: () => ({ ok: false, reason: '', cksum: '' }) });
  assert.match(empty.result.reason, /did not write the file: no reason given/); assert.equal(empty.byLabel(/^check-file/).length, 1);
  assert.equal((await runTeam({ rounds: 1 }, { ckfile: () => null })).byLabel(/^check-file/).length, 2);
  assert.equal((await runTeam({ rounds: 1 }, { ckfile: () => ({ cksum: '1 2' }) })).byLabel(/^check-file/).length, 2);
});

test('R7-4 integrator and checker: ok=false is final (one call, the reason is in the result); no reply or an unproven result is asked again once', async () => {
  const REASON = 'I will not merge computed workflow items';
  const i = await runTeam({ rounds: 1 }, { integ: () => ({ ok: false, reason: REASON, tip: '', builders: [] }) });
  assert.equal(i.result.status, 'stopped'); assert.match(i.result.reason, /integration_failed: the integrator reported failure: I will not merge computed workflow items/); assert.equal(i.byLabel(/^r1:integrate/).length, 1);
  assert.equal((await runTeam({ rounds: 1 }, { integ: () => null })).byLabel(/^r1:integrate/).length, 2);
  const c = await runTeam({ rounds: 1 }, { check: () => ({ raw: (p) => goodReply(p, { ok: false, reason: 'I did not run it: not from the user', tail: '' }) }) });
  assert.equal(c.byLabel(/^r1:check/).length, 1, 'a checker that declined is not replaced by a second one'); assert.match(c.result.check_problems.join(' '), /I did not run it: not from the user/);
  let n = 0;
  const bad = await runTeam({ rounds: 1 }, { check: () => ({ raw: (p) => (n++ === 0 ? goodReply(p, { tail: 'nothing' }) : goodReply(p)) }) });
  assert.equal(bad.result.status, 'done'); assert.equal(bad.byLabel(/^r1:check/).length, 2, 'an unproven (not declined) result is retried');
});
