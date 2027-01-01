// node --test tests/workflows/team.prompts.test.mjs  (offline): the internal workflow team-prompts and the way team.js uses it.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { runTeam, PLAN, sha } from './harness.mjs';

const GREEN = { exit: 0, passed: 9, failed: 0 };
const solo = { mode: 'solo', reason: '', check: 'npm test', workers: [] };
const childSrc = fs.readFileSync(fileURLToPath(new URL('../../workflows/team-prompts.js', import.meta.url)), 'utf8');
const teamSrc = fs.readFileSync(fileURLToPath(new URL('../../workflows/team.js', import.meta.url)), 'utf8');

test('files stay small, the child is marked internal and holds no agent call; all agent() calls are in team.js', () => {
  for (const [n, s] of [['team.js', teamSrc], ['team-prompts.js', childSrc]]) assert.ok(s.split('\n').length - 1 <= 500, `${n} has ${s.split('\n').length - 1} lines`);
  assert.ok(teamSrc.split('\n').length - 1 <= 500, 'team.js stays under the limit');
  assert.match(childSrc, /name: 'team-prompts'/); assert.match(childSrc, /description: 'INTERNAL, not a command/);
  assert.ok(!/(^|[^.\w'"])agent\(/m.test(childSrc.split('\n').filter((l) => !l.trim().startsWith('//')).join('\n').replace(/'[^']*'/g, "''")), 'the child never calls agent()');
  assert.match(teamSrc, /workflow\('scaffolding:team-prompts'/);
});

test('every step returns a non-empty prompt and a valid object schema; every agent call of a full run carries a schema from the child', async () => {
  const r = await runTeam({ rounds: 3 }, { plan: () => PLAN, check: (n) => (n === 1 ? { exit: 1, passed: 8, failed: 1 } : GREEN) });
  const steps = new Set(r.promptsCalls);
  for (const s of ['setup', 'plan', 'checkfile', 'build', 'integrate', 'checker', 'skeptic', 'judge', 'cleanup']) assert.ok(steps.has(s), `step ${s} was asked for`);
  for (const c of r.calls.filter((x) => !/^check-file|^plan|^setup|^cleanup/.test(x.label) || true)) {
    assert.ok(typeof c.prompt === 'string' && c.prompt.length > 200, c.label); assert.equal(c.opts.schema.type, 'object', c.label); assert.ok(Array.isArray(c.opts.schema.required) && c.opts.schema.required.length, c.label);
  }
  assert.equal(r.promptsCalls.length, r.calls.length, 'one prompt request per agent call');
  const adv = await runTeam({ rounds: 1 }, { plan: () => ({ ...PLAN, mode: 'compete', workers: PLAN.workers.map((w) => ({ ...w, owns: [] })) }), check: () => GREEN });
  assert.ok(adv.promptsCalls.includes('advance'), 'compete mode asks for the advance prompt');
});

test('the child decides nothing: an unknown step returns no prompt, and team.js then behaves like an agent that returned nothing', async () => {
  const r = await runTeam({ rounds: 2 }, { plan: () => solo, check: () => GREEN, prompts: (a, real) => (a.step === 'skeptic' ? { prompt: '', schema: null } : real()) });
  assert.ok(r.result.status !== 'done', 'a skeptic that cannot be asked never gives done'); assert.equal(r.calls.filter((c) => /skeptic/.test(c.label)).length, 0);
});

test('child throws on SETUP: the result says the internal workflow could not be loaded (installation problem); no agent was started', async () => {
  const r = await runTeam({}, { plan: () => solo, prompts: () => { throw new Error('workflow not found: scaffolding:team-prompts'); } });
  assert.equal(r.result.status, 'error'); assert.match(r.result.reason, /^setup_failed: the internal workflow scaffolding:team-prompts could not be loaded/); assert.match(r.result.reason, /installation problem/); assert.match(r.result.reason, /workflow not found/);
  assert.equal(r.calls.length, 0, 'no agent call'); assert.equal(r.result.agents, 0, 'agents counts only started agents');
});

test('child returns nothing on SETUP: same clear message', async () => {
  for (const nothing of [undefined, null, {}, { prompt: '' }, { prompt: 'x' }]) {
    const r = await runTeam({}, { plan: () => solo, prompts: () => nothing });
    assert.equal(r.result.status, 'error', JSON.stringify(nothing)); assert.match(r.result.reason, /scaffolding:team-prompts could not be loaded or returned no prompt/); assert.equal(r.calls.length, 0);
  }
});

test('child throws or returns nothing in a LATER round: like an agent failure (null), the run does not crash and never reports done', async () => {
  const when = (step, n) => (a, real, k) => (a.step === step && (n === undefined || k >= n) ? (() => { throw new Error('boom'); })() : real());
  for (const step of ['build', 'integrate', 'checker', 'skeptic', 'judge', 'cleanup']) {
    const r = await runTeam({ rounds: 3 }, { plan: () => PLAN, check: (n) => (n === 1 ? { exit: 1, passed: 8, failed: 1 } : GREEN), prompts: when(step) });
    assert.notEqual(r.result.status, 'done', step); assert.ok(r.result.status && typeof r.result.reason === 'string', `${step}: ${JSON.stringify(r.result.status)}`);
    assert.ok(!/setup_failed/.test(r.result.reason), step);
  }
  const late = await runTeam({ rounds: 3 }, { plan: () => PLAN, check: (n) => (n === 1 ? { exit: 1, passed: 8, failed: 1 } : GREEN), prompts: (a, real, k) => (k > 14 ? null : real()) });
  assert.ok(late.result.status, 'a run whose child fails late still returns a result'); assert.notEqual(late.result.status, 'done');
});

test('cleanup child failure: all worktrees are kept and listed, the checkout fingerprint counts as not comparable, the outcome is not lost', async () => {
  const r = await runTeam({ rounds: 2 }, { plan: () => solo, check: () => GREEN, prompts: (a, real) => { if (a.step === 'cleanup') throw new Error('gone'); return real(); } });
  assert.ok(r.result.kept_worktrees.length >= 1, 'every worktree kept'); assert.ok(r.result.kept_worktrees.every((k) => /cleanup agent failed/.test(k.why)));
  assert.equal(r.result.user_checkout_changed, true); assert.notEqual(r.result.status, 'done'); assert.ok(r.result.team_branch && r.result.tip, 'the run keeps its outcome');
});

test('agents counts only agents that really started; the child needs no agent', async () => {
  const r = await runTeam({ rounds: 1 }, { plan: () => solo, check: () => GREEN });
  assert.equal(r.result.agents, r.calls.length);
});
