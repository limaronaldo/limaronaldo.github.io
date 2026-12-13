/*
 * Lighthouse performance/accessibility gate (mobile profile, 3 rounds per URL, medians).
 *
 * Usage (from _src): BASE_URL=http://127.0.0.1:PORT REPORT_DIR=/abs/dir npm run test:perf
 * Flags:
 *   --smoke               One round per URL. Report is labelled mode=smoke (not release evidence).
 *                         Thresholds are NOT lowered.
 *   --routes=/pt/,/en/    Subset of routes. Only allowed together with --smoke.
 *   --baseline=/abs/perf-report.json
 *                         Report from this same script on the base commit, same machine.
 *                         A drop of more than 5 points (performance or accessibility) fails.
 *   --no-sandbox          Pass --no-sandbox to Chromium (containers/CI only).
 * Env: BASE_URL, REPORT_DIR, PERF_SMOKE=1, PERF_BASELINE, PERF_CHROME_PATH.
 * Exit codes: 0 pass, 1 threshold/baseline/run failure, 2 usage/environment error.
 * Field data (CrUX/RUM, INP) is deliberately NOT part of this gate.
 */

import fs from 'node:fs';
import { execFileSync } from 'node:child_process';
import os from 'node:os';
import path from 'node:path';
import pw from '@playwright/test';
import * as chromeLauncher from 'chrome-launcher';
import lighthouse from 'lighthouse';

const { chromium } = pw;

const REQUIRED_ROUTES = ['/', '/pt/', '/en/', '/pt/projects/', '/en/projects/', '/pt/writing/roo/', '/en/writing/roo/'];
const THRESHOLDS = Object.freeze({ performance: 90, accessibility: 95, maxDrop: 5, maxSpread: 10 });
const FULL_RUNS = 3;
const METRICS = {
  fcp: 'first-contentful-paint',
  lcp: 'largest-contentful-paint',
  tbt: 'total-blocking-time',
  cls: 'cumulative-layout-shift',
  speedIndex: 'speed-index',
  tti: 'interactive',
  ttfb: 'server-response-time',
};

function die(message, code = 2) {
  console.error(`test:perf: ${message}`);
  process.exit(code);
}

