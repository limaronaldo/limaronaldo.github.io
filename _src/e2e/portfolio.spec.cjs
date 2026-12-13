'use strict';

const { test, expect } = require('@playwright/test');

const LANGS = ['pt', 'en'];
const OTHER = { pt: 'en', en: 'pt' };
const ARTICLES = require('node:fs').readdirSync(require('node:path').join(__dirname, '../pages/pt/writing'))
  .filter(file => file.endsWith('.html') && file !== 'index.html')
  .map(file => file.slice(0, -5));
const SECTIONS = ['about/', 'projects/', 'open-source/', 'research/', 'writing/', 'contact/'];

// Accessible names, matched in both languages.
const PRIMARY_NAV = /principal|primary|main/i;
const LANGUAGE_NAV = /idioma|language/i;
const SKIP_LINK = /ir para o conte[uú]do|skip to/i;
const MENU_BUTTON = /^menu/i;
const ROOT_LINK = { pt: /portugu|\bpt\b/i, en: /english|\ben\b/i };
const SIGNATURE = /\/signature\.svg$/;

// All URLs are relative to BASE_URL (which ends with "/").
const pagesFor = (lang) => [
  `${lang}/`,
  ...SECTIONS.map((section) => `${lang}/${section}`),
  ...ARTICLES.map((slug) => `${lang}/writing/${slug}/`),
];

const primaryNav = (page) => page.getByRole('navigation', { name: PRIMARY_NAV, includeHidden: true });
const languageLinks = (page) => page.getByRole('navigation', { name: LANGUAGE_NAV }).getByRole('link');
const menuToggle = (page) => page.getByRole('button', { name: MENU_BUTTON, includeHidden: true });

function collectErrors(page) {
  const errors = [];
  page.on('pageerror', (error) => errors.push(`pageerror: ${error.message}`));
  page.on('console', (message) => {
    if (message.type() !== 'error') return;
    if (/favicon\.ico/.test(message.location().url || '')) return;
    errors.push(`console: ${message.text()}`);
  });
  return errors;
}

// Pixels of horizontal overflow; must be <= 0.
const horizontalOverflow = (page) =>
  page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);

// Scroll to the bottom and let two frames render, so lazy or late requests start.
async function settle(page) {
  await page.evaluate(async () => {
    window.scrollTo(0, document.documentElement.scrollHeight);
    await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
  });
}

test('[root] language selector offers both sites and has no overflow or script errors', async ({ page }) => {
  const errors = collectErrors(page);
  const response = await page.goto('./');
  expect(response?.status()).toBe(200);
  expect(await horizontalOverflow(page)).toBeLessThanOrEqual(0);

  for (const lang of LANGS) {
    await page.goto('./');
    await page.getByRole('link', { name: ROOT_LINK[lang] }).first().click();
    await expect(page).toHaveURL(new RegExp(`/${lang}/$`));
    await expect(page.locator('html')).toHaveAttribute('lang', new RegExp(`^${lang}`, 'i'));
    await page.goBack();
    await expect(page).not.toHaveURL(new RegExp(`/${lang}/`));
  }
  expect(errors).toEqual([]);
});

