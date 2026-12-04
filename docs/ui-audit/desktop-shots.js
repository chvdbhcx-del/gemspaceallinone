// UI audit screenshots of the Windows app in demo mode (docs/demo/demo-state.js feeds the real rail UI),
// dark and light, 1440×900 and a small 1024×640 window.
//   node docs/ui-audit/desktop-shots.js <out dir> [filter]     (Playwright with Chromium)
// [filter] = a substring of the shot names to take only some of them, e.g. "settings".
const fs = require('fs');
const path = require('path');
const { chromium } = require('playwright');

const root = path.resolve(__dirname, '../..');
const url = (f) => 'file://' + path.join(root, f);
const OUT = path.resolve(process.argv[2] || 'ui-shots');
const FILTER = process.argv[3] || '';
fs.mkdirSync(OUT, { recursive: true });
const rail = 'desktop/ui/index.html';
const desk = 'docs/demo/desktop.html';
const ov = (kind, arg) => async (p) => { await p.evaluate(([k, a]) => openOverlay(k, a && a.acc ? state.accounts[a.acc] : a), [kind, arg]); };
const ovIn = (kind, arg) => async (p) => {
  await p.waitForTimeout(500);
  await p.frameLocator('#rail').locator('body').evaluate((_, [k, a]) => openOverlay(k, a), [kind, arg]);
};
const scroll = (y) => async (p) => { await p.evaluate((y) => { const o = document.querySelector('#overlay'); if (o) o.scrollTop = y; const s = document.querySelector('.sheet'); if (s) s.scrollTop = y; }, y); };
const SHOTS = [
  ['main', desk],
  ['welcome', rail + '?empty'],
  ['add', rail, ov('add')],
  ['add-more', rail, async (p) => { await ov('add')(p); await p.waitForTimeout(300); await p.click('.af-more summary').catch(() => {}); }],
  ['edit', rail, ov('edit', { acc: 1 })],
  ['remove', rail, ov('remove', { acc: 1 })],
  ['settings', rail, ov('settings')],
  ['settings-2', rail, async (p) => { await ov('settings')(p); await p.waitForTimeout(400); await scroll(700)(p); }],
  ['settings-3', rail, async (p) => { await ov('settings')(p); await p.waitForTimeout(400); await scroll(1400)(p); }],
  ['settings-4', rail, async (p) => { await ov('settings')(p); await p.waitForTimeout(400); await scroll(9999)(p); }],
  ['update', rail, ov('update')],
  ['chats', desk + '?chats', async (p) => { await p.waitForTimeout(500); await p.frameLocator('#rail').locator('.gs-row[data-n="Ирина Морозова"]').click(); }],
  ['feed', desk + '?feed'],
  ['chats-search', desk + '?chats', async (p) => { await p.waitForTimeout(500); await p.frameLocator('#rail').locator('#p-q').fill('ка'); }],
  ['broadcast', desk + '?chats', ovIn('broadcast')],
  ['templates', desk + '?chats', ovIn('templates')],
  ['template', desk + '?chats', ovIn('template', {})],
  ['label', desk + '?chats', ovIn('label', { key: 'a1|Ирина Морозова' })],
  ['status', desk + '?chats', ovIn('status', { key: 'a1|Ирина Морозова' })],
  ['remind', desk + '?chats', ovIn('remind', { key: 'a1|Ирина Морозова', account: 'a1', name: 'Ирина Морозова' })],
  ['note', desk + '?chats', ovIn('note', { key: 'a1|Ирина Морозова', account: 'a1', name: 'Ирина Морозова' })],
  ['notice', rail, ov('notice', { title: 'Шаблон не вставлен', text: 'Откройте чат, в который вставить шаблон.' })],
];
const SIZES = [['', { width: 1440, height: 900 }], ['small-', { width: 1024, height: 640 }]];

(async () => {
  const b = await chromium.launch();
  for (const theme of ['dark', 'light']) {
    for (const [pre, viewport] of SIZES) {
      for (const [name, page, before] of SHOTS) {
        const file = `${theme}-${pre}${name}`;
        if (FILTER && !file.includes(FILTER)) continue;
        if (pre && !['main', 'chats', 'settings', 'add', 'broadcast', 'templates', 'welcome'].includes(name)) continue;
        const ctx = await b.newContext({ viewport, deviceScaleFactor: 1, colorScheme: theme, locale: 'ru-RU' });
        await ctx.addInitScript({ path: path.join(root, 'docs/demo/demo-state.js') });
        const p = await ctx.newPage();
        const errors = [];
        p.on('pageerror', (e) => errors.push(e.message));
        await p.goto(url(page));
        await p.evaluate(() => document.fonts.ready);
        await p.waitForTimeout(600);
        try { if (before) await before(p); } catch (e) { errors.push('setup: ' + e.message); }
        await p.waitForTimeout(700);
        await p.screenshot({ path: path.join(OUT, file + '.png') });
        console.log('saved', file, errors.length ? 'ERRORS: ' + errors.join(' | ') : '');
        await ctx.close();
      }
    }
  }
  await b.close();
})();
