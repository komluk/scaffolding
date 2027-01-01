// node --test tests/workflows/team.review10.test.mjs (offline, stubbed agent(), real team.js + team-prompts.js): a check that the planner returns in a form the workflow refuses (several lines, too long) is never dropped silently.
import test from 'node:test';
import assert from 'node:assert/strict';
import { runTeam, PLAN, sha } from './harness.mjs';

// a check as a task may give it: one command over several lines, backslash continuations, single quotes, an awk program
const LINES = ["awk -F, 'NR>1 { s += $2 } END { if (s != 6) exit 1 }' data.csv \\", '  && node test.js \\', '  && test -f out.txt'];
const ML = LINES.join('\n'), ONE = "awk -F, 'NR>1 { s += $2 } END { if (s != 6) exit 1 }' data.csv && node test.js && test -f out.txt";
const plans = (seq) => { const seen = []; return { seen, plan: (p) => { seen.push(p); return { ...PLAN, check: seq[Math.min(seen.length, seq.length) - 1] }; } }; };
const planCalls = (r) => r.calls.filter((c) => /^plan\d/.test(c.label));
const errorsOf = (prompt) => JSON.parse(prompt.match(/```json\n([\s\S]*?)\n```/)[1]).previous_plan_errors;

test('a multi-line check from the planner is a plan error: the planner is asked again with the reason and returns the same command as one line; the split is kept', async () => {
  const { seen, plan } = plans([ML, ONE]);
  const r = await runTeam({}, { plan });
  assert.equal(seen.length, 2, 'asked a second time'); assert.equal(planCalls(r).length, 2);
  const errs = errorsOf(seen[1]).join(' | ');
  assert.match(errs, /more than one line/); assert.match(errs, /ONE line/); assert.match(errs, /join/i); assert.ok(errs.includes("awk -F,"), 'the refused command is shown to the planner: ' + errs);
  assert.equal(r.result.mode, 'split', r.result.reason); assert.equal(r.result.check, ONE); assert.deepEqual(errorsOf(seen[0]), []);
  assert.ok(r.result.status.startsWith('done'), r.result.status + ': ' + r.result.reason); assert.equal(r.result.verified, r.result.status === 'done');
});

test('a check that is still refused for its form after the second try stops the run with plan_invalid: the refused check and the reason are in the reason and in check_problems; no builder ran', async () => {
  const { seen, plan } = plans([ML, ML]);
  const r = await runTeam({}, { plan });
  assert.equal(seen.length, 2); assert.equal(r.result.status, 'stopped'); assert.match(r.result.reason, /^plan_invalid: /); assert.match(r.result.reason, /more than one line/); assert.ok(r.result.reason.includes('awk -F,'), r.result.reason);
  assert.ok(r.result.check_problems.some((p) => /more than one line/.test(p) && p.includes('awk -F,')), JSON.stringify(r.result.check_problems));
  assert.equal(r.calls.filter((c) => /^r\d+:/.test(c.label)).length, 0, 'no builder, checker or skeptic ran');
  const long = plans(['x'.repeat(4001), 'y'.repeat(4001)]), l = await runTeam({}, { plan: long.plan });
  assert.match(l.result.reason, /characters long/); assert.equal(long.seen.length, 2);
  const mixed = plans([ML, 'Run npm test']), m = await runTeam({}, { plan: mixed.plan });
  assert.equal(m.result.status, 'stopped'); assert.ok(m.result.check_problems.some((p) => /^plan1: .*more than one line/.test(p)), 'the first refusal stays in check_problems: ' + JSON.stringify(m.result.check_problems)); assert.match(m.result.reason, /not a sentence/, 'the last error is in the reason');
});

test('an empty or missing check keeps its meaning: no check could be determined, solo, one round, one planner call; a trailing newline is not "more than one line"', async () => {
  for (const c of ['', undefined, '  \n ']) {
    const { seen, plan } = plans([c]); const r = await runTeam({}, { plan });
    assert.equal(seen.length, 1, JSON.stringify(c)); assert.equal(r.result.mode, 'solo'); assert.equal(r.result.check, null); assert.equal(r.result.rounds, 1); assert.match(r.result.reason, /^unverified: no check command/); assert.deepEqual(r.result.check_problems, []);
  }
  const nl = plans(['npm test\n']), r = await runTeam({}, { plan: nl.plan });
  assert.equal(nl.seen.length, 1, 'a trailing newline is trimmed, not refused'); assert.equal(r.result.check, 'npm test'); assert.equal(r.result.mode, 'split');
});