for (const lang of LANGS) {
  const other = OTHER[lang];

  test(`[${lang}] pages respond 200 without script errors or horizontal scroll`, async ({ page }) => {
    const errors = collectErrors(page);
    for (const url of pagesFor(lang)) {
      errors.length = 0;
      const response = await page.goto(url);
      expect.soft(response?.status(), `${url} status`).toBe(200);
      expect.soft(await horizontalOverflow(page), `${url} horizontal overflow (px)`).toBeLessThanOrEqual(0);
      expect.soft(errors, `${url} script and console errors`).toEqual([]);
    }
  });

  for (const slug of ARTICLES) {
    test(`[${lang}] language switch keeps article ${slug} and returns`, async ({ page }) => {
      await page.goto(`${lang}/writing/${slug}/`);
      const switcher = languageLinks(page);
      await expect(switcher).toHaveCount(1);
      await expect(switcher).toHaveAttribute('hreflang', new RegExp(`^${other}`, 'i'));
      await switcher.click();
      await expect(page).toHaveURL(new RegExp(`/${other}/writing/${slug}/$`));
      await expect(page.locator('html')).toHaveAttribute('lang', new RegExp(`^${other}`, 'i'));
      await expect(page.getByRole('heading', { level: 1 })).toBeVisible();

      // Switch back with the link, then walk the history.
      await languageLinks(page).click();
      await expect(page).toHaveURL(new RegExp(`/${lang}/writing/${slug}/$`));
      await expect(page.locator('html')).toHaveAttribute('lang', new RegExp(`^${lang}`, 'i'));
      await page.goBack();
      await expect(page).toHaveURL(new RegExp(`/${other}/writing/${slug}/$`));
      await page.goForward();
      await expect(page).toHaveURL(new RegExp(`/${lang}/writing/${slug}/$`));
    });
  }

  test(`[${lang}] skip link moves focus to main and history returns`, async ({ page, browserName }) => {
    await page.goto(`${lang}/projects/`);
    const skip = page.getByRole('link', { name: SKIP_LINK });
    // macOS WebKit uses Option+Tab to include links in keyboard traversal.
    const macWebKit = browserName === 'webkit' && process.platform === 'darwin';
    await page.keyboard.press(macWebKit ? 'Alt+Tab' : 'Tab');
    await expect(skip).toBeFocused();
    await expect(skip).toHaveAttribute('href', '#main');
    await page.keyboard.press('Enter');
    await expect(page).toHaveURL(/#main$/);
    await expect(page.getByRole('main')).toBeFocused();
    await page.goBack();
    await expect(page).not.toHaveURL(/#main/);
  });

  test(`[${lang}] mobile menu opens, Escape closes it and restores focus`, { tag: '@narrow' }, async ({ page }) => {
    await page.goto(`${lang}/projects/`);
    const toggle = menuToggle(page);
    const nav = primaryNav(page);
    await expect(toggle).toBeVisible();
    await expect(toggle).toHaveAttribute('aria-controls', 'primary-navigation');
    await expect(toggle).toHaveAttribute('aria-expanded', 'false');
    await expect(nav).toBeHidden();

    await toggle.click();
    await expect(toggle).toHaveAttribute('aria-expanded', 'true');
    await expect(nav).toBeVisible();
    await expect(nav.getByRole('link')).toHaveCount(SECTIONS.length);

    // Escape while focus is inside the menu.
    await nav.getByRole('link').first().focus();
    await page.keyboard.press('Escape');
    await expect(toggle).toHaveAttribute('aria-expanded', 'false');
    await expect(nav).toBeHidden();
    await expect(toggle).toBeFocused();

    // Keyboard reopen, then Escape while focus is on the toggle.
    await toggle.press('Enter');
    await expect(toggle).toHaveAttribute('aria-expanded', 'true');
    await page.keyboard.press('Escape');
    await expect(toggle).toHaveAttribute('aria-expanded', 'false');
    await expect(toggle).toBeFocused();

    // A menu link navigates, and the new page starts collapsed.
    await toggle.click();
    await nav.getByRole('link').first().click();
    await expect(page).toHaveURL(new RegExp(`/${lang}/${SECTIONS[0]}$`));
    await expect(menuToggle(page)).toHaveAttribute('aria-expanded', 'false');
  });

  test(`[${lang}] navigation is inline and Escape keeps it open`, { tag: '@wide' }, async ({ page }) => {
    await page.goto(`${lang}/projects/`);
    await expect(menuToggle(page)).toBeHidden();
    const nav = primaryNav(page);
    await expect(nav).toBeVisible();
    await expect(nav.getByRole('link')).toHaveCount(SECTIONS.length);
    await expect(languageLinks(page)).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(nav).toBeVisible();
  });

  test(`[${lang}] layout switches between 761px and 760px`, { tag: '@resize' }, async ({ page }) => {
    const height = 800;
    await page.setViewportSize({ width: 761, height });
    await page.goto(`${lang}/projects/`);
    const toggle = menuToggle(page);
    const nav = primaryNav(page);
    await expect(toggle).toBeHidden();
    await expect(nav).toBeVisible();

    await page.setViewportSize({ width: 760, height });
    await expect(toggle).toBeVisible();
    await expect(toggle).toHaveAttribute('aria-expanded', 'false');
    await expect(nav).toBeHidden();

    await toggle.click();
    await expect(nav).toBeVisible();

    await page.setViewportSize({ width: 761, height });
    // CSS can hide the button before the media query change handler runs.
    // Wait for adapt() to finish before crossing the breakpoint again.
    await expect(page.locator('.menu-toggle')).toHaveJSProperty('hidden', true);
    await expect(toggle).toBeHidden();
    await expect(nav).toBeVisible();

    await page.setViewportSize({ width: 760, height });
    await expect(toggle).toBeVisible();
    await expect(toggle).toHaveAttribute('aria-expanded', 'false');
    await expect(nav).toBeHidden();
  });

  test(`[${lang}] filters narrow the list, search works and reset restores it`, async ({ page }) => {
    await page.goto(`${lang}/projects/`);
    const filterbar = page.locator('[data-filter="projects"]');
    await expect(filterbar).toBeVisible(); // visible only after the script ran
    const select = filterbar.getByRole('combobox');
    const search = filterbar.getByRole('searchbox');
    const status = filterbar.getByRole('status');
    const cards = page.locator('#projects [data-category]');
    const shown = page.locator('#projects [data-category]:not([hidden])');

    const total = await cards.count();
    expect(total, 'cards in #projects').toBeGreaterThan(1);
    await expect(shown).toHaveCount(total);
    await expect(status).toHaveText(new RegExp(`^${total}\\s`));

    // Pick a category that really splits the list.
    const values = await select
      .locator('option')
      .evaluateAll((options) => options.map((option) => option.value).filter((value) => value !== 'all'));
    let pick = null;
    for (const value of values) {
      const n = await page.locator(`#projects [data-category="${value}"]`).count();
      if (n > 0 && n < total) { pick = { value, n }; break; }
    }
    expect(pick, 'a category with 0 < cards < total').not.toBeNull();

    await select.selectOption(pick.value);
    await expect(shown).toHaveCount(pick.n);
    await expect(page.locator(`#projects [data-category="${pick.value}"]:not([hidden])`)).toHaveCount(pick.n);
    await expect(page.locator(`#projects [data-category]:not([data-category="${pick.value}"])`).first()).toBeHidden();
    await expect(status).toHaveText(new RegExp(`^${pick.n}\\s`));

    await select.selectOption('all');
    await expect(shown).toHaveCount(total);

    await search.fill('zzzzzz');
    await expect(shown).toHaveCount(0);
    await expect(status).toHaveText(/^0\s/);
    await search.fill('');
    await expect(shown).toHaveCount(total);

    const heading = await cards.first().getByRole('heading').first().innerText();
    const token = heading.match(/\p{L}{4,}/u)?.[0];
    expect(token, 'a 4+ letter word in the first card heading').toBeTruthy();
    await search.fill(token);
    await expect(cards.first()).toBeVisible();
    expect(await shown.count()).toBeLessThanOrEqual(total);
  });

  test(`[${lang}] search matches prefixes without matching ROO inside Cloudroom`, async ({ page }) => {
    await page.goto(`${lang}/open-source/`);
    const search = page.getByRole('searchbox');
    await search.fill('eng');
    await expect(page.locator('#engram')).toBeVisible();
    await search.fill('clo');
    await expect(page.locator('#cloudroom')).toBeVisible();
    await search.fill('ROO');
    await expect(page.locator('#roo')).toBeVisible();
    await expect(page.locator('#cloudroom')).toBeHidden();
    await page.getByRole('combobox').selectOption('merged');
    await search.fill('MPS gestalt');
    await expect(page.locator('#evidence [data-category]:not([hidden])')).toHaveCount(1);
    await expect(page.locator('#gestalt-mps')).toBeVisible();
  });

  test(`[${lang}] filter state survives history back and forward`, async ({ page }) => {
    await page.goto(`${lang}/projects/`);
    const filterbar = page.locator('[data-filter="projects"]');
    await expect(filterbar).toBeVisible();
    const select = filterbar.getByRole('combobox');
    const search = filterbar.getByRole('searchbox');
    const status = filterbar.getByRole('status');
    const cards = page.locator('#projects [data-category]');
    const shown = page.locator('#projects [data-category]:not([hidden])');

    const category = await cards.first().getAttribute('data-category');
    const heading = await cards.first().getByRole('heading').first().innerText();
    const token = heading.match(/\p{L}{4,}/u)?.[0];
    expect(token, 'a 4+ letter word in the first card heading').toBeTruthy();

    await select.selectOption(category);
    await search.fill(token);
    // The filter runs synchronously on input, so these reads are consistent.
    const expectedCount = await shown.count();
    const expectedStatus = (await status.textContent()).trim();
    expect(expectedCount).toBeGreaterThan(0);

    const restored = async () => {
      await expect(filterbar).toBeVisible();
      await expect(select).toHaveValue(category);
      await expect(search).toHaveValue(token);
      await expect(shown).toHaveCount(expectedCount);
      await expect(status).toHaveText(expectedStatus);
    };

    await page.goto(`${lang}/about/`);
    await expect(page).toHaveURL(new RegExp(`/${lang}/about/$`));
    await page.goBack();
    await expect(page).toHaveURL(new RegExp(`/${lang}/projects/$`));
    await restored();

    await page.goForward();
    await expect(page).toHaveURL(new RegExp(`/${lang}/about/$`));
    await page.goBack();
    await expect(page).toHaveURL(new RegExp(`/${lang}/projects/$`));
    await restored();
  });

  test(`[${lang}] expandable details toggle by click and keyboard`, async ({ page }) => {
    let tested = 0;
    for (const url of pagesFor(lang)) {
      await page.goto(url);
      const details = page.locator('details');
      if ((await details.count()) === 0) continue;
      const first = details.first();
      const summary = first.locator(':scope > summary');
      const initial = await first.evaluate((element) => element.open);

      await summary.click();
      await expect(first, `${url} after click`).toHaveJSProperty('open', !initial);
      await summary.focus();
      await page.keyboard.press('Enter');
      await expect(first, `${url} after Enter`).toHaveJSProperty('open', initial);
      tested += 1;
    }
    expect(tested, 'pages exposing <details>').toBeGreaterThan(0);
  });

  test(`[${lang}] fragment deep link scrolls to its target`, async ({ page }) => {
    await page.goto(`${lang}/open-source/#engram`);
    const target = page.locator('#engram');
    await expect(target).toBeVisible();
    await expect(target).toBeInViewport();
  });

  test(`[${lang}] signature.svg is never requested up to 760px`, { tag: '@narrow' }, async ({ page }) => {
    // The default page fixture is a fresh context, so the cache is cold.
    const requested = [];
    page.on('request', (request) => {
      if (SIGNATURE.test(new URL(request.url()).pathname)) requested.push(request.url());
    });
    for (const url of [`${lang}/`, `${lang}/about/`, `${lang}/writing/roo/`]) {
      await page.goto(url);
      await settle(page);
    }
    expect(requested).toEqual([]);
  });

  test(`[${lang}] signature.svg loads with 200 and is visible on desktop`, { tag: '@wide' }, async ({ page }) => {
    const responses = [];
    page.on('response', (response) => {
      if (SIGNATURE.test(new URL(response.url()).pathname)) responses.push(response);
    });
    await page.goto(`${lang}/`);
    const image = page.locator('.signature-art');
    await expect(image).toHaveCSS('background-image', /signature\.svg/);
    await image.scrollIntoViewIfNeeded();
    await expect(image).toBeVisible();
    await expect.poll(() => responses.length, { message: 'signature.svg response' }).toBeGreaterThan(0);
    expect(responses[0].status()).toBe(200);
    expect(responses[0].headers()['content-type']).toMatch(/svg/);
    const box = await image.boundingBox();
    expect(box, 'signature bounding box').not.toBeNull();
    expect(box.width).toBeGreaterThan(0);
    expect(box.height).toBeGreaterThan(0);
  });

  test.describe(`[${lang}] without JavaScript`, () => {
    test.use({ javaScriptEnabled: false });

    test(`[${lang}] texts and main links stay reachable`, async ({ page }) => {
      await page.goto(`${lang}/projects/`);
      await expect(page.getByRole('link', { name: SKIP_LINK })).toHaveAttribute('href', '#main');
      await expect(page.getByRole('heading', { level: 1 })).toBeVisible();

      const nav = primaryNav(page);
      const links = nav.getByRole('link');
      await expect(links).toHaveCount(SECTIONS.length);
      for (const link of await links.all()) await expect(link).toBeVisible();
      await expect(menuToggle(page)).toBeHidden();
      await expect(languageLinks(page)).toBeVisible();

      // The filter bar needs JavaScript, so every card must stay visible.
      await expect(page.locator('[data-filter]').first()).toBeHidden();
      const cards = page.locator('#projects [data-category]');
      const total = await cards.count();
      expect(total, 'cards in #projects').toBeGreaterThan(0);
      await expect(page.locator('#projects [data-category]:not([hidden])')).toHaveCount(total);
      await expect(cards.first()).toBeVisible();

      await links.first().click();
      await expect(page).toHaveURL(new RegExp(`/${lang}/${SECTIONS[0]}$`));
      await expect(page.getByRole('heading', { level: 1 })).toBeVisible();

      await page.goto(`${lang}/writing/roo/`);
      await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
      await expect(page.getByRole('main').locator('p').first()).toBeVisible();
      await languageLinks(page).click();
      await expect(page).toHaveURL(new RegExp(`/${other}/writing/roo/$`));
    });
  });
}
