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
    assert.equal(search('MPS gestalt', 'merged').length, 1);
    assert.deepEqual(search('xyz-not-a-result'), []);
    assert.match(doc.querySelector('[role=status]').textContent, /^0 /);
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
