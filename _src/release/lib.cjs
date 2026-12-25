'use strict';

const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

const ROOT_FILES = Object.freeze(['favicon.ico', 'index.html', 'sitemap-universal-ai.xml', 'sitemap.txt', 'sitemap.xml', 'robots.txt', 'google5433a6695b6ff71e.html']);
const PUBLIC_DIRS = Object.freeze(['pt', 'en', 'assets']);
const HTML_DIRS = Object.freeze(['pt', 'en']);
const REQUIRED = Object.freeze([...ROOT_FILES, 'pt/index.html', 'en/index.html', 'assets/site.js']);
// Adding a new public asset requires an explicit review.
const ASSETS = new Set([
  'favicon.svg', 'signature.svg', 'site.js', 'social-en.png', 'social-pt.png', 'style.css', 'writing.css',
]);
const DENY_NAME = /(^|[-_.])(env|secrets?|credentials?|id_rsa|private[-_]?key)([-_.]|$)/i;
const LINK_ATTR = /\b(?:href|src)\s*=\s*(?:"([^"]*)"|'([^']*)')/gi;

class ReleaseError extends Error {
  constructor(problems) {
    super(`${problems.length} release problem(s):\n- ${problems.join('\n- ')}`);
    this.name = 'ReleaseError';
    this.problems = problems;
  }
}

function sha256Buffer(buffer) {
  return crypto.createHash('sha256').update(buffer).digest('hex');
}

function sha256File(file) {
  return sha256Buffer(fs.readFileSync(file));
}

function isInside(parent, child) {
  const rel = path.relative(parent, child);
  return rel === '' || (rel !== '..' && !rel.startsWith(`..${path.sep}`) && !path.isAbsolute(rel));
}

// realpath of the deepest existing ancestor + the not-yet-existing remainder.
function realish(target) {
  const rest = [];
  let current = path.resolve(target);
  while (!fs.existsSync(current)) {
    const parent = path.dirname(current);
    if (parent === current) break;
    rest.unshift(path.basename(current));
    current = parent;
  }
  return path.join(fs.realpathSync(current), ...rest);
}

function listTree(root, prefix = '') {
  const files = [];
  const problems = [];
  (function walk(abs, rel) {
    const entries = fs.readdirSync(abs, { withFileTypes: true })
      .sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
    for (const entry of entries) {
      const childRel = rel ? `${rel}/${entry.name}` : entry.name;
      const childAbs = path.join(abs, entry.name);
      if (entry.isSymbolicLink()) problems.push(`symbolic link not allowed: ${childRel}`);
      else if (entry.isDirectory()) walk(childAbs, childRel);
      else if (entry.isFile()) files.push(childRel);
      else problems.push(`special file not allowed: ${childRel}`);
    }
  })(root, prefix);
  return { files, problems };
}

// Returns null when the path is allowed, otherwise the reason.
function allowedPath(rel) {
  const parts = rel.split('/');
  const base = parts[parts.length - 1];
  if (parts.some((part) => part.startsWith('.'))) return 'hidden file or directory';
  if (DENY_NAME.test(base)) return 'sensitive file name';
  if (parts.length === 1) return ROOT_FILES.includes(rel) ? null : 'not in root allowlist';
  const ext = path.posix.extname(base).toLowerCase();
  if (HTML_DIRS.includes(parts[0])) return ext === '.html' ? null : 'only .html allowed under pt/ and en/';
  if (parts[0] === 'assets') return parts.length === 2 && ASSETS.has(base) ? null : 'not on public asset list (file or extension not allowed)';
  return 'directory not in allowlist';
}

function structureProblems(files) {
  const problems = [];
  const set = new Set(files);
  for (const file of files) {
    const why = allowedPath(file);
    if (why) problems.push(`unexpected file ${file}: ${why}`);
  }
  for (const file of REQUIRED) {
    if (!set.has(file)) problems.push(`missing required file: ${file}`);
  }
  const pt = new Set(files.filter((f) => f.startsWith('pt/') && f.endsWith('.html')).map((f) => f.slice(3)));
  const en = new Set(files.filter((f) => f.startsWith('en/') && f.endsWith('.html')).map((f) => f.slice(3)));
  for (const f of pt) if (!en.has(f)) problems.push(`translation missing: en/${f} (pt/${f} exists)`);
  for (const f of en) if (!pt.has(f)) problems.push(`translation missing: pt/${f} (en/${f} exists)`);
  return problems;
}

