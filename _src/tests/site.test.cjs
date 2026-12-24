const assert = require('node:assert/strict');
const { test } = require('node:test');
const { readFileSync, readdirSync, existsSync } = require('node:fs');
const { resolve } = require('node:path');
const { JSDOM } = require('jsdom');

const root = resolve(__dirname, '../..');
const read = file => readFileSync(resolve(root, file), 'utf8');
const base = 'https://limaronaldo.github.io/';
const person = base + '#ronaldo-lima';
const paths = ['index.html', ...['pt', 'en'].flatMap(lang =>
  readdirSync(resolve(root, lang), {recursive: true})
    .filter(name => name.endsWith('index.html')).map(name => lang + '/' + name))];
const pages = new Map(paths.map(path => {
  const url = base + path.slice(0, -'index.html'.length);
  return [url, new JSDOM(read(path), {url}).window.document];
}));
const titles = new Set();
const descriptions = new Set();
const menus = new Map();
const types = new Set();
const refs = new Set();

function references(value, targetTypes = types, targetRefs = refs) {
  if (!value || typeof value !== 'object') return;
  if (value['@id']) (value['@type'] ? targetTypes : targetRefs).add(value['@id']);
  Object.values(value).forEach(v => references(v, targetTypes, targetRefs));
}

function one(doc, selector) {
  const matches = doc.querySelectorAll(selector);
  assert.equal(matches.length, 1, selector);
  return matches[0];
}

for (const [url, doc] of pages) {
  test(url, () => {
    const lang = url.startsWith(base + 'en/') ? 'en' : 'pt';
    const slug = url.slice(base.length + 3);
    const language = lang === 'en' ? 'en' : 'pt-BR';
    assert.equal(doc.documentElement.lang, language);
    one(doc, 'main');
    const h1 = one(doc, 'h1').textContent.trim();
    assert.ok(h1);
    const ids = [...doc.querySelectorAll('[id]')].map(i => i.id);
    assert.equal(ids.length, new Set(ids).size);
    const title = one(doc, 'title').textContent;
    const description = one(doc, 'meta[name=description]').content;
    assert.ok(title && description);
    titles.add(title);
    descriptions.add(description);
    assert.equal(one(doc, 'link[rel=canonical]').href, url);
    assert.equal(one(doc, 'meta[name=robots]').content, 'index,follow');
    assert.equal(one(doc, 'meta[property="og:url"]').content, url);
    assert.equal(one(doc, 'meta[property="og:title"]').content, title);
    assert.equal(one(doc, 'meta[property="og:description"]').content, description);
    const alternates = { 'pt-BR': base+'pt/'+slug, en: base+'en/'+slug,
      'x-default': slug ? base+'pt/'+slug : base };
    for (const [key, href] of Object.entries(alternates)) {
      assert.equal(one(doc, 'link[rel=alternate][hreflang="'+key+'"]').href, href);
      assert.ok(pages.has(href), href);
    }
    for (const a of doc.querySelectorAll('a[href]')) {
      const u = new URL(a.href);
      assert.equal(u.protocol, 'https:');
      if (u.origin + '/' !== base || ['/roo/', '/universal-ai/'].includes(u.pathname)) continue;
      const target = pages.get(u.origin + u.pathname);
      assert.ok(target, a.href);
      if (u.hash) assert.ok(target.getElementById(decodeURIComponent(u.hash.slice(1))), a.href);
    }
    for (const item of doc.querySelectorAll('link[rel=stylesheet],link[rel=icon],script[src],meta[property="og:image"]')) {
      const link = new URL(item.src || item.href || item.content);
      assert.ok(link.href.startsWith(base + 'assets/') && existsSync(resolve(root, '.'+link.pathname)), link.href);
    }
    if (url !== base) {
      assert.equal(one(doc, 'nav.language a').href, alternates[lang === 'pt' ? 'en' : 'pt-BR']);
      for (const selector of ['#primary-navigation', '.footnav']) {
        const menu = [...one(doc, selector).querySelectorAll('a')].map(a => a.pathname.slice(4));
        assert.ok(menu.includes('writing/') && menu.includes('projects/'));
        if (!menus.has(selector)) menus.set(selector, menu);
        assert.deepEqual(menu, menus.get(selector));
      }
      for (const a of doc.querySelectorAll('#primary-navigation a')) {
        const state = url === a.href ? 'page' : url.startsWith(a.href) ? 'true' : null;
        assert.equal(a.getAttribute('aria-current'), state, a.href);
      }
    }
    const graph = JSON.parse(one(doc, 'script[type="application/ld+json"]').textContent)['@graph'];
    const localTypes = new Set();
    const localRefs = new Set();
    references(graph);
    references(graph, localTypes, localRefs);
    assert.deepEqual([...localRefs].filter(id => !localTypes.has(id)), [], url);
    const nodes = new Map(graph.map(node => [node['@id'], node]));
    assert.equal(nodes.size, graph.length);
    const page = nodes.get(url+'#webpage');
    assert.equal(page.description, description);
    assert.equal(nodes.get(person).name, 'Ronaldo Lima');
    assert.equal(nodes.get(person).url, base + lang + '/about/');
    assert.equal(nodes.get(person).worksFor?.name, 'MBRAS');
    const role = lang === 'pt' ? 'Head de Marketing e Tecnologia' : 'Head of Marketing and Technology';
    assert.equal(nodes.get(person).jobTitle, role);
    if (!slug) {
      assert.ok(description.includes(role));
      assert.ok(doc.querySelector('main .sub').textContent.includes(role));
    }
    if (slug.startsWith('projects/') && slug !== 'projects/') {
      assert.ok(doc.querySelector('main .sub a[href^="https://github.com/"]'));
    }
    if (slug.startsWith('writing/') && slug !== 'writing/') {
      const article = nodes.get(url+'#article');
      assert.equal(article['@type'], 'Article');
      assert.equal(article.headline, h1);
      assert.equal(article.author['@id'], person);
      assert.equal(article.description, description);
      assert.equal(article.datePublished, one(doc, 'time').dateTime);
      assert.ok(article.dateModified);
      assert.match(article.image, /^https:\/\/limaronaldo\.github\.io\/assets\/social-(pt|en)\.png$/);
      assert.equal(article.inLanguage, language);
      assert.equal(one(doc,'a[rel=author]').href, nodes.get(person).url);
      assert.deepEqual(new Set(article.citation.map(i => i.url)),
        new Set([...doc.querySelectorAll('#sources li a')].map(a => a.href)));
      if (slug === 'writing/roo/') assert.match(description, /salvar a confirmação|save the confirmation/);
    }
  });
}

