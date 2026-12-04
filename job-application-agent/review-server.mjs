import { londonLocation } from './operations.mjs';
import { greenhousePosting } from './apply.mjs';
import { assess } from './jobs.mjs';
import { hasCurrentRoleAlignment } from './cv-analysis.mjs';
import { createServer } from 'node:http';
import { randomBytes, createHash } from 'node:crypto';
import { readFile, readdir } from 'node:fs/promises';
import { spawn } from 'node:child_process';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('.', import.meta.url));
const store = resolve(process.env.JOB_AGENT_DIR || join(root, '.applications'));

async function optional(path) {
  try { return JSON.parse(await readFile(path, 'utf8')); }
  catch (error) { if (error.code === 'ENOENT') return null; throw error; }
}

function command(args, onOutput) {
  return new Promise(resolve => {
    const proc = spawn(process.execPath, [join(root, 'agent.mjs'), ...args], {
      cwd: root, env: { ...process.env, JOB_AGENT_DIR: store },
    });
    let output = '';
    const receive = chunk => {
      output = (output + chunk).slice(-30000);
      onOutput?.(output);
    };
    proc.stdout.on('data', receive);
    proc.stderr.on('data', receive);
    proc.on('close', code => resolve({ code, output }));
    proc.on('error', () => resolve({ code: 1, output: 'Could not start the agent.' }));
  });
}

export async function applicationRecords() {
  const profile = await optional(join(root, 'profile.local.json')) ?? await optional(join(root, 'profile.json'));
  const rows = [];
  const entries = await readdir(store).catch(error => {
    if (error.code === 'ENOENT') return [];
    throw error;
  });
  for (const id of entries) {
    if (!/^[\w-]+$/.test(id)) continue;
    const job = await optional(join(store, id, 'job.json'));
    if (!job || !londonLocation(job)) continue;
    const canonical = greenhousePosting(job.applyUrl ?? job.url)?.id ?? id;
    const [cv, packet, ownStatus, status, approval, input, attempt, confirmation] = await Promise.all([
      optional(join(store, id, 'cv.json')), optional(join(store, id, 'review.json')),
      optional(join(store, id, 'status.json')), optional(join(store, canonical, 'status.json')),
      optional(join(store, id, 'approval.json')), optional(join(store, id, 'input.json')),
      optional(join(store, canonical, 'submission-attempt.json')), optional(join(store, canonical, 'confirmation.json')),
    ]);
    const review = cv?.review ? await optional(cv.review) : null;
    const currentStatus = status ?? ownStatus;
    let currentFiles = false;
    if (cv?.pdfHash && packet?.pdfHash === cv.pdfHash && hasCurrentRoleAlignment(job, review)) {
      const bytes = await readFile(cv.pdf).catch(() => null);
      currentFiles = Boolean(bytes && createHash('sha256').update(bytes).digest('hex') === cv.pdfHash);
    }
    const approved = Boolean(approval && packet && currentFiles && approval.fingerprint === packet.fingerprint);
    const questions = input?.reasons ?? packet?.reasons ?? [];
    const supported = Boolean(packet?.supported && !greenhousePosting(job.applyUrl ?? job.url)?.provider);
    rows.push({ job, cv, packet, status: currentStatus?.status ?? 'discovered', approved, input: questions, review,
      confirmation, attempted: Boolean(attempt), currentFiles, supported,
      canSubmit: supported && approved && !confirmation && !attempt && !currentStatus?.dateApplied &&
        (!currentStatus || currentStatus.status === 'shortlisted') && questions.length === 0,
      assessment: assess(job, profile.search) });
  }
  return rows;
}

