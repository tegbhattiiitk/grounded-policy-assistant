import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { buildIndex, answer } from '../lib/assistant.js';
import { answerLegacy } from '../eval/fixtures/legacy-build.js';
import { evaluate } from '../eval/evaluate.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.join(__dirname, '..');

function loadPolicies() {
  return ['travel_expense.json', 'remote_work.json', 'data_retention.json'].map((f) =>
    JSON.parse(readFileSync(path.join(root, 'policies', f), 'utf8'))
  );
}

function loadLabelled() {
  return JSON.parse(readFileSync(path.join(root, 'eval', 'labelled_questions.json'), 'utf8'));
}

function index() {
  return buildIndex(loadPolicies());
}

test('answerable question cites exactly the right section', () => {
  const result = answer(index(), 'How much is the home office equipment stipend?');
  assert.equal(result.verdict, 'answerable');
  assert.deepEqual(result.citations, ['RWP-2']);
  assert.match(result.explanation, /\$500/);
});

test('absent question abstains with no citations', () => {
  const result = answer(index(), 'What is the parental leave policy?');
  assert.equal(result.verdict, 'absent');
  assert.deepEqual(result.citations, []);
});

test('a question with only loose keyword overlap (e.g. "expense") still abstains', () => {
  const result = answer(index(), 'Can I expense a personal gym membership?');
  assert.equal(result.verdict, 'absent');
});

test('superseded-policy question resolves to the current section, not the stale one', () => {
  const result = answer(index(), 'What is the daily meal per diem?');
  assert.equal(result.verdict, 'answerable');
  assert.deepEqual(result.citations, ['TEP-3b']);
  assert.match(result.explanation, /65/);
  assert.match(result.explanation, /supersedes TEP-3/);
});

test('conflicting-policy question abstains and cites both sides, not just the top match', () => {
  const result = answer(
    index(),
    'What class of flight should an international remote employee book for a long business trip?'
  );
  assert.equal(result.verdict, 'conflicting');
  assert.deepEqual(result.citations, ['RWP-4', 'TEP-5']);
});

test('a retrieved but non-conflicting, lower-scoring section does not change the verdict', () => {
  // "How long are financial records retained?" also loosely matches DRP-3
  // (performance review records) but should still answer from DRP-2 alone.
  const result = answer(index(), 'How long are financial records retained?');
  assert.equal(result.verdict, 'answerable');
  assert.deepEqual(result.citations, ['DRP-2']);
});

test('measured regression: the legacy build (no conflict check) has exactly one critical error', () => {
  const summary = evaluate(index(), answerLegacy, loadLabelled(), { buildVersion: 'v1.0.0', mode: 'offline' }).summary;
  assert.equal(summary.criticalErrorCount, 1);
  assert.equal(summary.accuracy, 0.875);
});

test('measured regression: the fixed build has zero critical errors and 100% accuracy', () => {
  const summary = evaluate(index(), answer, loadLabelled(), { buildVersion: 'v1.1.0', mode: 'offline' }).summary;
  assert.equal(summary.criticalErrorCount, 0);
  assert.equal(summary.accuracy, 1);
  assert.equal(summary.abstentionAccuracy, 1);
  assert.equal(summary.citationPrecision, 1);
  assert.equal(summary.citationRecall, 1);
});

test('committed eval result file matches a fresh run on every deterministic field (not timing, which varies run to run)', () => {
  const live = evaluate(index(), answer, loadLabelled(), { buildVersion: 'v1.1.0', mode: 'offline' });
  const committed = JSON.parse(readFileSync(path.join(root, 'eval', 'results', 'v1.1.0.json'), 'utf8'));
  const { latencyP50Ms, latencyP95Ms, latencyMeanMs, ...liveDeterministic } = live.summary;
  const { latencyP50Ms: _p50, latencyP95Ms: _p95, latencyMeanMs: _mean, ...committedDeterministic } = committed.summary;
  assert.deepEqual(liveDeterministic, committedDeterministic);
});
