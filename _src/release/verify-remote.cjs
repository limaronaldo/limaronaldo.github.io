#!/usr/bin/env node
'use strict';

// Usage: node verify-remote.cjs <base-url> <manifest-file>
// Env: RELEASE_TOKEN (cache-busting query value), VERIFY_ATTEMPTS (12), VERIFY_DELAY_MS (10000).
// Proves the PUBLIC site serves byte-identical files to the manifest.

const fs = require('node:fs');
const path = require('node:path');
const { parseManifest, sha256Buffer } = require('./lib.cjs');

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function urlPathFor(rel) {
  const clean = rel === 'index.html' ? '' : rel.endsWith('/index.html') ? rel.slice(0, -'index.html'.length) : rel;
  return clean.split('/').map(encodeURIComponent).join('/');
}

async function checkOne(base, rel, expected, { fetchImpl, token, timeoutMs }) {
  const url = new URL(urlPathFor(rel), base);
  if (token) url.searchParams.set('release', token);
  try {
    const response = await fetchImpl(url, { redirect: 'follow', cache: 'no-store', signal: AbortSignal.timeout(timeoutMs) });
    if (response.status !== 200) return `${rel}: HTTP ${response.status}`;
    const actual = sha256Buffer(Buffer.from(await response.arrayBuffer()));
    return actual === expected ? null : `${rel}: served content differs from manifest`;
  } catch (error) {
    return `${rel}: request failed (${error.message})`;
  }
}

async function verifyRemote(baseUrl, manifestText, options = {}) {
  const { fetchImpl = fetch, attempts = 12, delayMs = 10000, token = '', timeoutMs = 15000 } = options;
  const parsed = parseManifest(manifestText);
  if (parsed.problems.length) return parsed.problems;
  const base = new URL(baseUrl.endsWith('/') ? baseUrl : `${baseUrl}/`);
  let pending = [...parsed.entries];
  let problems = [];
  for (let attempt = 1; attempt <= attempts && pending.length > 0; attempt += 1) {
    const next = [];
    problems = [];
    for (const [rel, expected] of pending) {
      const problem = await checkOne(base, rel, expected, { fetchImpl, token, timeoutMs });
      if (problem) {
        next.push([rel, expected]);
        problems.push(problem);
      }
    }
    pending = next;
    if (pending.length > 0 && attempt < attempts) await sleep(delayMs);
  }
  return pending.length > 0 ? problems : [];
}

async function main(argv, env) {
  if (argv.length !== 2) {
    console.error('usage: node verify-remote.cjs <base-url> <manifest-file>');
    return 2;
  }
  const problems = await verifyRemote(argv[0], fs.readFileSync(path.resolve(argv[1]), 'utf8'), {
    attempts: Number(env.VERIFY_ATTEMPTS || 12),
    delayMs: Number(env.VERIFY_DELAY_MS || 10000),
    token: env.RELEASE_TOKEN || '',
  });
  if (problems.length) {
    console.error(`Production verification failed:\n- ${problems.join('\n- ')}`);
    return 1;
  }
  console.log('Production serves exactly the verified candidate.');
  return 0;
}

if (require.main === module) {
  main(process.argv.slice(2), process.env).then((code) => { process.exitCode = code; });
}

module.exports = { urlPathFor, verifyRemote };
