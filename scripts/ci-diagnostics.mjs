#!/usr/bin/env node
// Turns `cargo build --message-format=json` output into GitHub Actions
// workflow commands, so compiler errors and warnings show up as check-run
// annotations (visible in the PR UI and through the REST API).
//
//   cargo build --message-format=json > build.jsonl || true
//   node scripts/ci-diagnostics.mjs build.jsonl

import fs from 'node:fs';

const file = process.argv[2] || 'build.jsonl';
const lines = fs.existsSync(file) ? fs.readFileSync(file, 'utf8').split('\n') : [];

const esc = (s) => String(s).replace(/%/g, '%25').replace(/\r/g, '%0D').replace(/\n/g, '%0A');
const prop = (s) => String(s).replace(/%/g, '%25').replace(/\r/g, '%0D').replace(/\n/g, '%0A').replace(/:/g, '%3A').replace(/,/g, '%2C');

let errors = 0;
let warnings = 0;
for (const line of lines) {
  if (!line.trim().startsWith('{')) continue;
  let msg;
  try { msg = JSON.parse(line); } catch { continue; }
  if (msg.reason !== 'compiler-message' || !msg.message) continue;
  const m = msg.message;
  if (m.level !== 'error' && m.level !== 'warning') continue;
  const span = (m.spans || []).find((s) => s.is_primary) || (m.spans || [])[0];
  const rendered = (m.rendered || m.message || '').slice(0, 5000);
  const props = [];
  if (span) {
    props.push(`file=${prop(span.file_name)}`);
    props.push(`line=${span.line_start}`);
    props.push(`col=${span.column_start}`);
    props.push(`endLine=${span.line_end}`);
    props.push(`endColumn=${span.column_end}`);
  }
  props.push(`title=${prop(m.code ? m.code.code : m.level)}`);
  const cmd = m.level === 'error' ? 'error' : 'warning';
  console.log(`::${cmd} ${props.join(',')}::${esc(rendered)}`);
  if (m.level === 'error') errors++; else warnings++;
}
console.log(`[diagnostics] ${errors} error(s), ${warnings} warning(s)`);