test('a trivially true check from the planner is never a check: the run is solo and unverified, it is NOT asked again (a second try only invites an invented check), and the refused check is named in check_problems and in the reason', async () => {
  for (const c of ['true', 'exit 0', 'npm test || true']) {
    const { seen, plan } = plans([c]); const r = await runTeam({}, { plan });
    assert.equal(seen.length, 1, c); assert.equal(r.result.check, null); assert.equal(r.result.mode, 'solo'); assert.equal(r.result.verified, false); assert.equal(r.result.status, 'stopped');
    assert.match(r.result.reason, /^unverified: no check command/); assert.ok(r.result.reason.includes(c) && /cannot fail/.test(r.result.reason), 'the reason names it: ' + r.result.reason);
    assert.ok(r.result.check_problems.some((p) => p.includes(c) && /cannot fail/.test(p)), JSON.stringify(r.result.check_problems));
  }
});

test('the planner is told that check is ONE line and that a multi-line command of the task is joined without other changes; the same is in the schema', async () => {
  const r = await runTeam({}, {});
  const p = r.calls.find((c) => /^plan/.test(c.label));
  assert.match(p.prompt, /"check" is ONE line/); assert.match(p.prompt, /multi-line command/); assert.match(p.prompt, /join the continuation lines/); assert.match(p.prompt, /change nothing else/);
  assert.match(p.opts.schema.properties.check.description, /ONE line/); assert.match(p.opts.schema.properties.check.description, /joined/);
});

test('a check from a multi-line block of the task is not recognised as "given in the task" by verdict(): without the match the run ends done_needs_review, the safe side (documented, unchanged)', async () => {
  const task = 'Make the data pass. The check is:\n```\n' + ML + '\n```';
  const { plan } = plans([ONE]);
  const r = await runTeam({ task }, { plan });
  assert.equal(r.result.status, 'done_needs_review', r.result.reason); assert.match(r.result.reason, /chosen by the planner, not by you/);
});

test('a check the USER gave is used as given and never replaced or refused by what the planner returns; the second try of the planner does not touch it', async () => {
  const { seen, plan } = plans([ML, ML]), r = await runTeam({ check: 'npm test' }, { plan });
  assert.equal(seen.length, 1, 'the planner check is irrelevant when the user gave one: no second try'); assert.equal(r.result.check, 'npm test'); assert.equal(r.result.mode, 'split'); assert.deepEqual(r.result.check_problems, []);
});

test('plan_invalid after a refused check tells the caller how to get out (pass the check on one line); a plan that failed for another reason does not say so; every refusal of every try stays in check_problems', async () => {
  const { plan } = plans([ML, ML]), r = await runTeam({}, { plan });
  assert.match(r.result.reason, /--check "<command>"/); assert.deepEqual(r.result.check_problems.map((p) => p.slice(0, 6)), ['plan1:', 'plan2:']);
  const other = await runTeam({}, { plan: () => ({ ...PLAN, mode: 'split', workers: [PLAN.workers[0]] }) });
  assert.match(other.result.reason, /^plan_invalid: /); assert.ok(!/--check/.test(other.result.reason), 'no hint about the check when it was not the problem: ' + other.result.reason); assert.deepEqual(other.result.check_problems, []);
});

test('the error sent back to the planner names the refused command itself', async () => {
  const { seen, plan } = plans([ML, ONE]); await runTeam({}, { plan });
  const e = errorsOf(seen[1]).join(' '); assert.ok(e.includes(JSON.stringify(ML).slice(1, 40)), e); assert.match(e, /\\n/, 'the newlines are visible in the quoted command');
});

// the second check of the planner must be the SAME command as the first, refused one: a changed command must not end "done"
const both = async (first, second, task = {}) => { const { plan } = plans([first, second]), r = await runTeam(task, { plan }); return r.result; };

test('the three rows: the second check of the planner is not provably the refused one -> done_needs_review that quotes both checks, never done', async () => {
  for (const [first, second] of [['npm test\nnpm run lint', 'npm test npm run lint'], ['npm test\nnpm run lint', 'npm test'], ['npm test\n./e2e.sh', 'npm test']]) {
    const x = await both(first, second, { task: 'Make it pass. Run ' + second }), why = first + ' -> ' + second;
    assert.equal(x.status, 'done_needs_review', why + ': ' + x.reason); assert.equal(x.verified, false, why);
    assert.match(x.reason, /first returned a check that was refused for its form/, why); assert.ok(x.reason.includes(JSON.stringify(first).slice(1, -1).slice(0, 12)), 'quotes the first: ' + x.reason); assert.ok(x.reason.includes(JSON.stringify(second)), 'quotes the one that ran: ' + x.reason);
  }
});

