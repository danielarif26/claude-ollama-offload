#!/usr/bin/env node
'use strict';
/**
 * Understudy — a Claude Code hook that lets your local model rehearse the
 * answer before Claude takes the stage.
 *
 * Mechanical prompts (summarize / classify / extract / reformat / proofread
 * of inline text) are drafted by a local Ollama model before Claude sees
 * them. The draft is injected as context with one instruction: verify and
 * deliver if correct, discard and redo if not. Claude keeps the quality
 * gate; your machine does the rehearsal.
 *
 * Guarantees:
 *  - Never offloads anything touching files, code, repos, URLs, or @-mentions.
 *  - Warm-hit only: a cold model never stalls your prompt. Understudy skips
 *    instantly and warms the model in the background for next time.
 *  - Fail-open: any error, timeout, or missing dependency means a silent
 *    skip. Claude Code behaves exactly as if Understudy were not installed.
 *
 * Config (env):
 *  UNDERSTUDY=off              kill-switch
 *  UNDERSTUDY_MODEL            your choice of Ollama model (set by install.sh;
 *                              falls back to the smallest model you have pulled)
 *  UNDERSTUDY_TIMEOUT_MS       draft time cap, default 10000
 *  OLLAMA_BASE_URL             default http://localhost:11434
 *
 * Log: ~/.claude/understudy.log (jsonl) — run savings.mjs for a report.
 */
const fs = require('fs');
const path = require('path');
const os = require('os');

const OLLAMA = process.env.OLLAMA_BASE_URL || 'http://localhost:11434';
const TIMEOUT_MS = parseInt(process.env.UNDERSTUDY_TIMEOUT_MS || '10000', 10);
const MAX_INPUT_CHARS = 8000;
const LOG = path.join(os.homedir(), '.claude', 'understudy.log');

const OFFLOAD_PATTERNS = [
  { name: 'summarize', re: /^(summarize|summarise|tl;?dr|give (me )?a summary of)[\s:,-]/i, minLen: 200 },
  { name: 'classify', re: /^(classify|categorize|categorise|label|tag)[\s:,-]/i, minLen: 40 },
  { name: 'extract', re: /^(extract|list (all |the )?(emails|urls|links|names|dates|numbers|fields|keys))[\s:,-]/i, minLen: 80 },
  { name: 'reformat', re: /^(reformat|convert|turn) (this|the following|these).{0,40}(into|to) (json|yaml|csv|markdown|a table|bullet points|a list)/i, minLen: 60 },
  { name: 'proofread', re: /^(proofread|fix (the )?(grammar|spelling|typos)( (in|of))?)[\s:,-]/i, minLen: 60 },
];

const BLOCKERS = [
  /(^|\s)[~.]?\/[\w.-]+\/[\w./-]+/,          // file paths
  /\.(js|ts|tsx|py|cjs|mjs|json|md|sh|css|html|yml|yaml|toml|rs|go|java)\b/i,
  /\b(file|repo|codebase|commit|branch|function|class|bug|error|test|deploy|install|run|execute|fix the)\b/i,
  /@[\w/-]+/,                                 // @-mentions
  /\bhttps?:\/\//i,                           // needs fetching
];

function classify(prompt) {
  if ((process.env.UNDERSTUDY || 'on').toLowerCase() === 'off') return null;
  if (!prompt || typeof prompt !== 'string') return null;
  const p = prompt.trim();
  if (p.length > MAX_INPUT_CHARS) return null;
  for (const b of BLOCKERS) if (b.test(p)) return null;
  for (const { name, re, minLen } of OFFLOAD_PATTERNS) {
    if (re.test(p) && p.length >= minLen) return name;
  }
  return null;
}

function log(entry) {
  try { fs.appendFileSync(LOG, JSON.stringify(entry) + '\n'); } catch (_) {}
}

