'use strict';

/*
 * Axe accessibility gate for the staged portfolio.
 *
 * Usage (from _src):  BASE_URL=http://127.0.0.1:PORT REPORT_DIR=/abs/dir npm run test:a11y
 * Flags:
 *   --smoke      Scan only the required routes (no sitemap discovery). The report is
 *                labelled mode=smoke and is NOT release evidence. Thresholds are unchanged.
 *   --print-pdf  Also write A4 print PDFs of the representative pages for manual review.
 *   --help
 * Env: BASE_URL (http, 127.0.0.1/localhost only), REPORT_DIR (absolute), AXE_SMOKE=1 (same as --smoke).
 * Exit codes: 0 pass, 1 blocking findings, 2 usage/environment error.
 */

const fs = require('node:fs');
const path = require('node:path');
const { chromium } = require('@playwright/test');
const axeModule = require('@axe-core/playwright');
const AxeBuilder = axeModule.default || axeModule.AxeBuilder || axeModule;

const REQUIRED_ROUTES = ['/', '/pt/', '/en/', '/pt/projects/', '/en/projects/', '/pt/writing/roo/', '/en/writing/roo/', '/pt/open-source/', '/en/open-source/', '/pt/writing/', '/en/writing/', '/pt/writing/agentshield-fingerprints/', '/en/writing/agentshield-fingerprints/'];
const REPRESENTATIVE_ROUTES = new Set(REQUIRED_ROUTES.filter((route) => route !== '/'));
const AXE_TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa', 'best-practice'];
const BLOCKING_IMPACTS = new Set(['serious', 'critical']);
const DESKTOP = { width: 1280, height: 800 };
const MOBILE = { width: 390, height: 844 };
const NO_RESULT_QUERY = 'zzqx-no-match-0000';

function die(message, code = 2) {
  console.error(`test:a11y: ${message}`);
  process.exit(code);
}

function parseArgs(argv) {
  const opts = { smoke: process.env.AXE_SMOKE === '1', printPdf: false };
  for (const arg of argv) {
    if (arg === '--smoke') opts.smoke = true;
    else if (arg === '--print-pdf') opts.printPdf = true;
    else if (arg === '--help' || arg === '-h') {
      console.log('Usage: BASE_URL=http://127.0.0.1:PORT REPORT_DIR=/abs/dir node quality/axe.cjs [--smoke] [--print-pdf]');
      process.exit(0);
    } else die(`unknown argument: ${arg}`);
  }
  return opts;
}

function isInside(parent, child) {
  const rel = path.relative(path.resolve(parent), path.resolve(child));
  return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel));
}

function readEnv() {
  const rawBase = process.env.BASE_URL;
  const rawReport = process.env.REPORT_DIR;
  if (!rawBase) die('BASE_URL is required.');
  if (!rawReport) die('REPORT_DIR is required.');
  let base;
  try {
    base = new URL(rawBase);
  } catch {
    die(`BASE_URL is not a valid URL: ${rawBase}`);
  }
  if (base.protocol !== 'http:' || !['127.0.0.1', 'localhost', '[::1]'].includes(base.hostname)) {
    die(`BASE_URL must be http on 127.0.0.1/localhost, got ${rawBase}`);
  }
  if (!path.isAbsolute(rawReport)) die('REPORT_DIR must be an absolute path.');
  if (process.env.SITE_DIR && isInside(process.env.SITE_DIR, rawReport)) {
    die('REPORT_DIR must not be inside SITE_DIR (reports are not public).');
  }
  return { origin: base.origin, reportDir: path.resolve(rawReport) };
}

function decodeXml(text) {
  return text
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, '&');
}

async function discoverRoutes(origin, smoke) {
  if (smoke) return { routes: [...REQUIRED_ROUTES], sitemapPaths: null, notInSitemap: [] };
  const response = await fetch(`${origin}/sitemap.xml`);
  if (!response.ok) die(`${origin}/sitemap.xml returned HTTP ${response.status}. Use --smoke for an explicitly reduced run.`);
  const xml = await response.text();
  const sitemapPaths = new Set();
  for (const match of xml.matchAll(/<loc>\s*([^<]+?)\s*<\/loc>/g)) {
    try {
      sitemapPaths.add(new URL(decodeXml(match[1])).pathname);
    } catch {
      die(`invalid <loc> in sitemap.xml: ${match[1]}`);
    }
  }
  if (sitemapPaths.size === 0) die('sitemap.xml has no <loc> entries.');
  const notInSitemap = REQUIRED_ROUTES.filter((route) => !sitemapPaths.has(route));
  const routes = [...new Set([...sitemapPaths, ...REQUIRED_ROUTES])].sort((a, b) => (a === '/' ? -1 : b === '/' ? 1 : a.localeCompare(b)));
  return { routes, sitemapPaths: [...sitemapPaths].sort(), notInSitemap };
}