test('a correct join of the refused check (continuations, single quotes, awk) still ends done; so do separate commands joined with &&, with or without blank lines, and a line ending in && or ||', async () => {
  const ok = [[ML, ONE], ['npm test \\\n  --silent', 'npm test --silent'], ['npm test\nnpm run lint', 'npm test && npm run lint'], ['npm test\n\n  npm run lint\n', 'npm test && npm run lint'], ['npm test &&\nnpm run lint', 'npm test && npm run lint'], ['npm test ||\nnpm run lint', 'npm test || npm run lint'], ['npm test\r\nnpm run lint', 'npm test && npm run lint']];
  for (const [first, second] of ok) { const x = await both(first, second, { task: 'Make it pass. Run ' + second }); assert.ok(!/not provably the same/.test(x.reason), JSON.stringify(first) + ': ' + x.reason); assert.equal(x.check, second); if (!/\|\||awk/.test(second)) { assert.equal(x.status, 'done', JSON.stringify(first) + ': ' + x.reason); assert.equal(x.verified, true); } else assert.ok(x.status.startsWith('done'), 'an awk or || command is not a standard entrypoint, so done_needs_review for THAT reason only: ' + x.reason); }
});

test('any doubt is "not the same": a comment, a heredoc, a newline inside quotes (also after a backslash), a longer second check; the reason quotes both', async () => {
  const doubt = [['npm test # fast\nnpm run lint', 'npm test && npm run lint'], ['npm test <<EOF\nx\nEOF', 'npm test'], ["npm test -- 'a\nb'", "npm test -- 'a b'"], ['npm test -- "a\nb"', 'npm test -- "a b"'], ["node -e 'x\\\ny'", "node -e 'x y'"], ['npm test\nnpm run lint', 'npm test && npm run lint && npm run build']];
  for (const [first, second] of doubt) { const x = await both(first, second, { task: 'Make it pass. Run ' + second }); assert.equal(x.status, 'done_needs_review', JSON.stringify(first) + ': ' + x.reason); assert.match(x.reason, /not provably the same command/); assert.ok(x.reason.includes(JSON.stringify(second))); }
});

test('only the FIRST refused check is compared: a later refusal does not replace it; a planner that was not refused for its form (trivial check, no refusal) is not compared', async () => {
  const x = await both('npm test\nnpm run lint', 'npm test', { task: 'Run npm test' }); assert.equal(x.status, 'done_needs_review');
  const { plan } = plans(['npm test\nnpm run lint', 'npm test\nnpm run lint', 'npm test']); const r = await runTeam({ task: 'Run npm test' }, { plan }); assert.ok(r.result.status !== 'done', 'three tries are not possible: ' + r.result.status);
  const y = await both('npm test', 'npm test', { task: 'Run npm test' }); assert.equal(y.status, 'done', y.reason);
});

test('both the error sent back and the planner prompt say: put && between lines that are separate commands', async () => {
  const { seen, plan } = plans([ML, ONE]), r = await runTeam({}, { plan });
  assert.match(errorsOf(seen[1]).join(' '), /put && between lines that are separate commands/); assert.match(planCalls(r)[0].prompt, /put && between lines that are separate commands/);
});

test('doubt that a plain string comparison would miss: the joined form is EQUAL to the second check, but the first contains a comment, a heredoc or a quoted newline, so it is still "not provably the same"', async () => {
  const eq = [['npm test # a\nnpm run lint', 'npm test # a && npm run lint'], ['cat <<EOF\nx\nEOF', 'cat <<EOF && x && EOF'], ["grep 'a\nb' f", "grep 'a && b' f"], ['grep "a\nb" f', 'grep "a && b" f'], ["grep 'x' 'a\nb'", "grep 'x' 'a && b'"], ['grep "x" "a\nb"', 'grep "x" "a && b"']];
  for (const [first, second] of eq) { const x = await both(first, second, { task: 'Run ' + second }); assert.equal(x.status, 'done_needs_review', JSON.stringify(first) + ': ' + x.reason); assert.match(x.reason, /not provably the same command/, JSON.stringify(first)); }
  const ok = [["grep 'a b' \\\n  'c'", "grep 'a b' 'c'"], ['np\\\nm test', 'npm test']];   // quotes without a newline and a bare continuation are joined exactly
  for (const [first, second] of ok) { const x = await both(first, second, { task: 'Run ' + second }); assert.ok(!/not provably/.test(x.reason), JSON.stringify(first) + ': ' + x.reason); assert.equal(x.check, second); }
});

test('a long refused check (over 600 characters, under the limit) is compared as a whole, not as the clipped text: a correct join still ends done, the reason of a wrong one is clipped', async () => {
  const lines = Array.from({ length: 30 }, (_, i) => `npm run step${i}${'x'.repeat(20)}`), first = lines.join('\n'), second = lines.join(' && ');
  assert.ok(first.length > 600 && first.length < 4000);
  const x = await both(first, second, { task: 'Run ' + second }); assert.ok(!/not provably/.test(x.reason), x.reason); assert.equal(x.check, second);
  const y = await both(first, second.replace('step29', 'step28'), { task: 'Run x' }); assert.equal(y.status, 'done_needs_review'); assert.match(y.reason, /not provably the same command/);
});
