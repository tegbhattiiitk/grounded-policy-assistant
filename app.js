import { retrieve } from './lib/retrieve.js';
import { buildIndex, answer } from './lib/assistant.js';
import { answerLegacy } from './eval/fixtures/legacy-build.js';
import { evaluate } from './eval/evaluate.js';

let state = { index: null, policies: [], labelled: [] };

const el = (id) => document.getElementById(id);

function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>"']/g, (c) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  }[c]));
}

async function loadData() {
  const [tep, rwp, drp, labelled] = await Promise.all([
    fetch('policies/travel_expense.json').then((r) => r.json()),
    fetch('policies/remote_work.json').then((r) => r.json()),
    fetch('policies/data_retention.json').then((r) => r.json()),
    fetch('eval/labelled_questions.json').then((r) => r.json()),
  ]);
  state.policies = [tep, rwp, drp];
  state.labelled = labelled;
  state.index = buildIndex(state.policies);

  el('policyGrid').innerHTML = state.policies
    .map(
      (p) => `<div class="policy-card">
        <div class="name">${escapeHtml(p.policyName)} (${escapeHtml(p.policyId)})</div>
        <div class="meta">Effective ${escapeHtml(p.effectiveDate)} · ${p.sections.length} sections</div>
      </div>`
    )
    .join('');

  const select = el('sampleQuestion');
  select.innerHTML = '<option value="">— pick a sample question —</option>' +
    labelled.map((q) => `<option value="${escapeHtml(q.id)}">${escapeHtml(q.question)}</option>`).join('');
  select.addEventListener('change', () => {
    const q = labelled.find((x) => x.id === select.value);
    el('questionInput').value = q ? q.question : '';
  });
}

function verdictBadge(verdict) {
  return `<span class="verdict-badge verdict-${verdict}">${verdict}</span>`;
}

function renderPassages(question) {
  const hits = retrieve(state.index, question, 1);
  if (hits.length === 0) return '<div class="empty-note">No section scored above 1 shared keyword.</div>';
  return hits
    .map(
      (h) => `<div class="passage"><span class="score">score ${h.score}</span><span class="id">${escapeHtml(h.id)}</span>${escapeHtml(h.text)}</div>`
    )
    .join('');
}

function offlineAnswerHtml(question) {
  const result = answer(state.index, question);
  return `
    <div class="answer-box">
      ${verdictBadge(result.verdict)} <b>${escapeHtml(result.citations.join(', ')) || 'no citations'}</b>
      <div style="margin-top:8px">${escapeHtml(result.explanation)}</div>
    </div>
    <div style="margin-top:10px"><div class="empty-note">Retrieved passages (score ≥ 1 shared keyword):</div>${renderPassages(question)}</div>
  `;
}

async function askOffline(question) {
  el('answerResult').innerHTML = offlineAnswerHtml(question);
}

async function askLive(question) {
  const hits = retrieve(state.index, question, 2);
  const passages = hits.map((h) => ({ id: h.id, policyName: h.policyName, effectiveDate: h.effectiveDate, text: h.text }));
  el('answerResult').innerHTML = '<div class="empty-note">Calling live model…</div>';
  try {
    const res = await fetch('/api/ask-live', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ question, passages }),
    });
    const data = await res.json();
    if (!data.ok) {
      el('answerResult').innerHTML = `<div class="answer-box"><div class="live-note">⚠ ${escapeHtml(data.message)}</div></div>${offlineAnswerHtml(question)}`;
      return;
    }
    el('answerResult').innerHTML = `
      <div class="answer-box">
        <div class="live-note">Live model answer (${escapeHtml(data.model)}):</div>
        <div style="margin-top:8px; white-space:pre-wrap">${escapeHtml(data.text)}</div>
      </div>
      <div style="margin-top:10px"><div class="empty-note">Retrieved passages given to the model:</div>${renderPassages(question)}</div>
    `;
  } catch (err) {
    el('answerResult').innerHTML = `<div class="answer-box">Live call failed: ${escapeHtml(err.message)}</div>`;
  }
}

function runAsk() {
  const question = el('questionInput').value.trim();
  if (!question) return;
  const mode = document.querySelector('input[name=mode]:checked').value;
  if (mode === 'live') askLive(question);
  else askOffline(question);
}

function buildCard(label, summary) {
  const cls = summary.criticalErrorCount > 0 ? 'build-card has-critical' : 'build-card';
  return `<div class="${cls}">
    <h3>${escapeHtml(label)}</h3>
    <span class="pill">accuracy ${(summary.accuracy * 100).toFixed(1)}%</span>
    <span class="pill">critical errors ${summary.criticalErrorCount}</span>
    <span class="pill">citation precision ${summary.citationPrecision}</span>
    <span class="pill">citation recall ${summary.citationRecall}</span>
    <span class="pill">p95 latency ${summary.latencyP95Ms}ms</span>
    <span class="pill">cost/100 req $${summary.costUsdPer100Requests}</span>
  </div>`;
}

function runEvaluation() {
  const legacy = evaluate(state.index, answerLegacy, state.labelled, { buildVersion: 'v1.0.0', mode: 'offline' });
  const current = evaluate(state.index, answer, state.labelled, { buildVersion: 'v1.1.0', mode: 'offline' });

  const rows = current.cases
    .map((c, i) => {
      const legacyCase = legacy.cases[i];
      const flagged = legacyCase.criticalError;
      return `<tr class="${flagged ? 'critical-error' : ''}">
        <td>${escapeHtml(c.id)}</td>
        <td>${escapeHtml(c.question)}</td>
        <td>${escapeHtml(c.expectedVerdict)}</td>
        <td>${escapeHtml(legacyCase.actualVerdict)}${legacyCase.criticalError ? ' ⚠' : ''}</td>
        <td>${escapeHtml(c.actualVerdict)}</td>
      </tr>`;
    })
    .join('');

  el('evalResult').innerHTML = `
    <div class="build-cards" style="margin-top:12px">
      ${buildCard('v1.0.0 — earlier build (fixture only, not shipped)', legacy.summary)}
      ${buildCard('v1.1.0 — current build (shipped in this app)', current.summary)}
    </div>
    <table>
      <thead><tr><th>ID</th><th>Question</th><th>Expected</th><th>v1.0.0 result</th><th>v1.1.0 result</th></tr></thead>
      <tbody>${rows}</tbody>
    </table>
  `;
}

el('askBtn').addEventListener('click', runAsk);
el('runEvalBtn').addEventListener('click', runEvaluation);

loadData().catch((err) => {
  el('policyGrid').innerHTML = `<div class="empty-note">Failed to load: ${escapeHtml(err.message)}</div>`;
});
