const assert = require('node:assert/strict');
const { test } = require('node:test');
const { readFileSync } = require('node:fs');
const { resolve } = require('node:path');
const { JSDOM } = require('jsdom');

const read = name => readFileSync(resolve(__dirname, '../..', name), 'utf8');

function load(t, route) {
  const {window} = new JSDOM(read(route + '/index.html'), {
    url: 'https://limaronaldo.github.io/' + route + '/',
    runScripts: 'outside-only',
  });
  t.after(() => window.close());
  const mobile = new window.EventTarget();
  mobile.matches = true;
  window.matchMedia = () => mobile;
  // jsdom doesn't lay out text. Preserve word boundaries between adjacent elements.
  Object.defineProperty(window.HTMLElement.prototype, 'innerText', {
    get() { return [...this.childNodes].map(n => n.innerText ?? n.textContent).join(' '); }
  });
  window.eval(read('assets/site.js'));
  const doc = window.document;
  const box = doc.querySelector('[type=search]');
  const select = doc.querySelector('select');
  function search(query, category = 'all') {
    select.value = category;
    select.dispatchEvent(new window.Event('change'));
    box.value = query;
    box.dispatchEvent(new window.Event('input'));
    return [...doc.querySelectorAll('[data-category]:not([hidden]) h2')].map(h => h.textContent.trim());
  }
  return { doc, window, mobile, search, box, select };
}

const has = (results, name) => results.some(title => title.startsWith(name));

for (const lang of ['pt', 'en']) {
  test(lang + ' · contribution names, acronyms and status', t => {
    const {doc, search} = load(t, lang + '/open-source');
    for (const name of ['ROO', 'Engram']) {
      const results = search(name);
      assert.equal(results.length, 1, name);
      assert.ok(results[0].startsWith(name), results);
      const card = doc.querySelector('[data-category]:not([hidden])');
      assert.ok(card.querySelector('a[href="../projects/' + name.toLowerCase() + '/"]'));
      assert.deepEqual(search(name, 'closed'), []);
    }
    assert.equal(search('cloudroom').length, 1);
    assert.equal(search('Gestalt').length, 2);
    assert.equal(search('gewu-lab').length, 2);
    assert.equal(search('aiconnai/engram').length, 1);
    assert.equal(search('aiconnai/agentshield').length, 1);
    assert.equal(search('affaan-m').length, 1);
    assert.equal(search('MPS gestalt', 'merged').length, 1);
    assert.deepEqual(search('xyz-not-a-result'), []);
    assert.match(doc.querySelector('[role=status]').textContent, /^0 /);
  });

  test(lang + ' · short terms match words and prefixes, not mid-word text', t => {
    const {search} = load(t, lang + '/open-source');
    // Prefix of a word.
    assert.ok(has(search('eng'), 'Engram'), 'eng finds Engram');
    assert.ok(has(search('ENG'), 'Engram'), 'case-insensitive prefix');
    assert.ok(has(search('Engram'), 'Engram'));
    assert.ok(has(search('clo'), 'Cloudroom'), 'clo finds Cloudroom');
    // Whole word acronym must not match the end of Cloudroom.
    const roo = search('ROO');
    assert.ok(has(roo, 'ROO'), 'ROO is found');
    assert.ok(!has(roo, 'Cloudroom'), 'ROO does not match Cloudroom');
    // Mid-word fragments are rejected.
    assert.ok(!has(search('oud'), 'Cloudroom'), 'oud is inside Cloudroom');
    assert.ok(!has(search('ngr'), 'Engram'), 'ngr is inside Engram');
    // Longer terms still use substring matching.
    assert.ok(has(search('loud'), 'Cloudroom'), 'long terms keep substring search');
    // Prefix search still respects category and combined terms.
    assert.deepEqual(search('clo', 'closed').filter(title => title.startsWith('Engram')), []);
    const merged = search('MPS gestalt', 'merged');
    assert.equal(merged.length, 1);
    assert.ok(!has(merged, 'Cloudroom') && !has(merged, 'ROO'));
  });

  test(lang + ' · projects find Engram by prefix and restore filters', t => {
    const {window, doc, search, box, select} = load(t, lang + '/projects');
    assert.ok(has(search('aiconnai/engram'), 'Engram'), 'namespace finds Engram');
    assert.ok(has(search('aiconnai/agentshield'), 'AgentShield'), 'namespace finds AgentShield');
    assert.ok(has(search('eng'), 'Engram'), 'eng finds Engram');
    assert.ok(has(search('Engram'), 'Engram'));
    assert.ok(has(search('eng', 'ai'), 'Engram'));
    window.dispatchEvent(new window.PageTransitionEvent('pagehide'));
    box.value = '';
    select.value = 'all';
    window.dispatchEvent(new window.PageTransitionEvent('pageshow'));
    assert.equal(box.value, 'eng');
    assert.equal(select.value, 'ai');
    assert.ok(has([...doc.querySelectorAll('[data-category]:not([hidden]) h2')].map(h => h.textContent.trim()), 'Engram'));
  });

  test(lang + ' · related site, diacritics and restored filters', t => {
    const {window, doc, search, box, select} = load(t, lang + '/projects');
    assert.deepEqual(search('Universal AI'), ['Universal AI']);
    assert.equal(doc.querySelector('[role=status]').textContent, lang === 'pt' ? '1 resultado' : '1 result');
    assert.deepEqual(search('universal', 'security'), []);
    assert.deepEqual(search('éNgRaM SQLite', 'ai'), ['Engram']);
    window.dispatchEvent(new window.PageTransitionEvent('pagehide'));
    box.value = '';
    select.value = 'all';
    window.dispatchEvent(new window.PageTransitionEvent('pageshow'));
    assert.equal(box.value, 'éNgRaM SQLite');
    assert.equal(select.value, 'ai');
    assert.equal(doc.querySelectorAll('[data-category]:not([hidden])').length, 1);
  });

  test(lang + ' · mobile menu, Escape and desktop navigation', t => {
    const {doc, window, mobile} = load(t, lang);
    const button = doc.querySelector('.menu-toggle');
    const nav = doc.querySelector('#primary-navigation');
    assert.ok(nav.hidden && !button.hidden);
    button.click();
    assert.ok(!nav.hidden);
    nav.querySelector('a').focus();
    doc.dispatchEvent(new window.KeyboardEvent('keydown', {key:'Escape'}));
    assert.ok(nav.hidden && doc.activeElement === button);
    mobile.matches = false;
    mobile.dispatchEvent(new window.Event('change'));
    assert.ok(button.hidden && !nav.hidden);
  });
}
