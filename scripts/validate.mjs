#!/usr/bin/env node
// Validates site/index.html before deployment:
//  - CSP meta tag exists and its hashes match the inline scripts/styles
//  - embedded question data is well-formed (answers exist in options, etc.)
//  - every PDF listed in the page exists in site/files/
//  - catalog indices and table-of-contents titles are valid
// Hard errors exit with code 1 (blocks deployment). Warnings are informational.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { computeCsp } from './inject-csp.mjs';

const siteDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'site');
const siteFile = path.join(siteDir, 'index.html');
const html = fs.readFileSync(siteFile, 'utf8').replace(/\r\n/g, '\n');
const errors = [];
const warnings = [];
const err = (m) => errors.push(m);
const warn = (m) => warnings.push(m);

// ---------- Content-Security-Policy ----------
const CSP_META_RE = /<meta http-equiv="Content-Security-Policy" content="[^"]*">/;
const metaMatch = html.match(CSP_META_RE);
if (!metaMatch) {
  err('CSP meta tag is missing. Run: node scripts/inject-csp.mjs');
} else {
  const expected = computeCsp(html.replace(CSP_META_RE, ''));
  if (metaMatch[0] !== `<meta http-equiv="Content-Security-Policy" content="${expected}">`) {
    err('CSP hashes are out of date. Run: node scripts/inject-csp.mjs');
  }
}

// ---------- Embedded data ----------
const dm = html.match(/<script id="data" type="application\/json">([\s\S]*?)<\/script>/);
if (!dm) {
  console.error('FATAL: embedded data block not found in site/index.html');
  process.exit(1);
}
let data;
try {
  data = JSON.parse(dm[1]);
} catch (e) {
  console.error(`FATAL: embedded data JSON does not parse: ${e.message}`);
  process.exit(1);
}

const Q = Array.isArray(data.questions) ? data.questions : [];
const books = Array.isArray(data.books) ? data.books : [];
const catalog = Array.isArray(data.catalog) ? data.catalog : [];

// meta counters
const answers = Q.filter((q) => q && q.answer != null).length;
const meta = data.meta || {};
const expectMeta = { questionCount: Q.length, answerCount: answers, booksCount: books.length, pdfCount: books.length, bookCount: catalog.length };
for (const [k, v] of Object.entries(expectMeta)) {
  if (meta[k] !== v) err(`data.meta.${k} is ${meta[k]} but expected ${v}`);
}

// questions
const seenPrompts = new Map();
Q.forEach((q, i) => {
  const tag = `Q#${i} (${q.group || '?'} / ${q.label || '?'})`;
  if (!String(q.prompt || q.label || '').trim()) err(`${tag}: empty prompt`);
  if (!Array.isArray(q.options) || q.options.length < 2) {
    err(`${tag}: needs at least 2 options`);
    return;
  }
  const letters = q.options.map((o) => o.letter);
  if (new Set(letters).size !== letters.length) err(`${tag}: duplicate option letters`);
  for (const o of q.options) if (!String(o.text || '').trim()) err(`${tag}: empty text for option ${o.letter}`);
  if (!['single', 'multiple', 'truefalse', 'none'].includes(q.mode)) err(`${tag}: unknown mode "${q.mode}"`);
  if (q.mode === 'single' && !letters.includes(q.answer)) {
    err(`${tag}: answer "${q.answer}" is not among options ${letters.join(', ')}`);
  }
  if (q.mode === 'multiple') {
    if (!Array.isArray(q.answer) || !q.answer.length) err(`${tag}: multiple-choice answer is empty`);
    else for (const a of q.answer) if (!letters.includes(a)) err(`${tag}: answer "${a}" is not among options ${letters.join(', ')}`);
  }
  if (q.mode === 'truefalse') {
    for (const o of q.options) if (!q.answer || typeof q.answer[o.letter] !== 'boolean') err(`${tag}: missing true/false key for option ${o.letter}`);
  }
  const texts = q.options.map((o) => String(o.text).trim().toLowerCase());
  if (new Set(texts).size !== texts.length) warn(`${tag}: duplicate option text`);
  if (q.mode !== 'none' && !String(q.explanation || '').trim()) warn(`${tag}: missing explanation`);
  const key = String(q.prompt || '').replace(/\s+/g, ' ').trim().toLowerCase();
  if (key.length > 40) {
    if (!seenPrompts.has(key)) seenPrompts.set(key, []);
    seenPrompts.get(key).push(i);
  }
});
for (const ids of seenPrompts.values()) {
  if (ids.length > 1) warn(`duplicate prompt in questions ${ids.join(', ')}`);
}

// PDFs
const bookNames = new Set();
for (const b of books) {
  if (bookNames.has(b.name)) err(`duplicate PDF entry in data.books: ${b.name}`);
  bookNames.add(b.name);
  const rel = decodeURIComponent(b.url || '');
  if (!rel.startsWith('files/') || rel.includes('..') || rel.includes('\\')) {
    err(`PDF entry has an unsafe or unexpected url: ${b.url}`);
  } else if (!fs.existsSync(path.join(siteDir, rel))) {
    err(`PDF listed in data.books but missing on disk: ${rel}`);
  }
}
const filesDir = path.join(siteDir, 'files');
if (fs.existsSync(filesDir)) {
  for (const f of fs.readdirSync(filesDir)) {
    if (!f.toLowerCase().endsWith('.pdf')) continue;
    if (!books.some((b) => decodeURIComponent(b.url || '') === `files/${f}`)) warn(`PDF on disk is not linked in data.books: ${f}`);
  }
}

// catalog
for (const b of catalog) {
  for (const field of ['questionIndices', 'directQuestionIndices', 'removedQuestionIndices']) {
    const arr = b[field] || [];
    const bad = arr.filter((i) => !Number.isInteger(i) || i < 0 || i >= Q.length);
    if (bad.length) err(`catalog "${b.title}" ${field}: ${bad.length} invalid question index(es)`);
    if (new Set(arr).size !== arr.length) warn(`catalog "${b.title}" ${field}: contains duplicate indices`);
  }
  for (const p of b.pdfs || []) {
    const nm = typeof p === 'string' ? p : p && p.name;
    if (nm && !bookNames.has(nm)) err(`catalog "${b.title}" references a PDF not in data.books: ${nm}`);
  }
  const walk = (nodes) => {
    for (const node of nodes || []) {
      const t = String(node.title || '');
      if (!t.replace(/[\u200b-\u200f\ufeff]/g, '').trim()) err(`catalog "${b.title}" has a blank TOC title`);
      walk(node.children);
    }
  };
  walk(b.toc);
  if (b.expected != null && b.available > b.expected) err(`catalog "${b.title}": available (${b.available}) exceeds expected (${b.expected})`);
}

// ---------- Report ----------
console.log(`Validated: ${Q.length} questions, ${catalog.length} books, ${books.length} PDF links, CSP ${errors.some((e) => e.startsWith('CSP')) ? 'FAILED' : 'OK'}`);
if (warnings.length) {
  console.log(`\n${warnings.length} warning(s) (not blocking):`);
  for (const w of warnings) console.log(`  ! ${w}`);
}
if (errors.length) {
  console.error(`\n${errors.length} error(s):`);
  for (const e of errors) console.error(`  x ${e}`);
  process.exit(1);
}
console.log('\nNo blocking errors.');
