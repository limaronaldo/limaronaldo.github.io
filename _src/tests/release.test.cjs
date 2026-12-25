'use strict';

const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const crypto = require('node:crypto');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const { after, describe, test } = require('node:test');

const { ReleaseError, verifyTree } = require('../release/lib.cjs');
const { stage } = require('../release/stage.cjs');
const { verifyRemote } = require('../release/verify-remote.cjs');

const SRC_DIR = path.resolve(__dirname, '..');
const REPO_ROOT = path.resolve(SRC_DIR, '..');
const WORKFLOW = path.join(REPO_ROOT, '.github', 'workflows', 'portfolio.yml');
const PREFIX = 'portfolio-release-test-';

const created = [];
function tmp() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), PREFIX));
  created.push(dir);
  return dir;
}
after(() => {
  for (const dir of created) {
    if (path.basename(dir).startsWith(PREFIX)) fs.rmSync(dir, { recursive: true, force: true });
  }
});

function write(root, rel, content = 'x') {
  const abs = path.join(root, rel);
  fs.mkdirSync(path.dirname(abs), { recursive: true });
  fs.writeFileSync(abs, content);
}
const page = (lang, extra = '') => `<!doctype html><html lang="${lang}"><head>`
  + '<link rel="stylesheet" href="/assets/style.css"><script src="/assets/site.js"></script></head>'
  + `<body><a href="/pt/">pt</a><a href="/en/">en</a><a href="https://example.org/x">ext</a><a href="#top">top</a>${extra}</body></html>`;

const EXPECTED_FILES = [
  'assets/site.js', 'assets/style.css', 'en/index.html', 'favicon.ico', 'google5433a6695b6ff71e.html',
  'index.html', 'pt/index.html', 'robots.txt', 'sitemap-universal-ai.xml', 'sitemap.txt', 'sitemap.xml',
];

function makeRepo() {
  const root = tmp();
  write(root, 'index.html', page('pt'));
  write(root, 'pt/index.html', page('pt-BR'));
  write(root, 'en/index.html', page('en'));
  write(root, 'assets/site.js', 'console.log(1);');
  write(root, 'assets/style.css', 'body{}');
  write(root, 'favicon.ico', 'icon');
  write(root, 'robots.txt', 'User-agent: *\n');
  write(root, 'google5433a6695b6ff71e.html', 'google-site-verification: google5433a6695b6ff71e.html');
  write(root, 'sitemap-universal-ai.xml', '<urlset><url><loc>https://example.org/universal-ai/</loc></url></urlset>');
  write(root, 'sitemap.xml', '<urlset><url><loc>https://example.org/</loc></url><url><loc>https://example.org/pt/</loc></url><url><loc>https://example.org/en/</loc></url></urlset>');
  write(root, 'sitemap.txt', 'https://example.org/\nhttps://example.org/pt/\nhttps://example.org/en/\n');
  // Noise that must never be staged.
  write(root, '_src/build.py', 'x');
  write(root, 'node_modules/x/index.js', 'x');
  write(root, '.env', 'TOKEN=1');
  write(root, '.portfolio-generated/a', 'x');
  write(root, 'reports/r.html', 'x');
  write(root, 'README.md', 'x');
  return root;
}

function dest() {
  const base = tmp();
  return { site: path.join(base, 'site'), manifest: path.join(base, 'site.manifest.sha256') };
}

function listFiles(root) {
  const out = [];
  (function walk(dir, rel) {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const childRel = rel ? `${rel}/${entry.name}` : entry.name;
      if (entry.isDirectory()) walk(path.join(dir, entry.name), childRel);
      else out.push(childRel);
    }
  })(root, '');
  return out.sort();
}

const sha = (file) => crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');

