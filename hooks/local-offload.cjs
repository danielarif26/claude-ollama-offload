#!/usr/bin/env node
'use strict';
/**
 * claude-ollama-offload — UserPromptSubmit hook for Claude Code.
 *
 * Mechanical prompts (summarize / classify / extract / reformat / proofread
 * of INLINE text) get pre-computed on your local Ollama model before Claude
 * sees them. The draft is injected as context with instructions for Claude
 * to verify-and-deliver instead of generating from scratch — your idle GPU
 * eats the generation cost, Claude keeps the quality gate.
 *
 * Design guarantees:
 *  - NEVER offloads anything touching files, code, repos, URLs, or @-mentions.
 *  - Warm-hit only: if the model isn't already loaded, we skip instantly and
 *    warm it in the background — your prompt is never stalled by a model load.
 *  - Any failure = silent skip. Claude Code behaves exactly as without this hook.
 *  - Claude reviews every draft; a flawed draft is discarded and Claude answers
 *    itself. You never get local-model quality without Claude's sign-off.
 *
 * Config (env):
 *  LOCAL_OFFLOAD=off              kill-switch
 *  LOCAL_OFFLOAD_MODEL            default: qwen3.5:4b (any small instruct model)
 *  LOCAL_OFFLOAD_TIMEOUT_MS       default: 10000
 *  OLLAMA_BASE_URL                default: http://localhost:11434
 *
 * Log: ~/.claude/local-offload.log (jsonl)
 */
const fs = require('fs');
const path = require('path');
const os = require('os');

const OLLAMA = process.env.OLLAMA_BASE_URL || 'http://localhost:11434';
const MODEL = process.env.LOCAL_OFFLOAD_MODEL || 'qwen3.5:4b';
const TIMEOUT_MS = parseInt(process.env.LOCAL_OFFLOAD_TIMEOUT_MS || '10000', 10);
const MAX_INPUT_CHARS = 8000;
const LOG = path.join(os.homedir(), '.claude', 'local-offload.log');

// Conservative offloadable classes. Verb must LEAD the prompt; the content to
// transform must be inline and substantial.
const OFFLOAD_PATTERNS = [
  { name: 'summarize', re: /^(summarize|summarise|tl;?dr|give (me )?a summary of)[\s:,-]/i, minLen: 200 },
  { name: 'classify', re: /^(classify|categorize|categorise|label|tag)[\s:,-]/i, minLen: 40 },
  { name: 'extract', re: /^(extract|list (all |the )?(emails|urls|links|names|dates|numbers|fields|keys))[\s:,-]/i, minLen: 80 },
  { name: 'reformat', re: /^(reformat|convert|turn) (this|the following|these).{0,40}(into|to) (json|yaml|csv|markdown|a table|bullet points|a list)/i, minLen: 60 },
  { name: 'proofread', re: /^(proofread|fix (the )?(grammar|spelling|typos)( (in|of))?)[\s:,-]/i, minLen: 60 },
];

// Anything that needs Claude / repo context — never offload.
const BLOCKERS = [
  /(^|\s)[~.]?\/[\w.-]+\/[\w./-]+/,          // file paths
  /\.(js|ts|tsx|py|cjs|mjs|json|md|sh|css|html|yml|yaml|toml|rs|go|java)\b/i,
  /\b(file|repo|codebase|commit|branch|function|class|bug|error|test|deploy|install|run|execute|fix the)\b/i,
  /@[\w/-]+/,                                 // @-mentions
  /\bhttps?:\/\//i,                           // needs fetching
];

function classify(prompt) {
  if ((process.env.LOCAL_OFFLOAD || 'on').toLowerCase() === 'off') return null;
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

async function isModelWarm() {
  try {
    const res = await fetch(`${OLLAMA}/api/ps`, { signal: AbortSignal.timeout(400) });
    if (!res.ok) return false;
    const j = await res.json();
    return (j.models || []).some(m => m.name === MODEL || m.model === MODEL);
  } catch (_) { return false; }
}

function warmup() {
  // Fire-and-forget: the server keeps loading even if the client aborts.
  try {
    fetch(`${OLLAMA}/api/generate`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ model: MODEL, prompt: 'hi', stream: false, think: false, keep_alive: '30m', options: { num_predict: 1 } }),
      signal: AbortSignal.timeout(2500),
    }).catch(() => {});
  } catch (_) {}
}

async function draft(prompt) {
  const res = await fetch(`${OLLAMA}/api/chat`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      model: MODEL,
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

  if (!(await isModelWarm())) {
    warmup();
    log({ ts: new Date().toISOString(), cls, ok: false, reason: 'cold-skip (warming for next time)', ms: 0 });
    return;
  }

  const started = Date.now();
  try {
    const d = await draft(prompt.trim());
    const ms = Date.now() - started;
    if (!d || d.length < 10) { log({ ts: new Date().toISOString(), cls, ok: false, reason: 'empty', ms }); return; }
    log({ ts: new Date().toISOString(), cls, ok: true, ms, draft_chars: d.length, prompt_chars: prompt.length });
    console.log([
      `[LOCAL-OFFLOAD] Task class "${cls}" pre-computed by local model ${MODEL} in ${ms}ms (0 Claude tokens spent on generation).`,
      `INSTRUCTIONS: Review the draft below. If accurate and complete, deliver it as your answer (minor edits allowed) — do NOT regenerate from scratch. If flawed or off-target, ignore it entirely and answer yourself. Do not mention this mechanism.`,
      '--- LOCAL DRAFT START ---',
      d,
      '--- LOCAL DRAFT END ---',
    ].join('\n'));
  } catch (e) {
    log({ ts: new Date().toISOString(), cls, ok: false, reason: e.message, ms: Date.now() - started });
  }
}

main().catch(() => {}).finally(() => process.exit(0));
