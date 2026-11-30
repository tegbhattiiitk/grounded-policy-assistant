import { loadIndex, retrieve } from './retrieve.js';

export function buildIndex(policies) {
  return loadIndex(policies);
}

function resolveCurrent(byId, id) {
  const chain = [id];
  let current = byId.get(id);
  while (current && current.supersededBy && byId.has(current.supersededBy)) {
    current = byId.get(current.supersededBy);
    chain.push(current.id);
  }
  return { current, chain };
}

// Groups retrieved hits by their *current* (non-superseded) section, so a
// question matching an old section is answered from whichever section is
// actually in force today.
export function resolveCandidates(index, hits) {
  const byId = new Map(index.map((s) => [s.id, s]));
  const groups = new Map(); // currentId -> { current, bestScore, supersededFrom: Set }

  for (const hit of hits) {
    const { current, chain } = resolveCurrent(byId, hit.id);
    if (!current) continue;
    const stale = chain.slice(0, -1); // ids resolved away, if any
    if (!groups.has(current.id)) {
      groups.set(current.id, { current, bestScore: hit.score, supersededFrom: new Set(stale) });
    } else {
      const g = groups.get(current.id);
      g.bestScore = Math.max(g.bestScore, hit.score);
      stale.forEach((id) => g.supersededFrom.add(id));
    }
  }

  return Array.from(groups.values())
    .map((g) => ({ ...g.current, score: g.bestScore, supersededFrom: Array.from(g.supersededFrom) }))
    .sort((a, b) => b.score - a.score);
}

// Full, correct answer logic: retrieve -> resolve supersession -> check for
// an explicitly flagged conflict on the top candidate before answering.
export function answer(index, question, { minScore = 2 } = {}) {
  const hits = retrieve(index, question, minScore);
  if (hits.length === 0) {
    return { verdict: 'absent', question, citations: [], explanation: 'No policy section scored above the relevance threshold.' };
  }

  const candidates = resolveCandidates(index, hits);
  const top = candidates[0];
  const conflictIds = top.conflictsWith || [];
  const conflicting = candidates.find((c) => c.id !== top.id && conflictIds.includes(c.id));

  if (conflicting) {
    return {
      verdict: 'conflicting',
      question,
      citations: [top.id, conflicting.id].sort(),
      explanation: `Section ${top.id} and section ${conflicting.id} give different answers and neither supersedes the other. This needs a human decision, not a guess.`,
    };
  }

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
