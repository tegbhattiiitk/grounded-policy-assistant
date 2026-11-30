import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { buildIndex, answer } from '../lib/assistant.js';
import { answerLegacy } from './fixtures/legacy-build.js';
import { evaluate } from './evaluate.js';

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

const index = buildIndex(loadPolicies());
const labelled = loadLabelled();

const builds = [
  { version: 'v1.0.0', fn: answerLegacy, note: 'earlier build, no conflict check (kept as a fixture)' },
  { version: 'v1.1.0', fn: answer, note: 'current build, shipped in the live app' },
];

mkdirSync(path.join(root, 'eval', 'results'), { recursive: true });

for (const build of builds) {
  const result = evaluate(index, build.fn, labelled, { buildVersion: build.version, mode: 'offline' });
  result.generatedAt = new Date().toISOString();
  result.note = build.note;
  const outPath = path.join(root, 'eval', 'results', `${build.version}.json`);
  writeFileSync(outPath, JSON.stringify(result, null, 2) + '\n');
  console.log(`${build.version}: accuracy=${result.summary.accuracy} criticalErrors=${result.summary.criticalErrorCount} -> ${outPath}`);
}
