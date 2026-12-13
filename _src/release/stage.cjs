#!/usr/bin/env node
'use strict';

// Stages the public allowlist into an EMPTY directory outside the repository and writes a
// separate SHA-256 manifest. Never deletes anything and never overwrites an existing manifest.
// Env: SITE_DIR (absolute, empty/nonexistent), MANIFEST_FILE (absolute; default: <SITE_DIR>.manifest.sha256).

const fs = require('node:fs');
const path = require('node:path');
const {
  PUBLIC_DIRS, ROOT_FILES, ReleaseError, buildManifest, contentProblems, isInside,
  listTree, realish, structureProblems, verifyTree,
} = require('./lib.cjs');

const REPO_ROOT = path.resolve(__dirname, '..', '..');

function lstatOrNull(target) {
  try {
    return fs.lstatSync(target);
  } catch {
    return null;
  }
}

function destinationProblems({ repoRoot, siteDir, manifestFile }) {
  const problems = [];
  for (const [name, value] of [['SITE_DIR', siteDir], ['MANIFEST_FILE', manifestFile]]) {
    if (!value || !path.isAbsolute(value)) problems.push(`${name} must be an absolute path`);
  }
  if (problems.length) return problems;
  const repo = realish(repoRoot);
  const site = realish(siteDir);
  const manifest = realish(manifestFile);
  if (isInside(repo, site) || isInside(site, repo)) {
    problems.push('SITE_DIR must be outside the repository and must not contain it');
  }
  if (isInside(repo, manifest)) problems.push('MANIFEST_FILE must be outside the repository');
  if (isInside(site, manifest)) problems.push('MANIFEST_FILE must be outside SITE_DIR');
  const siteStat = lstatOrNull(siteDir);
  if (siteStat) {
    if (!siteStat.isDirectory()) problems.push('SITE_DIR exists and is not a real directory');
    else if (fs.readdirSync(siteDir).length > 0) problems.push('SITE_DIR must be empty');
  }
  if (lstatOrNull(manifestFile)) problems.push('MANIFEST_FILE already exists; refusing to overwrite');
  return problems;
}

function collectSources(repoRoot) {
  const files = [];
  const problems = [];
  for (const rel of ROOT_FILES) {
    const stat = lstatOrNull(path.join(repoRoot, rel));
    if (!stat) problems.push(`missing required file: ${rel}`);
    else if (stat.isSymbolicLink()) problems.push(`symbolic link not allowed: ${rel}`);
    else if (!stat.isFile()) problems.push(`not a regular file: ${rel}`);
    else files.push(rel);
  }
  for (const dir of PUBLIC_DIRS) {
    const stat = lstatOrNull(path.join(repoRoot, dir));
    if (!stat) problems.push(`missing required directory: ${dir}/`);
    else if (stat.isSymbolicLink()) problems.push(`symbolic link not allowed: ${dir}`);
    else if (!stat.isDirectory()) problems.push(`not a directory: ${dir}`);
    else {
      const listing = listTree(path.join(repoRoot, dir), dir);
      files.push(...listing.files);
      problems.push(...listing.problems);
    }
  }
  return { files, problems };
}

function stage({ repoRoot, siteDir, manifestFile }) {
  const destination = destinationProblems({ repoRoot, siteDir, manifestFile });
  if (destination.length) throw new ReleaseError(destination);

  const { files, problems } = collectSources(repoRoot);
  problems.push(...structureProblems(files));
  if (problems.length === 0) problems.push(...contentProblems(repoRoot, files));
  if (problems.length) throw new ReleaseError([...new Set(problems)]);

  // Hash the SOURCES, then verify the copy independently against that manifest.
  const manifestText = buildManifest(repoRoot, files);
  const site = path.resolve(siteDir);
  fs.mkdirSync(site, { recursive: true });
  for (const rel of files) {
    const target = path.join(site, rel);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.copyFileSync(path.join(repoRoot, rel), target, fs.constants.COPYFILE_EXCL);
  }
  const verification = verifyTree(site, manifestText);
  if (verification.length) throw new ReleaseError(verification);

  fs.mkdirSync(path.dirname(path.resolve(manifestFile)), { recursive: true });
  fs.writeFileSync(manifestFile, manifestText, { flag: 'wx' });
  return { files, manifestText, siteDir: site, manifestFile: path.resolve(manifestFile) };
}

function main() {
  const siteDir = process.env.SITE_DIR;
  const manifestFile = process.env.MANIFEST_FILE
    || (siteDir && path.isAbsolute(siteDir) ? `${path.resolve(siteDir)}.manifest.sha256` : undefined);
  try {
    const result = stage({ repoRoot: REPO_ROOT, siteDir, manifestFile });
    console.log(`Staged ${result.files.length} files into ${result.siteDir}`);
    console.log(`Manifest: ${result.manifestFile}`);
  } catch (error) {
    console.error(error instanceof ReleaseError ? error.message : error);
    process.exitCode = 1;
  }
}

if (require.main === module) main();

module.exports = { collectSources, destinationProblems, stage };
