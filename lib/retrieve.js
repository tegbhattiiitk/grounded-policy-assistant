// Deterministic lexical retrieval: no embeddings, no model call. Tokenizes
// the question and every section's text, scores by shared significant-word
// overlap, and returns sections above a minimum score. This is a documented
// limitation (see README): it is keyword overlap, not semantic search.

const STOPWORDS = new Set([
  'the', 'is', 'a', 'an', 'of', 'to', 'for', 'on', 'in', 'and', 'or', 'what',
  'how', 'does', 'do', 'i', 'can', 'my', 'are', 'this', 'that', 'be', 'me',
  'with', 'at', 'any', 'per',
]);

function normalizeToken(raw) {
  let t = raw.toLowerCase().replace(/[^a-z0-9$]/g, '');
  if (t.length > 4 && t.endsWith('ies')) t = t.slice(0, -3) + 'y';
  else if (t.length > 4 && t.endsWith('es')) t = t.slice(0, -2);
  else if (t.length > 3 && t.endsWith('s') && !t.endsWith('ss')) t = t.slice(0, -1);
  return t;
}

export function tokenize(text) {
  return text
    .split(/\s+/)
    .map(normalizeToken)
    .filter((t) => t.length > 1 && !STOPWORDS.has(t));
}

export function loadIndex(policies) {
  const sections = [];
  for (const policy of policies) {
    for (const section of policy.sections) {
      sections.push({
        ...section,
        policyId: policy.policyId,
        policyName: policy.policyName,
        tokens: new Set(tokenize(`${section.heading} ${section.text}`)),
      });
    }
  }
  return sections;
}

export function retrieve(index, question, minScore = 2) {
  const qTokens = new Set(tokenize(question));
  const scored = index.map((section) => {
    let score = 0;
    for (const t of qTokens) if (section.tokens.has(t)) score += 1;
    return { section, score };
  });
  return scored
    .filter((s) => s.score >= minScore)
    .sort((a, b) => b.score - a.score)
    .map((s) => ({ ...s.section, score: s.score }));
}