test('sitemap, unique metadata, structured references and ownership', () => {
  const xml = new JSDOM(read('sitemap.xml'), {contentType:'application/xml'}).window.document;
  const locs = [...xml.querySelectorAll('loc')].map(el => el.textContent);
  assert.equal(read('sitemap.txt'), locs.join('\n') + '\n');
  assert.equal(locs.length, pages.size);
  assert.deepEqual(new Set(locs), new Set(pages.keys()));
  assert.equal(titles.size, pages.size);
  assert.equal(descriptions.size, pages.size);
  assert.deepEqual([...refs].filter(id => !types.has(id)), []);
  const robots = read('robots.txt').split('\n');
  for (const file of ['sitemap.xml', 'universal-ai/sitemap.xml', 'sitemap-universal-ai.xml', 'sitemap.txt']) {
    assert.ok(robots.includes('Sitemap: '+base+file));
  }
  const verification = 'google5433a6695b6ff71e.html';
  assert.equal(read(verification).trim(), 'google-site-verification: '+verification);
});

test('one shared illustration, requested only by desktop CSS', () => {
  for (const lang of ['pt','en']) {
    const hero = one(pages.get(base+lang+'/'), '.signature');
    assert.ok(hero.querySelector('.signature-art'));
    assert.equal(hero.querySelector('svg'), null);
  }
  assert.ok(read('assets/signature.svg').includes('xmlns="http://www.w3.org/2000/svg"'));
  assert.match(read('assets/style.css'), /@media screen and \(min-width:\s*761px\)\s*\{\s*\.signature-art\s*\{[^}]*signature\.svg/);
});

test('each homepage links directly to every article in its language', () => {
  for (const lang of ['en', 'pt']) {
    const home = base + lang + '/';
    const links = new Set([...pages.get(home).querySelectorAll('main a[href]')].map(a => a.href));
    for (const url of pages.keys()) {
      if (url.startsWith(home + 'writing/') && url !== home + 'writing/') {
        assert.ok(links.has(url), 'Missing homepage link to ' + url);
      }
    }
  }
});

test('Universal AI index points to the live source instead of a stale snapshot', () => {
  const doc = new JSDOM(read('sitemap-universal-ai.xml'), {contentType:'application/xml'}).window.document;
  assert.equal(doc.documentElement.namespaceURI, 'http://www.sitemaps.org/schemas/sitemap/0.9');
  assert.equal(one(doc, 'sitemapindex > sitemap > loc').textContent, base + 'universal-ai/sitemap.xml');
});
