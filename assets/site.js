(() => {
  'use strict';
  const menu = document.querySelector('.menu-toggle');
  const nav = document.getElementById('primary-navigation');
  if (menu && nav) {
    const mobile = window.matchMedia('(max-width: 760px)');
    function setMenu(open) {
      menu.setAttribute('aria-expanded', String(open));
      nav.hidden = mobile.matches && !open;
    }
    function adapt() {
      menu.hidden = !mobile.matches;
      setMenu(!mobile.matches);
    }
    menu.addEventListener('click', () => setMenu(menu.getAttribute('aria-expanded') !== 'true'));
    document.addEventListener('keydown', (event) => {
      if (event.key === 'Escape' && mobile.matches && menu.getAttribute('aria-expanded') === 'true') {
        setMenu(false); menu.focus();
      }
    });
    mobile.addEventListener('change', adapt);
    adapt();
  }
  for (const form of document.querySelectorAll('[data-filter]')) {
    const select = form.querySelector('select');
    const target = document.getElementById(form.dataset.filter);
    const status = form.querySelector('[role="status"]');
    const search = form.querySelector('input[type="search"]');
    const normalize = value => value.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
    if (!select || !target || !status) continue;
    if (search) search.autocomplete = 'on';
    const cards = [...target.querySelectorAll('[data-category]')].map(card => {
      const text = normalize(card.innerText);
      return { card, text, words: new Set(text.match(/[\p{L}\p{N}]+/gu)) };
    });
    let lastChoice = select.value;
    let lastSearch = search?.value || '';
    function update() {
      const choice = select.value;
      const terms = normalize(search?.value || '').trim().split(/\s+/).filter(Boolean);
      lastChoice = choice;
      lastSearch = search?.value || '';
      let count = 0;
      for (const { card, text, words } of cards) {
        // Short acronyms must be standalone words (e.g. ROO vs Cloudroom).
        const visible = (choice === 'all' || card.dataset.category === choice)
          && terms.every(term => /^[a-z]{2,3}$/.test(term) ? words.has(term) : text.includes(term));
        card.hidden = !visible;
        if (visible) count++;
      }
      const label = count === 1 ? form.dataset.results.replace(/s$/, '') : form.dataset.results;
      status.textContent = `${count} ${label}`;
    }
    select.addEventListener('change', update);
    search?.addEventListener('input', update);
    window.addEventListener('pagehide', () => {
      const state = history.state || {};
      const filters = state.portfolioFilters || {};
      history.replaceState({ ...state, portfolioFilters: { ...filters, [form.dataset.filter]: { choice: lastChoice, search: lastSearch } } }, '');
    });
    window.addEventListener('pageshow', () => {
      const saved = history.state?.portfolioFilters?.[form.dataset.filter];
      if (saved) {
        select.value = saved.choice;
        if (search) search.value = saved.search;
      }
      update();
    });
    form.hidden = false;
    update();
  }
  for (const button of document.querySelectorAll('[data-print]')) {
    button.hidden = false;
    button.addEventListener('click', () => window.print());
  }
})();