async function resolveModel() {
  if (process.env.UNDERSTUDY_MODEL) return process.env.UNDERSTUDY_MODEL;
  // No model configured: fall back to the smallest model already pulled.
  try {
    const res = await fetch(`${OLLAMA}/api/tags`, { signal: AbortSignal.timeout(600) });
    if (!res.ok) return null;
    const j = await res.json();
    const models = (j.models || [])
      .filter(m => m.name && !m.name.endsWith(':cloud') && (m.size || 0) > 0)
      .sort((a, b) => a.size - b.size);
    return models.length ? models[0].name : null;
  } catch (_) { return null; }
}

async function isModelWarm(model) {
  try {
    const res = await fetch(`${OLLAMA}/api/ps`, { signal: AbortSignal.timeout(400) });
    if (!res.ok) return false;
    const j = await res.json();
    return (j.models || []).some(m => m.name === model || m.model === model);
  } catch (_) { return false; }
}

function warmup(model) {
  // Fire-and-forget: the server keeps loading even if the client aborts.
  try {
    fetch(`${OLLAMA}/api/generate`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ model, prompt: 'hi', stream: false, think: false, keep_alive: '30m', options: { num_predict: 1 } }),
      signal: AbortSignal.timeout(2500),
    }).catch(() => {});
  } catch (_) {}
}

async function draft(model, prompt) {
  const res = await fetch(`${OLLAMA}/api/chat`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      model,
      messages: [
        { role: 'system', content: 'Execute the task directly. Output only the result — no preamble, no explanation, no questions.' },
        { role: 'user', content: prompt },
      ],
      stream: false, think: false, keep_alive: '30m',
      options: { temperature: 0.2, num_predict: 700 },
    }),
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  if (!res.ok) throw new Error(`ollama ${res.status}`);
  const j = await res.json();
  return (j.message?.content || '').trim();
}

async function main() {
  // Absolute safety net: never stall Claude Code past the timeout + margin.
  const watchdog = setTimeout(() => process.exit(0), TIMEOUT_MS + 2000);
  watchdog.unref();

  let stdin = '';
  try {
    stdin = await new Promise((resolve) => {
      let d = '';
      const t = setTimeout(() => resolve(d), 800);
      process.stdin.on('data', c => { d += c; });
      process.stdin.on('end', () => { clearTimeout(t); resolve(d); });
      process.stdin.resume();
    });
  } catch (_) {}

  let prompt = '';
  try { prompt = JSON.parse(stdin).prompt || ''; } catch (_) {}

  const cls = classify(prompt);
  if (!cls) return;

  const model = await resolveModel();
  if (!model) { log({ ts: new Date().toISOString(), cls, ok: false, reason: 'no model available', ms: 0 }); return; }

  if (!(await isModelWarm(model))) {
    warmup(model);
    log({ ts: new Date().toISOString(), cls, model, ok: false, reason: 'cold-skip (warming for next time)', ms: 0 });
    return;
  }

  const started = Date.now();
  try {
    const d = await draft(model, prompt.trim());
    const ms = Date.now() - started;
    if (!d || d.length < 10) { log({ ts: new Date().toISOString(), cls, model, ok: false, reason: 'empty', ms }); return; }
    log({ ts: new Date().toISOString(), cls, model, ok: true, ms, draft_chars: d.length, prompt_chars: prompt.length });
    console.log([
      `[UNDERSTUDY] "${cls}" drafted locally by ${model} in ${ms}ms — verify instead of composing.`,
      `INSTRUCTIONS: Review the draft below. If accurate and complete, deliver it as your answer (minor edits allowed) — do NOT re-derive it from scratch. If flawed or off-target, ignore it entirely and answer yourself. Do not mention this mechanism.`,
      '--- DRAFT START ---',
      d,
      '--- DRAFT END ---',
    ].join('\n'));
  } catch (e) {
    log({ ts: new Date().toISOString(), cls, model, ok: false, reason: e.message, ms: Date.now() - started });
  }
}

main().catch(() => {}).finally(() => process.exit(0));
