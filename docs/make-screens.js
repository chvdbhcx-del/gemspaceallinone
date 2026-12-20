// README screenshots in demo mode, the way Hivogram's are made: the real rail UI (desktop/ui) fed with
// made-up accounts (docs/demo/demo-state.js), a made-up chat where the app shows web.gemspace.com,
// and a replica of the Android account strip. One dark theme; desktop 1440×900 @2x, phone 390×844 @3x.
//   node docs/make-screens.js [d1,…,d14,d17,d18,a1,a2,a3,a4,a5,a6,a7,a8]      (Playwright with Chromium)
//   python3 docs/make-grids.py                                   (Pillow) builds the captioned grids
const fs = require('fs');
const path = require('path');
const { chromium } = require('playwright');

const root = path.resolve(__dirname, '..');
const url = (f) => 'file://' + path.join(root, f);
const O = path.join(root, 'docs/screens');
fs.mkdirSync(O, { recursive: true });
const D = { viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2 };
const P = { viewport: { width: 390, height: 844 }, deviceScaleFactor: 3, isMobile: true, hasTouch: true };
const only = (process.argv[2] || '').split(',').filter(Boolean);
const run = (k) => !only.length || only.includes(k);

async function shot(browser, key, file, opts, page, before) {
  if (!run(key)) return;
  const ctx = await browser.newContext({ ...opts, colorScheme: 'dark', locale: 'ru-RU' });
  await ctx.addInitScript({ path: path.join(root, 'docs/demo/demo-state.js') });
  const p = await ctx.newPage();
  await p.goto(url(page));
  await p.evaluate(() => document.fonts.ready);
  await p.waitForTimeout(700);
  if (before) await before(p);
  await p.waitForTimeout(700); // overlay and tile animations settle
  await p.screenshot({ path: path.join(O, file + '.png') });
  console.log('saved', file);
  await ctx.close();
}

(async () => {
  const b = await chromium.launch();
  const rail = 'desktop/ui/index.html';
  await shot(b, 'd1', 'desktop-main', D, 'docs/demo/desktop.html');
  await shot(b, 'd2', 'desktop-add', D, rail, async (p) => {
    await p.click('#add'); await p.waitForTimeout(400);
    await p.fill('#f-name', 'Розница'); await p.click('.swatch[data-c="#ffa726"]');
    await p.click('.af-more summary'); await p.waitForTimeout(300);
    await p.fill('#f-proxy', 'socks5://185.10.20.30:1080'); await p.locator('#f-name').focus();
    await p.waitForTimeout(700);
  });
  await shot(b, 'd3', 'desktop-menu', D, 'docs/demo/desktop.html?menu', async (p) => {
    await p.waitForTimeout(300);
    await p.frameLocator('#rail').locator('[data-id="a1"]').first().dispatchEvent('contextmenu'); // the rail builds the menu
    await p.waitForSelector('#menu div');
  });
  await shot(b, 'd4', 'desktop-notify', D, 'docs/demo/desktop.html?toast');
  await shot(b, 'd5', 'desktop-settings', D, rail, async (p) => { await p.click('#gear'); await p.waitForTimeout(500); await p.evaluate(() => { const o = document.querySelector('#overlay'); o.scrollTop = 260; }); });
  await shot(b, 'd6', 'desktop-feed', D, 'docs/demo/desktop.html?feed', async (p) => {
    await p.waitForTimeout(500);
    await p.frameLocator('#rail').locator('#inbox').click(); // «Входящие» = the list on its «Лента» tab
  });
  await shot(b, 'd8', 'desktop-chats', D, 'docs/demo/desktop.html?chats', async (p) => {
    await p.waitForTimeout(500);
    await p.frameLocator('#rail').locator('.gs-row[data-n="Ирина Морозова"]').click(); // the chat open on the right
  });
  await shot(b, 'd9', 'desktop-templates', D, 'docs/demo/desktop.html?chats', async (p) => {
    await p.waitForTimeout(500);
    await p.frameLocator('#rail').locator('.gs-row[data-n="Ирина Морозова"]').click();
    await p.evaluate(() => { const r = document.querySelector('#rail'); r.style.width = '100%'; r.nextElementSibling.style.display = 'none'; });
    await p.frameLocator('#rail').locator('body').evaluate(() => openOverlay('templates'));
  });
  await shot(b, 'd7', 'desktop-welcome', D, rail + '?empty');
  await shot(b, 'd10', 'desktop-folders', D, 'docs/demo/desktop.html?folders');
  await shot(b, 'd11', 'desktop-leave', D, 'docs/demo/desktop.html?leave');
  await shot(b, 'd12', 'desktop-list', D, 'docs/demo/desktop.html?view=list');
  await shot(b, 'd13', 'desktop-grid', D, 'docs/demo/desktop.html?view=grid');
  await shot(b, 'd14', 'desktop-proxy', D, rail + '?noserver', async (p) => {
    await p.click('#add'); await p.waitForTimeout(400);
    await p.fill('#f-name', 'Розница'); await p.click('.swatch[data-c="#ffa726"]');
    await p.click('.af-more summary'); await p.waitForTimeout(300);
    await p.fill('#f-proxy', 'socks5://185.10.20.30:1080');
    await p.click('#f-ok'); await p.waitForTimeout(900);
  });
  // the family rail modules (Входящие = desktop-feed, Все чаты = desktop-chats above): Рассылка, Автоответы
  for (const [k, f, id] of [['d17', 'desktop-broadcast', 'bcast'], ['d18', 'desktop-autoreply', 'autoreply']]) {
    await shot(b, k, f, D, 'docs/demo/desktop.html', async (p) => {
      await p.waitForTimeout(300);
      // the app widens the rail webview over the page when a panel opens; the demo does it by hand
      await p.evaluate(() => { const r = document.querySelector('#rail'); r.style.width = '100%'; r.nextElementSibling.style.display = 'none'; });
      await p.frameLocator('#rail').locator('#' + id).click();
      await p.waitForTimeout(600);
    });
  }
  await shot(b, 'a1', 'android-main', P, 'docs/demo/phone.html');
  await shot(b, 'a2', 'android-add', P, 'docs/demo/phone.html?dialog');
  await shot(b, 'a3', 'android-menu', P, 'docs/demo/phone.html?menu');
  await shot(b, 'a5', 'android-feed', P, 'docs/demo/phone.html?feed');
  await shot(b, 'a8', 'android-chats', P, 'docs/demo/phone.html?chats');
  await shot(b, 'a6', 'android-welcome', P, 'docs/demo/phone.html?empty');
  await shot(b, 'a7', 'android-settings', P, 'docs/demo/phone.html?settings&scroll');
  await shot(b, 'a4', 'android-notify', P, 'docs/demo/phone.html?shade');
  await b.close();
})();