const settle = (page) =>
  page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));

const truncate = (value, max) => (value && value.length > max ? `${value.slice(0, max)}…` : value || '');

async function analyze(page, route, state, ctx, observations = {}) {
  const results = await new AxeBuilder({ page }).withTags(AXE_TAGS).analyze();
  const violations = results.violations.map((violation) => ({
    id: violation.id,
    impact: violation.impact,
    help: violation.help,
    helpUrl: violation.helpUrl,
    nodes: violation.nodes.map((node) => ({
      target: node.target,
      html: truncate(node.html, 240),
      failureSummary: truncate(node.failureSummary, 400),
    })),
  }));
  const counts = { critical: 0, serious: 0, moderate: 0, minor: 0 };
  for (const violation of violations) counts[violation.impact] = (counts[violation.impact] || 0) + 1;
  ctx.entries.push({
    route,
    state,
    url: page.url(),
    viewport: page.viewportSize(),
    counts,
    violations,
    incomplete: results.incomplete.map((item) => ({ id: item.id, impact: item.impact, nodes: item.nodes.length })),
    observations,
  });
  for (const violation of violations) {
    if (BLOCKING_IMPACTS.has(violation.impact)) {
      ctx.fail(route, state, `axe-${violation.impact}`, `${violation.id}: ${violation.help} (${violation.nodes.length} nodes)`);
    }
  }
}

async function menuState(page, route, ctx) {
  const toggles = page.locator('.menu-toggle');
  const nav = page.locator('#primary-navigation');
  if ((await toggles.count()) === 0) return ctx.fail(route, 'menu-open', 'contract', '.menu-toggle not found');
  const toggle = toggles.first();
  if (!(await toggle.isVisible())) {
    return ctx.fail(route, 'menu-open', 'contract', `.menu-toggle not visible at ${MOBILE.width}px`);
  }
  await toggle.focus();
  await page.keyboard.press('Enter');
  await settle(page);
  const expanded = await toggle.getAttribute('aria-expanded');
  const navVisible = await nav.isVisible();
  if (expanded !== 'true') ctx.fail(route, 'menu-open', 'keyboard', `Enter on .menu-toggle did not set aria-expanded="true" (got ${expanded})`);
  if (!navVisible) ctx.fail(route, 'menu-open', 'keyboard', '#primary-navigation not visible after opening with Enter');
  if (expanded !== 'true' || !navVisible) return;
  ctx.exercised.menu += 1;

  await analyze(page, route, 'menu-open', ctx);

  // Non-blocking observation: does the first Tab after the toggle land inside the navigation?
  await toggle.focus();
  await page.keyboard.press('Tab');
  const focusInNav = await page.evaluate(() => {
    const navEl = document.querySelector('#primary-navigation');
    return !!navEl && navEl.contains(document.activeElement);
  });
  ctx.entries[ctx.entries.length - 1].observations.focusMovesIntoNavOnTab = focusInNav;

  await toggle.focus();
  await page.keyboard.press('Space');
  await settle(page);
  const collapsed = await toggle.getAttribute('aria-expanded');
  if (collapsed !== 'false') ctx.fail(route, 'menu-open', 'keyboard', `Space on .menu-toggle did not set aria-expanded="false" (got ${collapsed})`);
}

async function searchState(page, route, ctx) {
  const input = page.locator('.filterbar input[type=search]').first();
  if ((await page.locator('.filterbar input[type=search]').count()) === 0) return;
  if (!(await input.isVisible())) return ctx.fail(route, 'search-no-results', 'contract', 'search input present but not visible');
  await input.fill(NO_RESULT_QUERY);
  await page.waitForFunction(() => /^0\s/.test(document.querySelector('.filterbar [role="status"]').textContent));
  await settle(page);
  const liveText = await page.locator('[role="status"], [aria-live]:not([aria-live="off"])').allInnerTexts();
  ctx.exercised.search += 1;
  await analyze(page, route, 'search-no-results', ctx, { query: NO_RESULT_QUERY, liveRegionText: liveText.map((t) => t.trim()).filter(Boolean) });
}

