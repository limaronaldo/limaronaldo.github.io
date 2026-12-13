#!/usr/bin/env node
'use strict';

// Usage: node verify.cjs <site-dir> <manifest-file>
// Fails on symlinks, missing/extra files, hash mismatch or allowlist violations.

const fs = require('node:fs');
const path = require('node:path');
const { verifyTree } = require('./lib.cjs');

function main(argv) {
  if (argv.length !== 2) {
    console.error('usage: node verify.cjs <site-dir> <manifest-file>');
    return 2;
  }
  const problems = verifyTree(path.resolve(argv[0]), fs.readFileSync(path.resolve(argv[1]), 'utf8'));
  if (problems.length) {
    console.error(`Package verification failed:\n- ${problems.join('\n- ')}`);
    return 1;
  }
  console.log('Package matches manifest.');
  return 0;
}

if (require.main === module) process.exitCode = main(process.argv.slice(2));

module.exports = { main };
