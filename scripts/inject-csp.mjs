#!/usr/bin/env node
// Regenerates the Content-Security-Policy <meta> tag in site/index.html and site/404.html.
// GitHub Pages cannot send custom HTTP headers, so the CSP is delivered via <meta>.
// Hashes are computed on LF-normalized text because browsers normalize CRLF to LF
// before hashing inline <script>/<style> contents. External same-origin scripts and
// stylesheets are allowed through 'self'.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const scriptPath = fileURLToPath(import.meta.url);
const siteDir = path.resolve(path.dirname(scriptPath), '..', 'site');
const targetFiles = ['index.html', '404.html'].map((name) => path.join(siteDir, name));
const CSP_META_RE = /<meta http-equiv="Content-Security-Policy" content="[^"]*">\n?/;
const NON_EXECUTABLE_TYPE_RE = /\btype\s*=\s*["']application\/(?:ld\+)?json["']/i;

export function sha256(text) {
  return `'sha256-${crypto.createHash('sha256').update(text, 'utf8').digest('base64')}'`;
}

export function computeCsp(html) {
  const scriptSrc = [];
  if (/<script\b[^>]*\bsrc\s*=/i.test(html)) scriptSrc.push("'self'");
  for (const m of html.matchAll(/<script([^>]*)>([\s\S]*?)<\/script>/g)) {
    // External scripts are covered by 'self'; JSON data blocks are not executable.
    if (/\bsrc\s*=/i.test(m[1])) continue;
    if (NON_EXECUTABLE_TYPE_RE.test(m[1])) continue;
    scriptSrc.push(sha256(m[2]));
  }
  const styleSrc = [];
  if (/<link\b[^>]*\brel\s*=\s*["']stylesheet["']/i.test(html)) styleSrc.push("'self'");
  for (const m of html.matchAll(/<style([^>]*)>([\s\S]*?)<\/style>/g)) styleSrc.push(sha256(m[2]));
  const directives = ["default-src 'none'"];
  if (scriptSrc.length) directives.push(`script-src ${scriptSrc.join(' ')}`);
  if (styleSrc.length) directives.push(`style-src ${styleSrc.join(' ')}`);
  directives.push(
    "img-src 'self' data:",
    "object-src 'none'",
    "base-uri 'none'",
    "form-action 'none'",
  );
  return directives.join('; ');
}

function processFile(file) {
  const name = path.relative(siteDir, file);
  const raw = fs.readFileSync(file, 'utf8');
  const lf = raw.replace(/\r\n/g, '\n');
  const withoutOld = lf.replace(CSP_META_RE, '');
  const anchor = '<meta charset="utf-8">\n';
  if (withoutOld.split(anchor).length !== 2) {
    console.error(`inject-csp: could not find <meta charset="utf-8"> line in site/${name}`);
    process.exit(1);
  }
  const csp = computeCsp(withoutOld);
  const meta = `<meta http-equiv="Content-Security-Policy" content="${csp}">\n`;
  const out = withoutOld.replace(anchor, anchor + meta);
  fs.writeFileSync(file, out, 'utf8');
  const externalScripts = (out.match(/<script\b[^>]*\bsrc\s*=[^>]*>/gi) || []).length;
  const inlineScripts = (out.match(/<script\b(?![^>]*\bsrc\s*=)[^>]*>/gi) || []).length
    - (out.match(/<script\b[^>]*type\s*=\s*["']application\/(?:ld\+)?json["'][^>]*>/gi) || []).length;
  const externalStyles = (out.match(/<link\b[^>]*rel\s*=\s*["']stylesheet["'][^>]*>/gi) || []).length;
  const styles = (out.match(/<style[^>]*>/gi) || []).length;
  console.log(`inject-csp: updated site/${name} (${externalScripts} external script, ${inlineScripts} inline scripts hashed, ${externalStyles} stylesheet, ${styles} style blocks hashed; LF line endings)`);
}

function main() {
  for (const file of targetFiles) {
    if (fs.existsSync(file)) processFile(file);
  }
}

if (path.resolve(process.argv[1] || '') === path.resolve(scriptPath)) main();
