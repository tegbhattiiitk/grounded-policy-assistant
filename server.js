// Zero-dependency static file server, plus one optional JSON endpoint for
// live model mode. Static serving needs no API key; live mode is a clearly
// separate, optional path that only runs if ANTHROPIC_API_KEY is set.
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, join, normalize } from 'node:path';
import { exec } from 'node:child_process';

const ROOT = process.cwd();
const PORT = process.env.PORT ? Number(process.env.PORT) : 5052;
const MODEL = 'claude-haiku-4-5-20251001';

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
};

async function readBody(req) {
  const chunks = [];
  for await (const chunk of req) chunks.push(chunk);
  return Buffer.concat(chunks).toString('utf8');
}

async function handleAskLive(req, res) {
  const apiKey = process.env.ANTHROPIC_API_KEY;
  if (!apiKey) {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({
      ok: false,
      message: 'Live model mode is off: no ANTHROPIC_API_KEY is set on the server. Showing the offline retrieval result instead.',
    }));
    return;
  }

  const body = JSON.parse(await readBody(req));
  const passages = body.passages
    .map((p) => `[${p.id}] (${p.policyName}, effective ${p.effectiveDate}): ${p.text}`)
    .join('\n');

  const system = [
    'You answer questions about company policy using ONLY the numbered passages given to you.',
    'Cite every fact with its bracketed section ID, e.g. [TEP-2].',
    'If the passages do not cover the question, say you cannot answer from the provided policies.',
    'If two passages genuinely disagree and neither says it supersedes the other, say so explicitly and name both IDs instead of picking one.',
    'Never invent a section ID or a fact not present in the passages.',
  ].join(' ');

  try {
    const apiRes = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-api-key': apiKey,
        'anthropic-version': '2023-06-01',
      },
      body: JSON.stringify({
        model: MODEL,
        max_tokens: 300,
        system,
        messages: [{ role: 'user', content: `Passages:\n${passages}\n\nQuestion: ${body.question}` }],
      }),
    });
    const data = await apiRes.json();
    if (!apiRes.ok) {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: false, message: `Live model call failed: ${data?.error?.message || apiRes.statusText}` }));
      return;
    }
    const text = data.content?.map((b) => b.text).join('') || '';
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ ok: true, text, model: MODEL }));
  } catch (err) {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ ok: false, message: `Live model call failed: ${err.message}` }));
  }
}

const server = createServer(async (req, res) => {
  if (req.method === 'POST' && req.url === '/api/ask-live') {
    await handleAskLive(req, res);
    return;
  }

  const urlPath = decodeURIComponent(req.url.split('?')[0]);
  const safePath = normalize(urlPath === '/' ? '/index.html' : urlPath).replace(/^(\.\.[/\\])+/, '');
  const filePath = join(ROOT, safePath);

  if (!filePath.startsWith(ROOT)) {
    res.writeHead(403).end('Forbidden');
    return;
  }

  try {
    const data = await readFile(filePath);
    const type = MIME[extname(filePath)] || 'application/octet-stream';
    res.writeHead(200, { 'Content-Type': type });
    res.end(data);
  } catch {
    res.writeHead(404, { 'Content-Type': 'text/plain' }).end('Not found: ' + safePath);
  }
});

server.listen(PORT, () => {
  const url = `http://localhost:${PORT}`;
  console.log(`Grounded Policy Assistant running at ${url}`);
  console.log(process.env.ANTHROPIC_API_KEY ? 'Live model mode: ON (ANTHROPIC_API_KEY set)' : 'Live model mode: OFF (no ANTHROPIC_API_KEY) - offline retrieval only');
  if (process.platform === 'darwin') {
    exec(`open ${url}`, () => {});
  }
});