export function createReviewServer({ commandRunner = command } = {}) {
  const token = randomBytes(32).toString('hex');
  const operations = new Map();
  let activeOperation;
  const server = createServer(async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Content-Security-Policy', "default-src 'self'; frame-src 'self'; style-src 'self'; script-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'");
    const json = (value, status = 200) => {
      res.statusCode = status;
      res.setHeader('Content-Type', 'application/json');
      res.end(JSON.stringify(value));
    };
    try {
      const origin = `http://127.0.0.1:${server.address().port}`;
      if (req.headers.host !== new URL(origin).host) throw new Error('Invalid host');
      const url = new URL(req.url, origin);
      if (req.method === 'GET' && url.pathname === '/api/jobs') {
        json({ token, rows: await applicationRecords(), batch: await optional(join(store, 'live-batch.json')) ?? [], operations: [...operations.values()] });
        return;
      }
      if (req.method === 'GET' && url.pathname === '/file') {
        const id = url.searchParams.get('id');
        if (!/^[\w-]+$/.test(id ?? '')) throw new Error('Invalid job');
        const cv = await optional(join(store, id, 'cv.json'));
        if (url.searchParams.get('kind') === 'draft') {
          if (!cv?.claimDraft) throw new Error('Review draft missing');
          res.setHeader('Content-Type', 'text/markdown; charset=utf-8');
          res.setHeader('Content-Disposition', 'attachment; filename="cv-review-draft.md"');
          res.end(await readFile(cv.claimDraft));
          return;
        }
        const word = url.searchParams.get('kind') === 'word';
        const path = word ? cv?.docx : cv?.pdf;
        if (!path) throw new Error('CV missing');
        res.setHeader('Content-Type', word ? 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' : 'application/pdf');
        if (word) res.setHeader('Content-Disposition', 'attachment');
        res.end(await readFile(path));
        return;
      }
      if (req.method === 'POST' && url.pathname === '/api/action') {
        if (req.headers['x-review-token'] !== token || req.headers.origin !== origin) throw new Error('Invalid review session');
        let body = '';
        for await (const chunk of req) {
          body += chunk;
          if (body.length > 100000) throw new Error('Request too large');
        }
        const data = JSON.parse(body);
        if (activeOperation) { json({ error: 'An operation is running. Follow its progress below.' }, 409); return; }
        const discovery = data.action === 'prepare';
        if (!discovery && (!Array.isArray(data.ids) || !data.ids.length || data.ids.length > 30 || data.ids.some(id => !/^[\w-]+$/.test(id)))) throw new Error('Select valid applications');
        const ids = [...new Set(data.ids ?? [])];
        const current = await applicationRecords();
        const selected = ids.map(id => current.find(row => row.job.id === id));
        if (!discovery && selected.some(row => !row)) throw new Error('An application is unavailable');
        let commands;
        switch (data.action) {
          case 'submit':
            if (selected.some(row => !row.canSubmit)) throw new Error('Every selected application needs current recipient approval, complete answers and a supported form.');
            commands = [['apply', ...ids, '--auto']];
            break;
          case 'approve': commands = [['approve', ...ids]]; break;
          case 'refresh': commands = [['review', ...ids]]; break;
          case 'prepare': commands = [['daily', '--limit', '15', '--ai-cv']]; break;
          case 'prepare-cv':
            if (ids.length !== 1) throw new Error('Select one job to prepare its CV');
            commands = [['cv', ids[0], '--ai']];
            break;
          case 'reject': commands = ids.map(id => ['status', id, 'skipped']); break;
          case 'answer': {
            if (ids.length !== 1 || typeof data.question !== 'string' || typeof data.value !== 'string') throw new Error('Provide an answer for one application');
            commands = [['answer-question', selected[0].job.company, data.question, data.value], ['review', ...ids]];
            break;
          }
          default: throw new Error('Unsupported action');
        }
        const id = randomBytes(12).toString('hex');
        const operation = { id, action: data.action, ids, status: 'running', output: '', startedAt: new Date().toISOString() };
        operations.set(id, operation);
        activeOperation = id;
        json({ operation }, 202);
        void (async () => {
          try {
            for (const args of commands) {
              const result = await commandRunner(args, output => { operation.output = output; });
              operation.output = result.output;
              if (result.code !== 0) throw new Error(result.output || 'The agent operation failed');
            }
            operation.status = 'finished';
          } catch (error) {
            operation.status = 'failed';
            operation.output = error.message;
          } finally {
            operation.finishedAt = new Date().toISOString();
            activeOperation = undefined;
          }
        })();
        return;
      }
      const files = { '/': 'index.html', '/app.js': 'app.js', '/style.css': 'style.css' };
      if (req.method !== 'GET' || !files[url.pathname]) { res.statusCode = 404; res.end(); return; }
      res.setHeader('Content-Type', url.pathname.endsWith('.js') ? 'text/javascript' : url.pathname.endsWith('.css') ? 'text/css' : 'text/html');
      res.end(await readFile(join(root, 'review-ui', 'dist', files[url.pathname])));
    } catch (error) { json({ error: error.message }, 400); }
  });
  return server;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  createReviewServer().listen(4317, '127.0.0.1', () => console.log('Review and submit applications at http://127.0.0.1:4317'));
}