function parseArgs(argv) {
  const opts = { smoke: process.env.PERF_SMOKE === '1', routes: null, baseline: process.env.PERF_BASELINE || null, noSandbox: false };
  for (const arg of argv) {
    if (arg === '--smoke') opts.smoke = true;
    else if (arg === '--no-sandbox') opts.noSandbox = true;
    else if (arg.startsWith('--routes=')) opts.routes = arg.slice(9).split(',').map((s) => s.trim()).filter(Boolean);
    else if (arg.startsWith('--baseline=')) opts.baseline = arg.slice(11);
    else if (arg === '--help' || arg === '-h') {
      console.log('Usage: BASE_URL=http://127.0.0.1:PORT REPORT_DIR=/abs/dir node quality/perf.mjs [--smoke] [--routes=/a/,/b/] [--baseline=/abs/perf-report.json] [--no-sandbox]');
      process.exit(0);
    } else die(`unknown argument: ${arg}`);
  }
  if (opts.routes && !opts.smoke) die('--routes is only allowed together with --smoke (full runs always cover every required route).');
  if (opts.routes && opts.routes.some((r) => !r.startsWith('/'))) die('--routes entries must start with "/".');
  if (opts.baseline && !path.isAbsolute(opts.baseline)) die('baseline path must be absolute.');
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

const slugify = (route) => (route === '/' ? 'root' : route.replace(/^\/|\/$/g, '').replace(/[^a-z0-9]+/gi, '-'));

function median(values) {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

const spread = (values) => (values.length ? Math.max(...values) - Math.min(...values) : 0);
const score100 = (category) => (category && typeof category.score === 'number' ? Math.round(category.score * 100) : null);

async function runOnce({ url, route, run, chromePath, chromeFlags, outDir, origin }) {
  const chrome = await chromeLauncher.launch({ chromePath, chromeFlags, logLevel: 'error' });
  try {
    const result = await lighthouse(url, {
      port: chrome.port,
      // Each sample launches a fresh temporary profile. A second cache
      // purge can time out on Chrome for Testing even for an empty profile.
      disableStorageReset: true,
      output: ['json', 'html'],
      logLevel: 'error',
      onlyCategories: ['performance', 'accessibility'],
    });
    const lhr = result.lhr;
    const dir = path.join(outDir, slugify(route));
    fs.mkdirSync(dir, { recursive: true });
    const jsonPath = path.join(dir, `run-${run}.report.json`);
    const htmlPath = path.join(dir, `run-${run}.report.html`);
    fs.writeFileSync(jsonPath, result.report[0]);
    fs.writeFileSync(htmlPath, result.report[1]);

    const base = { route, run, jsonPath, htmlPath, finalUrl: lhr.finalDisplayedUrl || lhr.finalUrl, warnings: lhr.runWarnings || [] };
    if (lhr.runtimeError) {
      return { ...base, ok: false, error: `${lhr.runtimeError.code}: ${lhr.runtimeError.message}` };
    }
    const performance = score100(lhr.categories.performance);
    const accessibility = score100(lhr.categories.accessibility);
    if (performance === null || accessibility === null) {
      return { ...base, ok: false, error: 'category score is null' };
    }
    if (new URL(base.finalUrl).origin !== origin) {
      return { ...base, ok: false, error: `final URL left the site origin: ${base.finalUrl}` };
    }
    const metrics = {};
    for (const [key, id] of Object.entries(METRICS)) metrics[key] = lhr.audits[id] ? lhr.audits[id].numericValue : null;
    return {
      ...base,
      ok: true,
      performance,
      accessibility,
      metrics,
      environment: {
        hostUserAgent: lhr.environment.hostUserAgent,
        lighthouseVersion: lhr.lighthouseVersion,
        formFactor: lhr.configSettings.formFactor,
        throttlingMethod: lhr.configSettings.throttlingMethod,
        throttling: lhr.configSettings.throttling,
        screenEmulation: lhr.configSettings.screenEmulation,
      },
    };
  } catch (error) {
    return { route, run, ok: false, error: String(error && error.message ? error.message : error).split('\n')[0] };
  } finally {
    await chrome.kill();
  }
}

function aggregate(route, runs) {
  const good = runs.filter((r) => r.ok);
  const metrics = {};
  for (const key of Object.keys(METRICS)) {
    metrics[key] = median(good.map((r) => r.metrics[key]).filter((v) => typeof v === 'number'));
  }
  const perfValues = good.map((r) => r.performance);
  const a11yValues = good.map((r) => r.accessibility);
  return {
    route,
    runs: runs.length,
    okRuns: good.length,
    performance: { values: perfValues, median: median(perfValues), spread: spread(perfValues) },
    accessibility: { values: a11yValues, median: median(a11yValues), spread: spread(a11yValues) },
    metrics,
    runFiles: runs.map((r) => ({ run: r.run, ok: r.ok, error: r.error, json: r.jsonPath, html: r.htmlPath })),
  };
}

function evaluate(summaries, expectedRuns) {
  const failures = [];
  const warnings = [];
  for (const s of summaries) {
    if (s.okRuns < s.runs) failures.push({ route: s.route, kind: 'run-error', message: `${s.runs - s.okRuns}/${s.runs} runs failed (see run files)` });
    if (s.okRuns === 0) continue;
    if (s.performance.median < THRESHOLDS.performance) {
      failures.push({ route: s.route, kind: 'performance', message: `median ${s.performance.median} < ${THRESHOLDS.performance}` });
    }
    if (s.accessibility.median < THRESHOLDS.accessibility) {
      failures.push({ route: s.route, kind: 'accessibility', message: `median ${s.accessibility.median} < ${THRESHOLDS.accessibility}` });
    }
    if (expectedRuns > 1 && s.performance.spread > THRESHOLDS.maxSpread) {
      warnings.push(`${s.route}: performance spread ${s.performance.spread} > ${THRESHOLDS.maxSpread} across runs (${s.performance.values.join(', ')}). Repeat in a controlled environment and record the limitation.`);
    }
  }
  return { failures, warnings };
}

function compareBaseline(summaries, baselinePath, environment, mode) {
  let baseline;
  try {
    baseline = JSON.parse(fs.readFileSync(baselinePath, 'utf8'));
  } catch (error) {
    die(`cannot read baseline ${baselinePath}: ${error.message}`);
  }
  if (baseline.schema !== 'portfolio-perf/1') die('baseline has an unknown schema.');
  if (baseline.mode !== 'full' || mode !== 'full') die('baseline comparison requires full (non-smoke) runs on both sides.');
  const mismatches = [];
  for (const key of ['chromiumVersion', 'lighthouseVersion', 'platform', 'arch', 'cpuCount', 'nodeVersion']) {
    if (baseline.environment[key] !== environment[key]) mismatches.push(`${key}: baseline=${baseline.environment[key]} current=${environment[key]}`);
  }
  const rows = [];
  const failures = [];
  for (const s of summaries) {
    const before = baseline.summaries.find((b) => b.route === s.route);
    if (!before || before.okRuns === 0 || s.okRuns === 0) {
      rows.push({ route: s.route, comparable: false });
      continue;
    }
    const dPerf = s.performance.median - before.performance.median;
    const dA11y = s.accessibility.median - before.accessibility.median;
    rows.push({
      route: s.route,
      comparable: true,
      performance: { before: before.performance.median, after: s.performance.median, delta: dPerf },
      accessibility: { before: before.accessibility.median, after: s.accessibility.median, delta: dA11y },
      lcpMs: { before: before.metrics.lcp, after: s.metrics.lcp },
      tbtMs: { before: before.metrics.tbt, after: s.metrics.tbt },
      cls: { before: before.metrics.cls, after: s.metrics.cls },
    });
    if (dPerf < -THRESHOLDS.maxDrop) failures.push({ route: s.route, kind: 'baseline-performance', message: `dropped ${-dPerf} points vs baseline (${before.performance.median} -> ${s.performance.median}); investigate` });
    if (dA11y < -THRESHOLDS.maxDrop) failures.push({ route: s.route, kind: 'baseline-accessibility', message: `dropped ${-dA11y} points vs baseline (${before.accessibility.median} -> ${s.accessibility.median}); investigate` });
  }
  return { baselinePath, baselineGeneratedAt: baseline.generatedAt, mismatches, rows, failures };
}

const ms = (v) => (typeof v === 'number' ? `${Math.round(v)} ms` : 'n/a');
const cls = (v) => (typeof v === 'number' ? v.toFixed(3) : 'n/a');

function buildMarkdown(report) {
  const e = report.environment;
  const lines = ['# Lighthouse report', ''];
  lines.push(`- Mode: **${report.mode}**${report.mode === 'smoke' ? ' (not release evidence)' : ''}; rounds per URL: ${report.runsPerUrl}`);
  lines.push(`- Profile: Lighthouse ${e.lighthouseVersion}, mobile (${e.formFactor}), throttling ${e.throttlingMethod}`);
  lines.push(`- Browser: Chromium ${e.chromiumVersion} (${e.chromePath})`);
  lines.push(`- Host: ${e.platform}/${e.arch}, ${e.cpuCount} CPUs, Node ${e.nodeVersion}; load average start ${e.loadAvgStart.map((x) => x.toFixed(2)).join('/')}, end ${e.loadAvgEnd.map((x) => x.toFixed(2)).join('/')}`);
  lines.push(`- Thresholds (medians): performance >= ${THRESHOLDS.performance}, accessibility >= ${THRESHOLDS.accessibility}; baseline drop limit ${THRESHOLDS.maxDrop} points`);
  lines.push(`- Result: **${report.failures.length === 0 ? 'PASS' : 'FAIL'}**`, '');
  lines.push('## Medians', '', '| Route | Perf | A11y | FCP | LCP | TBT | CLS | SI | TTFB | Perf runs |', '|---|---|---|---|---|---|---|---|---|---|');
  for (const s of report.summaries) {
    lines.push(`| ${s.route} | ${s.performance.median ?? 'n/a'} | ${s.accessibility.median ?? 'n/a'} | ${ms(s.metrics.fcp)} | ${ms(s.metrics.lcp)} | ${ms(s.metrics.tbt)} | ${cls(s.metrics.cls)} | ${ms(s.metrics.speedIndex)} | ${ms(s.metrics.ttfb)} | ${s.performance.values.join(', ')} |`);
  }
  if (report.comparison) {
    lines.push('', '## Before/after vs baseline', '', `Baseline: ${report.comparison.baselinePath} (${report.comparison.baselineGeneratedAt})`, '');
    if (report.comparison.mismatches.length) lines.push(`Environment differences (comparison is weaker): ${report.comparison.mismatches.join('; ')}`, '');
    lines.push('| Route | Perf before -> after | A11y before -> after | LCP before -> after |', '|---|---|---|---|');
    for (const r of report.comparison.rows) {
      if (!r.comparable) lines.push(`| ${r.route} | not comparable | not comparable | not comparable |`);
      else lines.push(`| ${r.route} | ${r.performance.before} -> ${r.performance.after} (${r.performance.delta >= 0 ? '+' : ''}${r.performance.delta}) | ${r.accessibility.before} -> ${r.accessibility.after} (${r.accessibility.delta >= 0 ? '+' : ''}${r.accessibility.delta}) | ${ms(r.lcpMs.before)} -> ${ms(r.lcpMs.after)} |`);
    }
  }
  lines.push('', '## Failures', '');
  if (report.failures.length === 0) lines.push('None.');
  for (const f of report.failures) lines.push(`- \`${f.route}\` ${f.kind}: ${f.message}`);
  lines.push('', '## Warnings', '');
  if (report.warnings.length === 0) lines.push('None.');
  for (const w of report.warnings) lines.push(`- ${w}`);
  lines.push('', '## Field data', '', '- sem dados de campo: este script mede apenas laboratório. Lighthouse (TBT) não comprova INP real; LCP/INP/CLS de campo no p75 por dispositivo ficam fora do gate de deploy.', '', '## Run files', '');
  for (const s of report.summaries) for (const r of s.runFiles) lines.push(`- ${s.route} run ${r.run}: ${r.ok ? '' : `FAILED (${r.error}) `}${r.html ?? ''}`);
  return `${lines.join('\n')}\n`;
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  const { origin, reportDir } = readEnv();
  const routes = opts.routes || REQUIRED_ROUTES;
  const runsPerUrl = opts.smoke ? 1 : FULL_RUNS;
  const outDir = path.join(reportDir, 'perf');
  fs.mkdirSync(outDir, { recursive: true });

  let chromiumVersion;
  const chromePath = process.env.PERF_CHROME_PATH || chromium.executablePath();
  if (!path.isAbsolute(chromePath)) die('PERF_CHROME_PATH must be an absolute path.');
  try {
    const version = execFileSync(chromePath, ['--version'], { encoding: 'utf8', timeout: 10000 });
    chromiumVersion = version.match(/\d+\.\d+\.\d+\.\d+/)?.[0];
    if (!chromiumVersion) die('Could not identify Chrome version.');
    console.log(`perf: ${version.trim()}`);
  } catch (error) {
    die(`Cannot run ${chromePath} --version: ${String(error.message).split('\n')[0]}`);
  }

  const cpuCount = os.cpus().length;
  const loadAvgStart = os.loadavg();
  const warnings = [];
  if (loadAvgStart[0] / cpuCount > 0.5) {
    warnings.push(`High host load at start (1-min load ${loadAvgStart[0].toFixed(2)} on ${cpuCount} CPUs). Run without other heavy tests.`);
  }

  const chromeFlags = ['--headless=new', '--disable-gpu'];
  if (opts.noSandbox) chromeFlags.push('--no-sandbox');

  const runsByRoute = new Map(routes.map((r) => [r, []]));
  // Round-robin over URLs so slow drift on the host is spread across all routes.
  for (let run = 1; run <= runsPerUrl; run += 1) {
    for (const route of routes) {
      console.log(`perf: round ${run}/${runsPerUrl} ${route}`);
      runsByRoute.get(route).push(await runOnce({ url: origin + route, route, run, chromePath, chromeFlags, outDir, origin }));
    }
  }

  const loadAvgEnd = os.loadavg();
  const allRuns = [...runsByRoute.values()].flat();
  const firstOk = allRuns.find((r) => r.ok);
  const environment = {
    chromiumVersion,
    chromePath,
    lighthouseVersion: firstOk ? firstOk.environment.lighthouseVersion : 'unknown',
    formFactor: firstOk ? firstOk.environment.formFactor : 'unknown',
    throttlingMethod: firstOk ? firstOk.environment.throttlingMethod : 'unknown',
    throttling: firstOk ? firstOk.environment.throttling : null,
    screenEmulation: firstOk ? firstOk.environment.screenEmulation : null,
    hostUserAgent: firstOk ? firstOk.environment.hostUserAgent : null,
    platform: process.platform,
    arch: process.arch,
    cpuCount,
    nodeVersion: process.version,
    loadAvgStart,
    loadAvgEnd,
  };
  if (loadAvgEnd[0] / cpuCount > 0.7) warnings.push(`High host load at end (1-min load ${loadAvgEnd[0].toFixed(2)}). Results may be noisy.`);

  const summaries = routes.map((route) => aggregate(route, runsByRoute.get(route)));
  const verdict = evaluate(summaries, runsPerUrl);
  const failures = [...verdict.failures];
  warnings.push(...verdict.warnings);
  for (const run of allRuns) for (const w of run.warnings || []) warnings.push(`${run.route} run ${run.run}: ${w}`);

  const mode = opts.smoke ? 'smoke' : 'full';
  let comparison = null;
  if (opts.baseline) {
    comparison = compareBaseline(summaries, opts.baseline, environment, mode);
    failures.push(...comparison.failures);
    if (comparison.mismatches.length) warnings.push(`Baseline environment differs: ${comparison.mismatches.join('; ')}`);
  }

  const report = {
    schema: 'portfolio-perf/1',
    generatedAt: new Date().toISOString(),
    mode,
    runsPerUrl,
    baseUrl: origin,
    thresholds: THRESHOLDS,
    routes,
    environment,
    fieldData: 'sem dados de campo (não coletado por este script)',
    summaries,
    comparison,
    failures,
    warnings,
  };
  const jsonPath = path.join(outDir, 'perf-report.json');
  const mdPath = path.join(outDir, 'perf-summary.md');
  fs.writeFileSync(jsonPath, `${JSON.stringify(report, null, 2)}\n`);
  fs.writeFileSync(mdPath, buildMarkdown(report));

  console.log(`perf: report ${jsonPath}`);
  console.log(`perf: summary ${mdPath}`);
  for (const w of warnings.slice(0, 20)) console.warn(`perf: warning: ${w}`);
  if (failures.length) {
    console.error(`perf: FAIL (${failures.length})`);
    for (const f of failures) console.error(`  ${f.route} ${f.kind}: ${f.message}`);
    process.exit(1);
  }
  console.log(`perf: PASS (${mode})`);
}

main().catch((error) => {
  console.error(error);
  process.exit(2);
});