async function detailsState(page, route, ctx) {
  const details = page.locator('details');
  if ((await details.count()) === 0) return;
  const first = details.first();
  const summary = first.locator('summary').first();
  if (!(await first.evaluate((el) => el.open)) && (await summary.isVisible())) {
    await summary.focus();
    await page.keyboard.press('Enter');
    await settle(page);
    if (!(await first.evaluate((el) => el.open))) ctx.fail(route, 'details-expanded', 'keyboard', 'Enter on first <summary> did not open <details>');
  }
  await details.evaluateAll((list) => list.forEach((el) => { el.open = true; }));
  await settle(page);
  ctx.exercised.details += 1;
  await analyze(page, route, 'details-expanded', ctx, { detailsCount: await details.count() });
}

async function withPage(browser, ctx, kind, route, state, fn) {
  const context = await browser.newContext({ viewport: kind === 'mobile' ? MOBILE : DESKTOP, reducedMotion: 'reduce' });
  await context.route('**/*', (request) => {
    const url = request.request().url();
    if (/^https?:/i.test(url) && new URL(url).origin !== ctx.origin) {
      ctx.blocked.add(url);
      return request.abort();
    }
    return request.continue();
  });
  const page = await context.newPage();
  try {
    const response = await page.goto(ctx.origin + route, { waitUntil: 'load' });
    if (!response || response.status() >= 400) {
      ctx.fail(route, state, 'load', `HTTP ${response ? response.status() : 'no response'}`);
      return;
    }
    if (!String(response.headers()['content-type'] || '').includes('text/html')) {
      ctx.skipped.push({ route, reason: `non-HTML content-type: ${response.headers()['content-type']}` });
      return;
    }
    await page.evaluate(() => document.fonts.ready);
    await fn(page);
  } catch (error) {
    ctx.fail(route, state, 'error', String(error.message).split('\n')[0]);
  } finally {
    await context.close();
  }
}

async function scanRoute(browser, ctx, route) {
  await withPage(browser, ctx, 'desktop', route, 'default', (page) => analyze(page, route, 'default', ctx));
  if (!REPRESENTATIVE_ROUTES.has(route)) return;
  await withPage(browser, ctx, 'mobile', route, 'menu-open', (page) => menuState(page, route, ctx));
  await withPage(browser, ctx, 'desktop', route, 'search-no-results', (page) => searchState(page, route, ctx));
  await withPage(browser, ctx, 'desktop', route, 'details-expanded', (page) => detailsState(page, route, ctx));
}

const slugify = (route) => (route === '/' ? 'root' : route.replace(/^\/|\/$/g, '').replace(/[^a-z0-9]+/gi, '-'));

async function printPdfs(browser, ctx, outDir) {
  fs.mkdirSync(outDir, { recursive: true });
  const written = [];
  for (const route of ctx.routes.filter(r => r.includes('/writing/'))) {
    await withPage(browser, ctx, 'desktop', route, 'print-pdf', async (page) => {
      await page.locator('details').evaluateAll(list => list.forEach(el => { el.open = true; }));
      await page.emulateMedia({ media: 'print' });
      const file = path.join(outDir, `${slugify(route)}.pdf`);
      await page.pdf({ path: file, format: 'A4', printBackground: true, preferCSSPageSize: true });
      written.push(file);
    });
  }
  return written;
}

