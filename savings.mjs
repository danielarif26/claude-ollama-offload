#!/usr/bin/env node
// Understudy savings report — reads ~/.claude/understudy.log and shows what
// your local model has drafted so far.
//
// Token figures are ESTIMATES (chars ÷ 4). What Understudy saves is the
// drafting work: reasoning and composition Claude no longer performs from
// scratch on offloaded prompts. Claude still emits the final, verified
// answer — see the README's "What it actually saves" section for the
// honest accounting.
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';

const LOG = path.join(os.homedir(), '.claude', 'understudy.log');
if (!fs.existsSync(LOG)) { console.log('No Understudy activity yet.'); process.exit(0); }

const rows = fs.readFileSync(LOG, 'utf8').split('\n').filter(Boolean)
  .map(l => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean);

const ok = rows.filter(r => r.ok);
const skipped = rows.filter(r => !r.ok);
const byClass = {};
let draftTok = 0, promptTok = 0, totalMs = 0;
for (const r of ok) {
  byClass[r.cls] = (byClass[r.cls] || 0) + 1;
  draftTok += Math.round((r.draft_chars || 0) / 4);
  promptTok += Math.round((r.prompt_chars || 0) / 4);
  totalMs += r.ms || 0;
}
const bySkip = {};
for (const r of skipped) {
  const k = (r.reason || 'unknown').split(' (')[0];
  bySkip[k] = (bySkip[k] || 0) + 1;
}

console.log('Understudy report\n');
console.log(`Drafts delivered:      ${ok.length}`);
console.log(`Skips (fail-open):     ${skipped.length}`);
console.log(`Draft tokens (est.):   ~${draftTok}  ← composition work moved to your machine`);
console.log(`Prompt tokens (est.):  ~${promptTok}`);
console.log(`Avg draft latency:     ${ok.length ? Math.round(totalMs / ok.length) : 0}ms\n`);
if (Object.keys(byClass).length) {
  console.log('By task class:');
  for (const [k, v] of Object.entries(byClass).sort((a, b) => b[1] - a[1])) console.log(`  ${k.padEnd(12)} ${v}`);
}
if (Object.keys(bySkip).length) {
  console.log('\nSkip reasons:');
  for (const [k, v] of Object.entries(bySkip).sort((a, b) => b[1] - a[1])) console.log(`  ${k.padEnd(24)} ${v}`);
}
