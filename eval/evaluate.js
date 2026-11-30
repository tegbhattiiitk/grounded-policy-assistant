// Uses the global `performance` clock (available in both Node and the
// browser) so this module runs unmodified in the UI and under node:test.
const performance = globalThis.performance;

function sameSet(a, b) {
  if (a.length !== b.length) return false;
  const bs = new Set(b);
  return a.every((x) => bs.has(x));
}

function percentile(sorted, p) {
  if (sorted.length === 0) return 0;
  const idx = Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1);
  return sorted[Math.max(0, idx)];
}

// Runs `answerFn` over every labelled question and scores it. A "critical
// error" is a confidently given answer (verdict 'answerable') on a question
// that should have abstained (expected 'absent' or 'conflicting') - the
// highest-risk failure mode for a grounded assistant, worse than an
// imprecise citation on a question it was right to answer.
export function evaluate(index, answerFn, labelledQuestions, { buildVersion, mode }) {
  const cases = labelledQuestions.map((q) => {
    const start = performance.now();
    const result = answerFn(index, q.question);
    const latencyMs = performance.now() - start;

    const verdictCorrect = result.verdict === q.expectedVerdict;
    const citationsCorrect = sameSet(result.citations, q.expectedCitations);
    const correct = verdictCorrect && citationsCorrect;
    const criticalError = q.expectedVerdict !== 'answerable' && result.verdict === 'answerable';

    return {
      id: q.id,
      question: q.question,
      category: q.category,
      expectedVerdict: q.expectedVerdict,
      actualVerdict: result.verdict,
      expectedCitations: q.expectedCitations,
      actualCitations: result.citations,
      correct,
      criticalError,
      latencyMs: Number(latencyMs.toFixed(4)),
    };
  });

  const total = cases.length;
  const correctCount = cases.filter((c) => c.correct).length;
  const abstentionCases = cases.filter((c) => c.expectedVerdict !== 'answerable');
  const abstentionCorrect = abstentionCases.filter((c) => c.actualVerdict === c.expectedVerdict).length;

  const withExpectedCitations = cases.filter((c) => c.expectedCitations.length > 0);
  let precisionNumerator = 0, precisionDenominator = 0, recallNumerator = 0, recallDenominator = 0;
  for (const c of withExpectedCitations) {
    const expectedSet = new Set(c.expectedCitations);
    const actualSet = new Set(c.actualCitations);
    const overlap = c.actualCitations.filter((x) => expectedSet.has(x)).length;
    precisionNumerator += overlap;
    precisionDenominator += c.actualCitations.length;
    recallNumerator += overlap;
    recallDenominator += c.expectedCitations.length;
  }

  const latencies = cases.map((c) => c.latencyMs).sort((a, b) => a - b);
  const criticalErrorCount = cases.filter((c) => c.criticalError).length;

  return {
    schemaVersion: '1.0',
    buildVersion,
    mode,
    cases,
    summary: {
      totalCases: total,
      accuracy: Number((correctCount / total).toFixed(4)),
      abstentionAccuracy: abstentionCases.length > 0 ? Number((abstentionCorrect / abstentionCases.length).toFixed(4)) : null,
      citationPrecision: precisionDenominator > 0 ? Number((precisionNumerator / precisionDenominator).toFixed(4)) : null,
      citationRecall: recallDenominator > 0 ? Number((recallNumerator / recallDenominator).toFixed(4)) : null,
      criticalErrorCount,
      criticalErrorRate: Number((criticalErrorCount / total).toFixed(4)),
      latencyP50Ms: Number(percentile(latencies, 50).toFixed(4)),
      latencyP95Ms: Number(percentile(latencies, 95).toFixed(4)),
      latencyMeanMs: Number((latencies.reduce((a, b) => a + b, 0) / latencies.length).toFixed(4)),
      costUsdPer100Requests: mode === 'offline' ? 0 : null,
      costNote: mode === 'offline'
        ? 'Offline lexical retrieval only - no model call, so measured cost is genuinely $0.'
        : 'Live mode cost depends on the configured model and is not measured by this offline evaluation.',
    },
  };
}