function buildMarkdown(report) {
  const lines = [];
  lines.push('# Axe report', '');
  lines.push(`- Mode: **${report.mode}**${report.mode === 'smoke' ? ' (not release evidence)' : ''}`);
  lines.push(`- Base URL: ${report.baseUrl}`);
  lines.push(`- Browser: Chromium ${report.chromiumVersion}; axe tags: ${report.tags.join(', ')}`);
  lines.push(`- Pages: ${report.routes.length}; scans: ${report.entries.length}`);
  lines.push(`- Blocking impacts (fail): ${report.blockingImpacts.join(', ')}`);
  lines.push(`- Result: **${report.failures.length === 0 ? 'PASS' : 'FAIL'}** (${report.failures.length} failures)`, '');
  lines.push('## Scans', '', '| Route | State | Critical | Serious | Moderate | Minor |', '|---|---|---|---|---|---|');
  for (const entry of report.entries) {
    lines.push(`| ${entry.route} | ${entry.state} | ${entry.counts.critical} | ${entry.counts.serious} | ${entry.counts.moderate} | ${entry.counts.minor} |`);
  }
  lines.push('', '## Failures', '');
  if (report.failures.length === 0) lines.push('None.');
  for (const f of report.failures) lines.push(`- \`${f.route}\` [${f.state}] ${f.kind}: ${f.message}`);
  lines.push('', '## Non-blocking violations (documented)', '');
  const minor = report.entries.flatMap((e) => e.violations.filter((v) => !BLOCKING_IMPACTS.has(v.impact)).map((v) => `${v.id} (${v.impact}) @ ${e.route} [${e.state}] x${v.nodes.length}`));
  if (minor.length === 0) lines.push('None.');
  for (const item of minor) lines.push(`- ${item}`);
  lines.push('', '## Coverage', '');
  lines.push(`- Menu open exercised on ${report.exercised.menu} pages; search no-results on ${report.exercised.search}; details expanded on ${report.exercised.details}.`);
  if (report.notInSitemap.length) lines.push(`- Required routes missing from sitemap.xml: ${report.notInSitemap.join(', ')}`);
  if (report.externalRequestsBlocked.length) lines.push(`- External requests blocked during scans: ${report.externalRequestsBlocked.join(', ')}`);
  if (report.skipped.length) lines.push(`- Skipped: ${report.skipped.map((s) => `${s.route} (${s.reason})`).join('; ')}`);
  if (report.printPdfs.length) lines.push(`- Print PDFs: ${report.printPdfs.join(', ')}`);
  lines.push('', '> Automated axe covers only part of WCAG. Keyboard order, 200% zoom, readability and print PDFs still need manual review.');
  return `${lines.join('\n')}\n`;
}

(async () => {
  const opts = parseArgs(process.argv.slice(2));
  const { origin, reportDir } = readEnv();
  const { routes, sitemapPaths, notInSitemap } = await discoverRoutes(origin, opts.smoke);

  const ctx = {
    routes,
    origin,
    entries: [],
    failures: [],
    skipped: [],
    blocked: new Set(),
    exercised: { menu: 0, search: 0, details: 0 },
    fail(route, state, kind, message) {
      this.failures.push({ route, state, kind, message });
    },
  };

  const browser = await chromium.launch();
  const chromiumVersion = browser.version();
  let printPdfFiles = [];
  const outDir = path.join(reportDir, 'axe');
  fs.mkdirSync(outDir, { recursive: true });
  try {
    for (const route of routes) {
      console.log(`axe: ${route}`);
      await scanRoute(browser, ctx, route);
    }
    if (opts.printPdf) printPdfFiles = await printPdfs(browser, ctx, path.join(outDir, 'print'));
  } finally {
    await browser.close();
  }

  if (ctx.exercised.search === 0) ctx.fail('(all)', 'search-no-results', 'coverage', 'no representative page exposed .filterbar input[type=search]');
  if (ctx.exercised.details === 0) ctx.fail('(all)', 'details-expanded', 'coverage', 'no representative page exposed <details>');
  for (const route of notInSitemap) ctx.fail(route, 'default', 'coverage', 'required route absent from sitemap');
  for (const route of routes) {
    if (!ctx.entries.some(e => e.route === route && e.state === 'default')) {
      ctx.fail(route, 'default', 'coverage', 'page missing from audit');
    }
  }

  const report = {
    schema: 'portfolio-axe/1',
    generatedAt: new Date().toISOString(),
    mode: opts.smoke ? 'smoke' : 'full',
    baseUrl: origin,
    chromiumVersion,
    tags: AXE_TAGS,
    blockingImpacts: [...BLOCKING_IMPACTS],
    routes,
    sitemapPaths,
    notInSitemap,
    exercised: ctx.exercised,
    externalRequestsBlocked: [...ctx.blocked].sort(),
    skipped: ctx.skipped,
    printPdfs: printPdfFiles,
    failures: ctx.failures,
    entries: ctx.entries,
  };
  const jsonPath = path.join(outDir, 'axe-report.json');
  const mdPath = path.join(outDir, 'axe-summary.md');
  fs.writeFileSync(jsonPath, `${JSON.stringify(report, null, 2)}\n`);
  fs.writeFileSync(mdPath, buildMarkdown(report));

  console.log(`axe: report ${jsonPath}`);
  console.log(`axe: summary ${mdPath}`);
  if (ctx.failures.length) {
    console.error(`axe: FAIL (${ctx.failures.length})`);
    for (const f of ctx.failures) console.error(`  ${f.route} [${f.state}] ${f.kind}: ${f.message}`);
    process.exit(1);
  }
  console.log(`axe: PASS (${opts.smoke ? 'smoke' : 'full'})`);
})().catch((error) => {
  console.error(error);
  process.exit(2);
});
