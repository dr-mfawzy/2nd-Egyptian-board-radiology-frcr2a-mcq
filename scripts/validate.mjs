#!/usr/bin/env node
// Validates the site before deployment:
//  - CSP meta tags exist in index.html and 404.html and their hashes match the inline scripts/styles
//  - required static assets exist and local references resolve
//  - no private contact references (Telegram) appear in published site files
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
const notFoundFile = path.join(siteDir, '404.html');
if (!fs.existsSync(notFoundFile)) {
  err('site/404.html is missing');
} else {
  const html404 = fs.readFileSync(notFoundFile, 'utf8').replace(/\r\n/g, '\n');
  const meta404 = html404.match(CSP_META_RE);
  if (!meta404) {
    err('404.html CSP meta tag is missing. Run: node scripts/inject-csp.mjs');
  } else {
    const expected404 = computeCsp(html404.replace(CSP_META_RE, ''));
    if (meta404[0] !== `<meta http-equiv="Content-Security-Policy" content="${expected404}">`) {
      err('404.html CSP hashes are out of date. Run: node scripts/inject-csp.mjs');
    }
  }
}

// ---------- Static assets & local references ----------
for (const rel of ['style.css', 'theme.js', 'favicon.svg', 'apple-touch-icon.png', 'og-image.jpg', '404.html', 'robots.txt', 'sitemap.xml']) {
  const f = path.join(siteDir, rel);
  if (!fs.existsSync(f) || fs.statSync(f).size === 0) err(`required site asset missing or empty: site/${rel}`);
}
for (const m of html.matchAll(/<(?:script|link)\b[^>]*\b(?:src|href)\s*=\s*["']([^"']+)["'][^>]*>/gi)) {
  const ref = m[1].split('#')[0].split('?')[0];
  if (!ref || /^(?:https?:|data:|mailto:|tel:)/i.test(ref) || ref.startsWith('//')) continue;
  if (!fs.existsSync(path.join(siteDir, decodeURIComponent(ref)))) err(`index.html references a missing local file: ${ref}`);
}

// ---------- Private contact leak guard ----------
const TEXT_EXT = new Set(['.html', '.css', '.js', '.mjs', '.svg', '.txt', '.xml', '.md', '.json']);
const scanDir = (dir) => {
  for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, ent.name);
    if (ent.isDirectory()) {
      if (ent.name.toLowerCase() !== 'files') scanDir(full);
      continue;
    }
    if (!TEXT_EXT.has(path.extname(ent.name).toLowerCase())) continue;
    const text = fs.readFileSync(full, 'utf8');
    if (/telegram|t\.me\//i.test(text)) {
      err(`private contact reference (Telegram) found in site/${path.relative(siteDir, full).replace(/\\/g, '/')}`);
    }
  }
};
scanDir(siteDir);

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
const notesPageRe = /^notes\/[A-Za-z0-9][A-Za-z0-9._-]*\.html$/;
for (const b of catalog) {
  for (const field of ['questionIndices', 'directQuestionIndices', 'removedQuestionIndices']) {
    const arr = b[field] || [];
    const bad = arr.filter((i) => !Number.isInteger(i) || i < 0 || i >= Q.length);
    if (bad.length) err(`catalog "${b.title}" ${field}: ${bad.length} invalid question index(es)`);
    if (new Set(arr).size !== arr.length) warn(`catalog "${b.title}" ${field}: contains duplicate indices`);
  }
  for (const p of b.pdfs || []) {
    if (p && typeof p === 'object' && typeof p.url === 'string' && p.url.startsWith('notes/')) {
      if (!notesPageRe.test(p.url) || p.url.includes('..') || p.url.includes('\\')) {
        err(`catalog "${b.title}" has an unsafe notes page url: ${p.url}`);
      } else {
        const notesFile = path.join(siteDir, p.url);
        if (!fs.existsSync(notesFile) || fs.statSync(notesFile).size === 0) {
          err(`catalog "${b.title}" references a missing or empty notes page: ${p.url}`);
        } else {
          const notesHtml = fs.readFileSync(notesFile, 'utf8');
          if (!/<meta http-equiv="Content-Security-Policy" content="[^"]+">/i.test(notesHtml)) {
            err(`notes page is missing a CSP meta tag: ${p.url}`);
          }
        }
      }
      continue;
    }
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