// Returns null (not an internal link), {error}, or {path} relative to the package root.
function resolveLink(value, fromRel) {
  const v = value.trim();
  if (v === '' || v.startsWith('#') || v.startsWith('//') || /^[a-z][a-z0-9+.-]*:/i.test(v)) return null;
  let p = v.replace(/[?#].*$/, '');
  if (p === '') return null;
  try {
    p = decodeURIComponent(p);
  } catch {
    return { error: 'invalid URL encoding' };
  }
  const joined = path.posix.normalize(
    p.startsWith('/') ? p.slice(1) || '.' : path.posix.join(path.posix.dirname(fromRel), p),
  );
  if (joined === '..' || joined.startsWith('../')) return { error: 'escapes the site root' };
  return { path: joined === '.' ? '' : joined };
}

function resolves(target, fileSet) {
  const t = target.path;
  if (t === '') return fileSet.has('index.html');
  if (t.endsWith('/')) return fileSet.has(`${t}index.html`);
  return fileSet.has(t) || fileSet.has(`${t}.html`) || fileSet.has(`${t}/index.html`);
}

// Assumes root-relative links/sitemap paths are served from the site root (user/custom-domain site).
function contentProblems(root, files) {
  const problems = [];
  const fileSet = new Set(files);
  for (const rel of files) {
    if (!rel.endsWith('.html')) continue;
    const html = fs.readFileSync(path.join(root, rel), 'utf8').replace(/<!--[\s\S]*?-->/g, '');
    const expected = rel.startsWith('pt/') ? 'pt' : rel.startsWith('en/') ? 'en' : null;
    if (expected) {
      const match = /<html\b[^>]*\blang\s*=\s*["']?([A-Za-z-]+)/i.exec(html);
      if (!match || match[1].toLowerCase().split('-')[0] !== expected) {
        problems.push(`${rel}: expected lang="${expected}"`);
      }
    }
    for (const match of html.matchAll(LINK_ATTR)) {
      const value = match[1] ?? match[2];
      const target = resolveLink(value, rel);
      if (target === null) continue;
      if (target.error) problems.push(`${rel}: invalid link ${value} (${target.error})`);
      else if (!resolves(target, fileSet)) problems.push(`${rel}: broken link ${value}`);
    }
  }
  if (fileSet.has('sitemap.xml')) {
    const indexed = new Set();
    const locations = [];
    const xml = fs.readFileSync(path.join(root, 'sitemap.xml'), 'utf8');
    for (const match of xml.matchAll(/<loc>\s*([^<]+?)\s*<\/loc>/g)) {
      let pathname;
      try {
        pathname = new URL(match[1]).pathname;
      } catch {
        problems.push(`sitemap.xml: invalid URL ${match[1]}`);
        continue;
      }
      const target = resolveLink(pathname, 'sitemap.xml');
      indexed.add(pathname);
      locations.push(match[1]);
      if (!target || target.error || !resolves(target, fileSet)) {
        problems.push(`sitemap.xml: URL does not resolve to a packaged file: ${match[1]}`);
      }
    }
    if (fileSet.has('sitemap.txt')) {
      const txt = fs.readFileSync(path.join(root, 'sitemap.txt'), 'utf8');
      if (txt !== locations.join('\n') + '\n') problems.push('sitemap.txt: differs from XML locations');
    }
    for (const rel of files) {
      if (!rel.startsWith('pt/') && !rel.startsWith('en/') && rel !== 'index.html') continue;
      const route = '/' + rel.replace(/index\.html$/, '');
      if (!rel.endsWith('/index.html') && rel !== 'index.html') problems.push('unexpected page: ' + rel);
      if (!indexed.has(route)) problems.push('not in sitemap: ' + rel);
    }
  }
  return problems;
}

function buildManifest(root, files) {
  return files.slice().sort().map((rel) => `${sha256File(path.join(root, rel))}  ${rel}\n`).join('');
}

function parseManifest(text) {
  const entries = new Map();
  const problems = [];
  const lines = text.split('\n');
  if (lines[lines.length - 1] === '') lines.pop();
  else if (text !== '') problems.push('manifest must end with a newline');
  for (const line of lines) {
    const match = /^([0-9a-f]{64}) {2}(.+)$/.exec(line);
    if (!match) {
      problems.push(`malformed manifest line: ${line}`);
      continue;
    }
    const rel = match[2];
    if (rel.startsWith('/') || rel.startsWith('./') || rel.includes('\\') || rel.split('/').includes('..')) {
      problems.push(`unsafe manifest path: ${rel}`);
    } else if (entries.has(rel)) {
      problems.push(`duplicate manifest path: ${rel}`);
    } else {
      entries.set(rel, match[1]);
    }
  }
  return { entries, problems };
}

function verifyTree(root, manifestText) {
  const { entries, problems } = parseManifest(manifestText);
  if (entries.size === 0) problems.push('manifest is empty');
  let stat;
  try {
    stat = fs.lstatSync(root);
  } catch {
    return [...problems, `tree does not exist: ${root}`];
  }
  if (!stat.isDirectory()) return [...problems, `tree is not a real directory: ${root}`];
  const listing = listTree(root);
  problems.push(...listing.problems);
  const present = new Set(listing.files);
  for (const file of listing.files) {
    if (!entries.has(file)) problems.push(`file not in manifest: ${file}`);
  }
  for (const [file, hash] of entries) {
    if (!present.has(file)) problems.push(`missing from tree: ${file}`);
    else if (sha256File(path.join(root, file)) !== hash) problems.push(`hash mismatch: ${file}`);
  }
  problems.push(...structureProblems(listing.files));
  return problems;
}

module.exports = {
  ASSETS,
  PUBLIC_DIRS,
  REQUIRED,
  ROOT_FILES,
  ReleaseError,
  allowedPath,
  buildManifest,
  contentProblems,
  isInside,
  listTree,
  parseManifest,
  realish,
  sha256Buffer,
  sha256File,
  structureProblems,
  verifyTree,
};