describe('staging', () => {
  test('copies only the allowlist and records an independent manifest', () => {
    const repo = makeRepo();
    const { site, manifest } = dest();
    stage({ repoRoot: repo, siteDir: site, manifestFile: manifest });
    assert.deepEqual(listFiles(site), EXPECTED_FILES);
    const lines = fs.readFileSync(manifest, 'utf8').trim().split('\n');
    assert.deepEqual(lines, EXPECTED_FILES.map((f) => `${sha(path.join(repo, f))}  ${f}`));
    assert.ok(path.relative(site, manifest).startsWith('..'), 'manifest must live outside the package');
    assert.deepEqual(verifyTree(site, fs.readFileSync(manifest, 'utf8')), []);
  });

  test('accepts an existing empty destination', () => {
    const repo = makeRepo();
    const { site, manifest } = dest();
    fs.mkdirSync(site);
    stage({ repoRoot: repo, siteDir: site, manifestFile: manifest });
    assert.deepEqual(listFiles(site), EXPECTED_FILES);
  });

  const rejections = [
    ['symlink under assets', (r) => fs.symlinkSync(path.join(r, 'robots.txt'), path.join(r, 'assets/link.css')), /symbolic link not allowed: assets\/link\.css/],
    ['symlinked root file', (r) => { fs.rmSync(path.join(r, 'robots.txt')); fs.symlinkSync(path.join(r, 'sitemap.xml'), path.join(r, 'robots.txt')); }, /symbolic link not allowed: robots\.txt/],
    ['symlinked public directory', (r) => { fs.rmSync(path.join(r, 'en'), { recursive: true }); fs.symlinkSync(path.join(r, 'pt'), path.join(r, 'en')); }, /symbolic link not allowed: en/],
    ['missing robots.txt', (r) => fs.rmSync(path.join(r, 'robots.txt')), /missing required file: robots\.txt/],
    ['missing favicon', (r) => fs.rmSync(path.join(r, 'favicon.ico')), /missing required file: favicon\.ico/],
    ['missing verification file', (r) => fs.rmSync(path.join(r, 'google5433a6695b6ff71e.html')), /missing required file: google5433a6695b6ff71e\.html/],
    ['missing assets directory', (r) => fs.rmSync(path.join(r, 'assets'), { recursive: true }), /missing required directory: assets\//],
    ['unexpected asset type', (r) => write(r, 'assets/build.py', 'x'), /extension not allowed/],
    ['unexpected script', (r) => write(r, 'assets/extra.js','x'), /not on public asset list/],
    ['unexpected pair', (r) => { for (const l of ['pt', 'en']) write(r, l + '/extra/index.html', page(l)); }, /not in sitemap/],
    ['source map', (r) => write(r, 'assets/site.js.map', '{}'), /extension not allowed/],
    ['hidden file', (r) => write(r, 'assets/.env', 'x'), /hidden/],
    ['sensitive name', (r) => write(r, 'assets/secrets.json', '{}'), /sensitive/],
    ['non-html in pt', (r) => write(r, 'pt/data.json', '{}'), /only \.html/],
    ['broken internal link', (r) => write(r, 'en/index.html', page('en', '<a href="/nope/">x</a>')), /en\/index\.html: broken link \/nope\//],
    ['missing translation', (r) => write(r, 'pt/about.html', page('pt')), /translation missing: en\/about\.html/],
    ['wrong language attribute', (r) => write(r, 'en/index.html', page('pt')), /expected lang="en"/],
    ['divergent text sitemap', (r) => write(r, 'sitemap.txt', 'https://example.org/\n'), /sitemap\.txt: differs/],
    ['sitemap entry without page', (r) => write(r, 'sitemap.xml', '<urlset><url><loc>https://example.org/</loc></url><url><loc>https://example.org/pt/gone/</loc></url></urlset>'), /sitemap\.xml: URL does not resolve/],
  ];
  for (const [name, mutate, pattern] of rejections) {
    test(`rejects: ${name} and writes nothing`, () => {
      const repo = makeRepo();
      mutate(repo);
      const { site, manifest } = dest();
      assert.throws(
        () => stage({ repoRoot: repo, siteDir: site, manifestFile: manifest }),
        (error) => error instanceof ReleaseError && pattern.test(error.message),
      );
      assert.equal(fs.existsSync(site), false);
      assert.equal(fs.existsSync(manifest), false);
    });
  }

  test('refuses unsafe destinations without touching them', () => {
    const repo = makeRepo();
    const { site, manifest } = dest();
    assert.throws(() => stage({ repoRoot: repo, siteDir: 'relative', manifestFile: manifest }), /absolute/);
    assert.throws(() => stage({ repoRoot: repo, siteDir: path.join(repo, 'out'), manifestFile: manifest }), /outside the repository/);
    assert.throws(() => stage({ repoRoot: repo, siteDir: site, manifestFile: path.join(site, 'm.sha256') }), /outside SITE_DIR/);
    assert.throws(() => stage({ repoRoot: repo, siteDir: site, manifestFile: path.join(repo, 'm.sha256') }), /outside the repository/);

    fs.mkdirSync(site);
    write(site, 'precious.txt', 'keep');
    assert.throws(() => stage({ repoRoot: repo, siteDir: site, manifestFile: manifest }), /must be empty/);
    assert.equal(fs.readFileSync(path.join(site, 'precious.txt'), 'utf8'), 'keep');

    const other = dest();
    fs.writeFileSync(other.manifest, 'keep');
    assert.throws(() => stage({ repoRoot: repo, siteDir: other.site, manifestFile: other.manifest }), /already exists/);
    assert.equal(fs.readFileSync(other.manifest, 'utf8'), 'keep');
  });

  test('the real repository stages through the CLI contract', () => {
    const { site, manifest } = dest();
    execFileSync(process.execPath, [path.join(SRC_DIR, 'release', 'stage.cjs')], {
      env: { ...process.env, SITE_DIR: site, MANIFEST_FILE: manifest },
      stdio: 'pipe',
    });
    assert.deepEqual(verifyTree(site, fs.readFileSync(manifest, 'utf8')), []);
  });
});

describe('verification of a staged package', () => {
  function staged() {
    const repo = makeRepo();
    const { site, manifest } = dest();
    stage({ repoRoot: repo, siteDir: site, manifestFile: manifest });
    return { site, text: fs.readFileSync(manifest, 'utf8') };
  }

  test('detects tampering, extra files, missing files and symlinks', () => {
    let { site, text } = staged();
    fs.appendFileSync(path.join(site, 'index.html'), '<!-- x -->');
    assert.match(verifyTree(site, text).join('\n'), /hash mismatch: index\.html/);

    ({ site, text } = staged());
    write(site, 'extra.html', '<html></html>');
    assert.match(verifyTree(site, text).join('\n'), /file not in manifest: extra\.html/);

    ({ site, text } = staged());
    fs.rmSync(path.join(site, 'assets/style.css'));
    assert.match(verifyTree(site, text).join('\n'), /missing from tree: assets\/style\.css/);

    ({ site, text } = staged());
    fs.rmSync(path.join(site, 'robots.txt'));
    fs.symlinkSync(path.join(site, 'sitemap.xml'), path.join(site, 'robots.txt'));
    assert.match(verifyTree(site, text).join('\n'), /symbolic link not allowed: robots\.txt/);
  });
});

describe('unpack.sh', () => {
  const script = path.join(SRC_DIR, 'release', 'unpack.sh');

  function candidate() {
    const repo = makeRepo();
    const { site, manifest } = dest();
    stage({ repoRoot: repo, siteDir: site, manifestFile: manifest });
    const artifact = tmp();
    fs.copyFileSync(manifest, path.join(artifact, 'manifest.sha256'));
    execFileSync('tar', ['-cf', path.join(artifact, 'site.tar'), '-C', site, '.']);
    fs.writeFileSync(path.join(artifact, 'site.tar.sha256'), `${sha(path.join(artifact, 'site.tar'))}  site.tar\n`);
    return artifact;
  }
  const run = (artifact, extra = {}) => execFileSync('bash', [script], {
    env: { ...process.env, ARTIFACT_DIR: artifact, SITE_DIR: path.join(tmp(), 'out'), ...extra },
    stdio: 'pipe',
  });

  test('unpacks a verified candidate', () => {
    const artifact = candidate();
    const out = path.join(tmp(), 'out');
    run(artifact, { SITE_DIR: out, EXPECTED_TAR_SHA256: sha(path.join(artifact, 'site.tar')) });
    assert.deepEqual(listFiles(out), EXPECTED_FILES);
  });

  test('rejects a tampered tarball, a wrong published hash and a non-empty destination', () => {
    const artifact = candidate();
    assert.throws(() => run(artifact, { EXPECTED_TAR_SHA256: '0'.repeat(64) }), /published by the package job/);
    const full = tmp();
    write(full, 'keep.txt', 'keep');
    assert.throws(() => run(artifact, { SITE_DIR: full }), /must be empty/);
    assert.equal(fs.readFileSync(path.join(full, 'keep.txt'), 'utf8'), 'keep');
    fs.appendFileSync(path.join(artifact, 'site.tar'), 'junk');
    assert.throws(() => run(artifact), /does not match site\.tar\.sha256/);
  });
});

describe('remote verification', () => {
  function serve(root, staleHits = 0) {
    let hits = 0;
    const server = http.createServer((req, res) => {
      const url = new URL(req.url, 'http://127.0.0.1');
      let pathname = decodeURIComponent(url.pathname);
      if (pathname.endsWith('/')) pathname += 'index.html';
      const abs = path.join(root, pathname);
      if (pathname === '/index.html' && hits++ < staleHits) return res.end('stale');
      if (!abs.startsWith(root) || !fs.existsSync(abs) || !fs.statSync(abs).isFile()) {
        res.statusCode = 404;
        return res.end('missing');
      }
      return res.end(fs.readFileSync(abs));
    });
    return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve(server)));
  }

  async function withServer(mutate, staleHits, fn) {
    const repo = makeRepo();
    const { site, manifest } = dest();
    stage({ repoRoot: repo, siteDir: site, manifestFile: manifest });
    const text = fs.readFileSync(manifest, 'utf8');
    mutate(site);
    const server = await serve(site, staleHits);
    try {
      return await fn(`http://127.0.0.1:${server.address().port}`, text);
    } finally {
      server.close();
    }
  }
  const opts = { attempts: 1, delayMs: 0, token: 'abc' };

  test('passes when production matches the manifest', async () => {
    await withServer(() => {}, 0, async (base, text) => assert.deepEqual(await verifyRemote(base, text, opts), []));
  });

  test('tolerates CDN staleness through retries', async () => {
    await withServer(() => {}, 2, async (base, text) => {
      assert.deepEqual(await verifyRemote(base, text, { ...opts, attempts: 4 }), []);
    });
  });

  test('fails on different content and on missing files', async () => {
    await withServer((site) => fs.appendFileSync(path.join(site, 'index.html'), 'x'), 0, async (base, text) => {
      assert.match((await verifyRemote(base, text, opts)).join('\n'), /index\.html: served content differs/);
    });
    await withServer((site) => fs.rmSync(path.join(site, 'robots.txt')), 0, async (base, text) => {
      assert.match((await verifyRemote(base, text, opts)).join('\n'), /robots\.txt: HTTP 404/);
    });
  });
});

