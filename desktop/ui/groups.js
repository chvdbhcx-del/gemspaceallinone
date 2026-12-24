// «Группы аккаунтов» (groups.rs), as in Hivo WA, Hivo Max and Hivogram: the folder on the rail picks the group whose
// accounts are shown there, in «Все чаты» and in «Входящие»; its card in the settings makes the groups. app.js,
// loaded after this file, asks railAccounts() for the accounts to show and calls paintGroup, groupsCard,
// bindGroupsCard and paintGroups.
const { railAccounts, railGroup, paintGroup, groupItem, groupsCard, bindGroupsCard, paintGroups } = (() => {
  const MAX = 20;
  const all = () => (state.groups && state.groups.list) || [];
  const groupOf = (id) => all().find((g) => g.accounts.includes(id));
  /** The group the rail shows; null = every account. */
  const railGroup = () => all().find((g) => g.id === state.groups.current) || null;
  const railAccounts = () => {
    const g = railGroup();
    return g ? state.accounts.filter((a) => g.accounts.includes(a.id)) : state.accounts;
  };
  const q = (name) => `«${String(name).replace(/«/g, '„').replace(/»/g, '“')}»`;
  // «&» in a native menu marks a hot key
  const menuText = (t) => String(t).replace(/&/g, '&&');

  async function openSettings() {
    if (overlayKind !== 'settings') await openOverlay('settings');
    if (overlayKind !== 'settings') return;
    const b = [...document.querySelectorAll('#set-nav button')].find((x) => x.textContent.trim() === 'Группы аккаунтов');
    if (b) b.click(); else if ($('#set-groups')) $('#set-groups').scrollIntoView({ block: 'start' });
  }

  // ---------- the rail ----------
  let menu = null; // the open native menu stays referenced until it is used, or its click can be lost
  async function groupMenu(e) {
    if (e) e.preventDefault();
    const cur = railGroup();
    const show = (id) => invoke('group_show', { id }).catch(alertErr);
    menu = await Menu.new({ items: [
      { id: 'group-all', text: 'Все аккаунты', checked: !cur, action: () => show('') },
      ...all().map((g) => ({ id: 'group-' + g.id, text: menuText(g.name), checked: g === cur, action: () => show(g.id) })),
      { item: 'Separator' },
      { id: 'group-set', text: 'Настроить группы…', action: () => openSettings().catch(alertErr) },
    ] });
    await menu.popup();
  }
  const tile = document.getElementById('grp'); // `$` is app.js's, not here yet
  tile.onclick = tile.oncontextmenu = groupMenu;

  function paintGroup() {
    const g = railGroup(), b = $('#grp');
    b.hidden = !all().length || !state.accounts.length;
    if (b.hidden) return;
    b.classList.toggle('picked', !!g);
    b.style.setProperty('--c', g ? g.color : '');
    b.querySelector('.lbl').textContent = g ? g.name : 'Группы';
    // what waits unread in the accounts the group leaves out
    const rest = g ? state.accounts.filter((a) => !g.accounts.includes(a.id)).reduce((s, a) => s + (a.unread || 0), 0) : 0;
    b.classList.toggle('rest', rest > 0);
    b.title = g ? `Группа ${q(g.name)}: показаны только её аккаунты${rest ? `\nНепрочитанных в остальных: ${rest}` : ''}` : 'Группы аккаунтов: что показывать на полосе';
    b.setAttribute('aria-label', b.title.replace('\n', '. '));
  }

  /** «Группа» of an account, from the menu of its tile: a menu of its own, as every item there has an icon and a
   *  native submenu cannot carry one. */
  async function pickGroup(a) {
    const own = groupOf(a.id);
    const put = (id) => invoke('group_put', { account: a.id, id }).catch(alertErr);
    menu = await Menu.new({ items: [
      { id: 'put-none', text: 'Без группы', checked: !own, action: () => put('') },
      ...all().map((g) => ({ id: 'put-' + g.id, text: menuText(g.name), checked: g === own, action: () => put(g.id) })),
      { item: 'Separator' },
      { id: 'put-set', text: 'Настроить группы…', action: () => openSettings().catch(alertErr) },
    ] });
    await menu.popup();
  }
  const groupItem = (a) => {
    const own = groupOf(a.id);
    return { id: 'group', text: own ? `Группа: ${menuText(own.name)}` : 'Группа…', action: () => (all().length ? pickGroup(a) : openSettings()).catch(alertErr) };
  };

  // ---------- the settings ----------
  let list = [];
  let drawn = '';
  const save = () => { drawn = JSON.stringify(list); invoke('groups_set', { list }).catch(alertErr); };
  const by = (id) => list.find((g) => g.id === id);

  const groupsCard = () => `<div class="set-label" id="set-groups">Группы аккаунтов</div>
      <div class="af-card set-card" id="s-groups">
        <p class="set-note">Например «Работа» и «Личное». На полосе появится кнопка «Группы»: выбранная группа оставляет на полосе, во «Входящих» и во «Всех чатах» только свои аккаунты. Остальные продолжают работать.</p>
        <div id="s-gr-list" role="list" aria-label="Группы аккаунтов"></div>
        <p class="gr-none" id="s-gr-none">Групп пока нет.</p>
        <button type="button" class="link-btn acc-add" id="s-gr-add">${icon(PLUS_PATH)}Добавить группу</button>
      </div>`;

  const sw = (k, on, title, text) => `<label class="set-row gr-sw"><span class="af-txt"><b>${title}</b>${text ? `<small>${nb(text)}</small>` : ''}</span><input type="checkbox" data-g="${k}"${on ? ' checked' : ''}><span class="switch"></span></label>`;
  const rowHtml = (g, i) => `<div class="gr" role="listitem" data-id="${esc(g.id)}" style="--c:${esc(g.color)}">
      <div class="gr-head"><label class="gr-dot" title="Изменить цвет"><input type="color" value="${esc(g.color.toLowerCase())}" aria-label="Цвет группы ${esc(q(g.name))}"></label>
        <input type="text" class="gr-name" maxlength="32" spellcheck="false" value="${esc(g.name)}" aria-label="Название группы">
        ${list.length > 1 ? `<button type="button" class="sort-mv" data-d="-1" title="Выше" aria-label="Поднять группу ${esc(q(g.name))}"${i ? '' : ' disabled'}>${icon(UP_PATH)}</button>
        <button type="button" class="sort-mv" data-d="1" title="Ниже" aria-label="Опустить группу ${esc(q(g.name))}"${i < list.length - 1 ? '' : ' disabled'}>${icon(DOWN_PATH)}</button>` : ''}
        <button type="button" class="link-btn gr-rm">Удалить</button></div>
      <div class="chips" role="group" aria-label="Аккаунты группы ${esc(q(g.name))}">${state.accounts.map((a) => {
        const on = g.accounts.includes(a.id), other = !on && list.find((x) => x.accounts.includes(a.id));
        return `<button type="button" class="chip${on ? ' on' : ''}${other ? ' else' : ''}" data-a="${esc(a.id)}" aria-pressed="${on}"${other ? ` title="Сейчас в группе ${esc(q(other.name))}"` : ''}><i style="background:${esc(a.color)}"></i>${esc(a.name)}</button>`;
      }).join('')}</div>
      ${sw('notify', g.notify, 'Уведомления')}
      ${g.notify ? sw('quiet', g.quiet, 'Свои тихие часы', g.quiet ? 'Общие тихие часы для этой группы не действуют' : 'Сейчас действуют общие') : ''}
      ${g.notify && g.quiet ? `<div class="night-times gr-times"><label>С <input type="time" data-g="quiet_from" value="${esc(g.quiet_from)}"></label><label>до <input type="time" data-g="quiet_to" value="${esc(g.quiet_to)}"></label></div>` : ''}
    </div>`;

  // redrawn whole: what had the keyboard gets it back
  function draw() {
    const box = $('#s-gr-list');
    if (!box) return;
    const f = box.contains(document.activeElement) ? document.activeElement : null;
    const at = f && [f.closest('.gr').dataset.id, f.dataset.a ? `[data-a="${CSS.escape(f.dataset.a)}"]` : f.dataset.g ? `[data-g="${f.dataset.g}"]` : f.dataset.d ? `[data-d="${f.dataset.d}"]` : f.classList.contains('gr-name') ? '.gr-name' : ''];
    box.innerHTML = list.map(rowHtml).join('');
    box.querySelectorAll('.gr-rm').forEach((b) => confirmClick(b, () => {
      const id = b.closest('.gr').dataset.id;
      list = list.filter((g) => g.id !== id);
      draw(); save();
      $('#s-gr-add').focus({ preventScroll: true });
    }));
    $('#s-gr-add').disabled = list.length >= MAX;
    $('#s-gr-none').hidden = list.length > 0;
    if (at && at[1]) {
      const row = box.querySelector(`.gr[data-id="${CSS.escape(at[0])}"]`);
      const el = row && row.querySelector(at[1]);
      if (el) (el.disabled ? row.querySelector('.gr-name') : el).focus({ preventScroll: true });
    }
  }

  /** The card follows a change made elsewhere (the menu of a tile, a backup), not while a name is being typed. */
  function paintGroups() {
    if (!$('#s-gr-list')) { drawn = ''; return; }
    const now = JSON.stringify(all());
    if (now === drawn || $('#s-gr-list').contains(document.activeElement)) return;
    list = JSON.parse(now);
    drawn = now;
    draw();
  }

  function bindGroupsCard() {
    list = JSON.parse(JSON.stringify(all()));
    drawn = JSON.stringify(list);
    draw();
    $('#s-gr-add').onclick = () => {
      let n = list.length + 1;
      while (list.some((g) => g.name === 'Группа ' + n)) n += 1;
      const used = list.map((g) => g.color.toLowerCase());
      const id = 'g' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
      list.push({ id, name: 'Группа ' + n, color: COLORS.find((c) => !used.includes(c)) || COLORS[0], accounts: [], notify: true, quiet: false, quiet_from: '22:00', quiet_to: '08:00' });
      draw(); save();
      const name = $(`#s-gr-list .gr[data-id="${id}"] .gr-name`);
      name.focus(); name.select();
    };
    const box = $('#s-gr-list');
    box.addEventListener('change', (e) => {
      const g = by(e.target.closest('.gr').dataset.id);
      if (!g) return;
      const t = e.target;
      if (t.type === 'color') g.color = t.value;
      else if (t.classList.contains('gr-name')) { if (t.value.trim()) g.name = t.value.trim(); }
      else if (t.type === 'checkbox') g[t.dataset.g] = t.checked;
      else if (t.value) g[t.dataset.g] = t.value;
      // on the next task: the click that took the keyboard from the name still finds its button
      setTimeout(() => { draw(); save(); });
    });
    box.addEventListener('keydown', (e) => { if (e.key === 'Enter' && e.target.classList.contains('gr-name')) { e.preventDefault(); e.target.blur(); } });
    box.addEventListener('click', (e) => {
      const b = e.target.closest('[data-a], .sort-mv');
      const g = b && by(b.closest('.gr').dataset.id);
      if (!g) return;
      if (b.dataset.a) {
        const inside = g.accounts.includes(b.dataset.a);
        list.forEach((x) => { x.accounts = x.accounts.filter((y) => y !== b.dataset.a); });
        if (!inside) g.accounts.push(b.dataset.a);
      } else {
        const i = list.indexOf(g), j = i + Number(b.dataset.d);
        if (j < 0 || j >= list.length) return;
        [list[i], list[j]] = [list[j], list[i]];
      }
      draw(); save();
    });
  }

  return { railAccounts, railGroup, paintGroup, groupItem, groupsCard, bindGroupsCard, paintGroups };
})();
