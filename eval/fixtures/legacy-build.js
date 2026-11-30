// Fixture only - not used by the live app (index.html/app.js always use the
// current, fixed lib/assistant.js). This reproduces an earlier build that
// retrieved and resolved supersession correctly but never checked the
// `conflictsWith` field, so it answered confidently even when a second,
// contradicting section was retrieved. Kept so Project 24 (AI Release and
// Risk Readiness) has a real "build that passes average accuracy but still
// has a critical error" to gate on, built from an actual code path rather
// than hand-typed numbers.
import { retrieve } from '../../lib/retrieve.js';
import { resolveCandidates } from '../../lib/assistant.js';

export function answerLegacy(index, question, { minScore = 2 } = {}) {
  const hits = retrieve(index, question, minScore);
  if (hits.length === 0) {
    return { verdict: 'absent', question, citations: [], explanation: 'No policy section scored above the relevance threshold.' };
  }

  const candidates = resolveCandidates(index, hits);
  const top = candidates[0];
  // BUG: no conflictsWith check here - always answers from the top candidate.

  const note = top.supersededFrom.length > 0
    ? ` (supersedes ${top.supersededFrom.join(', ')}, which ${top.supersededFrom.length === 1 ? 'is' : 'are'} no longer in force)`
    : '';

  return {
    verdict: 'answerable',
    question,
    citations: [top.id],
    explanation: `${top.text}${note}`,
  };
}