describe('workflow gates', () => {
  const text = fs.readFileSync(WORKFLOW, 'utf8');
  const header = text.slice(0, text.indexOf('\njobs:\n'));

  function parseJobs(source) {
    const body = source.slice(source.indexOf('\njobs:\n') + 7);
    const out = {};
    let current = null;
    for (const line of body.split('\n')) {
      const match = /^ {2}([A-Za-z0-9_-]+):\s*$/.exec(line);
      if (match) {
        current = match[1];
        out[current] = [];
      } else if (current) out[current].push(line);
    }
    return Object.fromEntries(Object.entries(out).map(([k, v]) => [k, v.join('\n')]));
  }
  const needsOf = (job) => {
    const match = /^ {4}needs:\s*(.+)$/m.exec(job);
    return match ? match[1].replace(/[[\]]/g, '').split(',').map((s) => s.trim()).filter(Boolean) : [];
  };
  const jobs = parseJobs(text);

  test('declares the expected jobs', () => {
    assert.deepEqual(Object.keys(jobs), ['validate', 'package', 'e2e', 'a11y', 'perf', 'deploy']);
  });

  test('keeps the validate job (name, pins, commands, timeout) intact', () => {
    const v = jobs.validate;
    assert.ok(v.includes('actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1 # v7.0.1'));
    assert.ok(v.includes('actions/setup-node@8fccf151e3ba8038c300f83b40c8fd1e94f9c5ce # v7.2.0'));
    assert.match(v, /timeout-minutes: 6/);
    assert.ok(v.includes('python3 _src/build.py --check'));
    assert.ok(v.includes('node --check assets/site.js'));
    assert.ok(v.includes('npm test --prefix _src'));
    assert.deepEqual(needsOf(v), []);
  });

  test('triggers never include pull_request_target and default permissions are read-only', () => {
    assert.match(header, /pull_request:/);
    assert.doesNotMatch(text, /pull_request_target/);
    assert.match(header, /permissions:\n {2}contents: read\n/);
    assert.doesNotMatch(header, /pages: write|id-token: write/);
  });

  test('only deploy holds pages/id-token write', () => {
    for (const [name, job] of Object.entries(jobs)) {
      const privileged = /pages: write/.test(job) || /id-token: write/.test(job);
      assert.equal(privileged, name === 'deploy', `${name} privileges`);
    }
    assert.match(jobs.deploy, /pages: write/);
    assert.match(jobs.deploy, /id-token: write/);
  });

  test('deploy depends on every mandatory job and only runs on authorized main events', () => {
    assert.deepEqual(needsOf(jobs.deploy).sort(), ['a11y', 'e2e', 'package', 'perf', 'validate']);
    const condition = /^ {4}if:\s*(.+)$/m.exec(jobs.deploy)[1];
    assert.match(condition, /github\.ref == 'refs\/heads\/main'/);
    assert.match(condition, /vars\.PORTFOLIO_PAGES_ACTIVATED == 'true'/);
    assert.match(condition, /github\.event_name == 'push'/);
    assert.doesNotMatch(condition, /pull_request/);
    assert.match(jobs.deploy, /environment:\n {6}name: github-pages/);
    assert.match(jobs.deploy, /concurrency:\n {6}group: portfolio-pages\n {6}cancel-in-progress: false/);
    assert.match(jobs.deploy, /git\/ref\/heads\/main/);
    for (const name of ['package', 'e2e', 'a11y', 'perf']) assert.equal(/^ {4}if:/m.test(jobs[name]), false);
  });

  test('test jobs consume the packaged artifact and never rebuild', () => {
    assert.deepEqual(needsOf(jobs.package), ['validate']);
    for (const name of ['e2e', 'a11y', 'perf']) {
      assert.deepEqual(needsOf(jobs[name]), ['package']);
      assert.ok(jobs[name].includes('_src/release/unpack.sh'));
      assert.ok(jobs[name].includes('needs.package.outputs.tar_sha256'));
    }
    for (const name of ['e2e', 'a11y', 'perf', 'deploy']) {
      assert.doesNotMatch(jobs[name], /stage\.cjs|npm run stage|build\.py/, `${name} must not rebuild`);
    }
    assert.equal((text.match(/npm run stage/g) || []).length, 1);
    assert.ok(jobs.deploy.includes('_src/release/unpack.sh'));
    assert.ok(jobs.deploy.includes('needs.package.outputs.artifact'));
  });

  test('every job has a timeout and every checkout drops credentials', () => {
    for (const [name, job] of Object.entries(jobs)) {
      assert.match(job, /^ {4}timeout-minutes: \d+$/m, `${name} timeout`);
      const checkouts = (job.match(/actions\/checkout@/g) || []).length;
      assert.equal((job.match(/persist-credentials: false/g) || []).length, checkouts, `${name} credentials`);
    }
  });

  test('actions are pinned by SHA', () => {
    for (const match of text.matchAll(/^\s*(?:-\s+)?uses:\s*(\S+)(.*)$/gm)) {
      const ref = match[1].split('@')[1];
      assert.ok(/^[0-9a-f]{40}$/.test(ref), `unpinned: ${match[1]}`);
    }
  });

  test('workflow does not change remote Pages configuration', () => {
    assert.doesNotMatch(text, /build_type|enablement|configure-pages|-X (PUT|POST|PATCH)/);
  });
});
