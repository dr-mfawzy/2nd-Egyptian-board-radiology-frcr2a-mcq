#!/usr/bin/env node
// Regenerates the Content-Security-Policy <meta> tag in site/index.html.
// GitHub Pages cannot send custom HTTP headers, so the CSP is delivered via <meta>.
// Hashes are computed on LF-normalized text because browsers normalize CRLF to LF
// before hashing inline <script>/<style> contents.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const scriptPath = fileURLToPath(import.meta.url);
const siteFile = path.resolve(path.dirname(scriptPath), '..', 'site', 'index.html');
const CSP_META_RE = /<meta http-equiv="Content-Security-Policy" content="[^"]*">\n?/;

export function sha256(text) {
  return `'sha256-${crypto.createHash('sha256').update(text, 'utf8').digest('base64')}'`;
}

export function computeCsp(html) {
  const scriptSrc = [];
  for (const m of html.matchAll(/<script([^>]*)>([\s\S]*?)<\/script>/g)) {
    // The embedded JSON data block is not executable, so it needs no hash.
    if (/\btype\s*=\s*["']application\/json["']/i.test(m[1])) continue;
    scriptSrc.push(sha256(m[2]));
  }
  const styleSrc = [];
  for (const m of html.matchAll(/<style([^>]*)>([\s\S]*?)<\/style>/g)) styleSrc.push(sha256(m[2]));
  return [
    "default-src 'none'",
    `script-src ${scriptSrc.join(' ')}`,
    `style-src ${styleSrc.join(' ')}`,
    "img-src 'self' data:",
    "object-src 'none'",
    "base-uri 'none'",
    "form-action 'none'",
  ].join('; ');
}

function main() {
  const raw = fs.readFileSync(siteFile, 'utf8');
  const lf = raw.replace(/\r\n/g, '\n');
  const withoutOld = lf.replace(CSP_META_RE, '');
  const anchor = '<meta charset="utf-8">\n';
  if (withoutOld.split(anchor).length !== 2) {
    console.error('inject-csp: could not find <meta charset="utf-8"> line in site/index.html');
    process.exit(1);
  }
  const csp = computeCsp(withoutOld);
  const meta = `<meta http-equiv="Content-Security-Policy" content="${csp}">\n`;
  const out = withoutOld.replace(anchor, anchor + meta);
  fs.writeFileSync(siteFile, out, 'utf8');
  const scripts = (withoutOld.match(/<script(?![^>]*application\/json)[^>]*>/g) || []).length;
  const styles = (withoutOld.match(/<style[^>]*>/g) || []).length;
  console.log(`inject-csp: updated site/index.html (${scripts} inline scripts, ${styles} style blocks hashed; LF line endings)`);
}

if (path.resolve(process.argv[1] || '') === path.resolve(scriptPath)) main();
