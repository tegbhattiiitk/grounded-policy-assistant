# Grounded Policy Assistant

A local tool that answers questions against three fictional company policies,
cites the exact section it used, and refuses to guess when the evidence is
missing or when two sections genuinely disagree. Ships with a labelled
evaluation set and a real measured example of a bug that slipped past
accuracy alone — kept as a fixture for
[AI Release and Risk Readiness](https://github.com/tegbhattiiitk/ai-release-readiness),
which consumes this project's versioned evaluation files to make a release
recommendation.

## Stack

Plain HTML/CSS/JS in the browser, served by a dependency-free Node `http`
server. No embeddings, no vector database. Retrieval is deterministic
keyword-overlap scoring (`lib/retrieve.js`); the answer logic
(`lib/assistant.js`) and the evaluation harness (`eval/evaluate.js`) are pure
ES modules that run unmodified in the browser, under `node --test`, and in
the `eval/run-eval.mjs` CLI script.

**Which parts use a model:** none, by default. The offline path (default) is
retrieval + supersession resolution + an explicit conflict check — no LLM
call, which is why it is free and perfectly reproducible, and why the test
suite and the two committed evaluation files are entirely offline. An
optional **Live model** toggle sends the same retrieved passages to the
Claude API (`server.js`, `/api/ask-live`) if `ANTHROPIC_API_KEY` is set on the
server; without a key it falls back to the offline result and says so
explicitly in the UI, rather than silently pretending to be live.

## Run it

```
node server.js
```

Opens `http://localhost:5052`. For live model mode: `ANTHROPIC_API_KEY=sk-...
node server.js`. Without a key, the Live model radio button still works —
it calls the server, gets told the key is missing, and shows the offline
answer with that notice attached.

## How it works

1. **Retrieve** — tokenize the question and every policy section (lowercase,
   strip punctuation, drop stopwords, light plural-stripping), score by
   shared significant words, keep sections scoring ≥ 2.
2. **Resolve supersession** — if the top-scoring section has been superseded
   (`supersededBy` points to a newer section), answer from the current
   section instead, and say so ("supersedes TEP-3, which is no longer in
   force").
3. **Check for conflict** — if the top section's `conflictsWith` list
   includes another retrieved section, abstain with verdict `conflicting`
   and cite both IDs instead of guessing which one is right.
4. **Abstain on absence** — if nothing scores ≥ 2, verdict is `absent`, no
   citations, no answer invented.

Conflict detection here relies on an explicit `conflictsWith` cross-reference
authored into the fixture data, the way a real policy register would flag a
known contradiction — it is not independent reasoning about contradicting
numbers. That's a named limitation, not a hidden one.

## A measured bug, found by testing, not invented for the demo

Building this surfaced a real gap: an earlier version of the answer logic
resolved supersession correctly but never checked `conflictsWith`, so it
answered the conflicting flight-class question confidently from whichever
section scored higher — wrong, and worse, *confidently* wrong. That earlier
logic is kept as `eval/fixtures/legacy-build.js`, explicitly labelled as a
fixture only, never used by the live app.

Running both builds through the same 8 labelled questions
(`node eval/run-eval.mjs`, or the **Run Evaluation** button in the app,
which runs both live in the browser):

| Build | Accuracy | Critical errors | Citation precision | Citation recall |
|---|---|---|---|---|
| v1.0.0 (legacy, fixture only) | 87.5% | **1** | 1.0 | 0.857 |
| v1.1.0 (current, shipped) | 100% | **0** | 1.0 | 1.0 |

A critical error here means: the assistant answered confidently
(`verdict: 'answerable'`) on a question that should have abstained
(`absent` or `conflicting`). v1.0.0 passes a conventional 80%+ accuracy bar
while still confidently answering the one question it should have refused —
exactly the gap Project 24's release gate is built to catch. These are
synthetic demo numbers over 8 fixed questions, not a production evaluation.

## Tests

```
node --test
```

9/9 passing, covering the brief's four required question types plus the
measured regression:

- **Answerable** — cites exactly the right section.
- **Absent** — abstains with no citations, including a case with loose but
  insufficient keyword overlap ("expense" alone isn't enough).
- **Superseded** — resolves to the current section, not the stale one.
- **Conflicting** — abstains and cites both sides, not just the top match.
- A retrieved-but-irrelevant lower-scoring section doesn't change the
  verdict (guards against the "one shared word pulls in a conflict" false
  positive).
- The legacy build measurably has exactly 1 critical error; the current
  build has 0, 100% accuracy, and perfect citation precision/recall.
- The committed `eval/results/v1.1.0.json` matches a fresh run on every
  deterministic field (latency is excluded from that check since wall-clock
  timing legitimately varies run to run).

## Evaluation output for Project 24

`eval/results/v1.0.0.json` and `v1.1.0.json` are real output of
`eval/run-eval.mjs` (not hand-typed), each with a `schemaVersion`,
`buildVersion`, per-question `cases[]` (expected vs. actual verdict and
citations, `correct`, `criticalError`, `latencyMs`), and a `summary` with
accuracy, abstention accuracy, citation precision/recall, critical-error
count and rate, p50/p95/mean latency, and `costUsdPer100Requests: 0` (offline
mode makes no model call, so that number is measured, not assumed). Project
24 reads both files directly.

## Scope and limits

Three fictional policies, English only, lexical keyword retrieval (not
semantic search — a well-paraphrased question may not retrieve the right
section even when a human would recognize it). Conflict detection depends on
curated `conflictsWith` cross-references, not contradiction reasoning over
the text. Live model mode is optional, uncovered by the automated test suite
(it would require a paid API key to test automatically), and not wired into
the evaluation harness — the harness is offline-only by design, so it stays
free and reproducible. A human still owns every abstained question.

## Project structure

```
index.html, app.js          UI: ask a question, offline/live toggle, in-browser evaluation
lib/retrieve.js               tokenizer + keyword-overlap scoring
lib/assistant.js               supersession resolution, conflict check, verdict
eval/labelled_questions.json   the 8-question labelled set
eval/evaluate.js               scoring harness (accuracy, critical errors, latency, cost)
eval/run-eval.mjs              CLI: runs both builds, writes eval/results/*.json
eval/fixtures/legacy-build.js  the earlier, buggy build - fixture only, not shipped
eval/results/*.json            committed, versioned evaluation output
policies/*.json                the three fictional policies
server.js                      static file server + optional live-model endpoint
test/assistant.test.js         node:test suite
```

## 60-second interview walkthrough

1. **One grounded answer** — ask "How much is the home office equipment
   stipend?" → cites RWP-2, quotes the $500 figure directly from the policy
   text.
2. **One justified abstention** — ask the flight-class question. Two
   sections (RWP-4, TEP-5) genuinely disagree and neither supersedes the
   other; the app cites both and says this needs a human decision instead of
   picking one.
3. **Evidence for trusting either** — click Run Evaluation. An earlier build
   of this same logic scored 87.5% accuracy but had exactly one critical
   error: it answered that same flight-class question confidently, picking a
   side. The current build scores 100% with zero critical errors on the same
   8 questions. That comparison is real output of two actual code paths, not
   a story I'm telling about numbers I made up.

The pitch: an aggregate accuracy score can hide the one failure mode that
matters most — confidently answering when the system should have said "I
can't tell you that safely." A release decision needs both numbers, which is
exactly what Project 24 is for.
