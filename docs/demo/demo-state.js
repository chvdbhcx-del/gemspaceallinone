// Demo mode for screenshots: a fake window.__TAURI__ with made-up accounts, so the real rail UI
// (desktop/ui) renders without the app. Nothing here talks to Gem Space.
(function () {
  var state = {
    accounts: [
      { id: 'a1', gem_name: 'Андрей Смирнов', phone: '79990001001', name: 'Продажи', color: '#3aa0ff', proxy: null, pinned: true, unread: 4, attention: false, awake: true, avatar: 'data:image/jpeg;base64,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' },
      { id: 'a2', gem_name: 'Нина', phone: '79990001002', name: 'Поддержка', color: '#26a69a', proxy: 'socks5://demo:secret@10.0.0.5:1080', pinned: false, unread: 12, attention: false, awake: true, avatar: 'data:image/jpeg;base64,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' },
      { id: 'a3', name: 'Опт', color: '#7e57c2', proxy: null, pinned: false, unread: 0, attention: true, awake: true },
      { id: 'a4', name: 'Магазин', color: '#ffa726', proxy: null, pinned: false, unread: 2, attention: false, awake: true, avatar: 'data:image/jpeg;base64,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' },
      { id: 'a5', name: 'Доставка', color: '#ef5350', proxy: null, pinned: false, unread: 0, attention: false, awake: false },
      { id: 'a6', name: 'Анна К.', color: '#ec407a', proxy: null, pinned: false, unread: 0, attention: false, awake: false, avatar: 'data:image/jpeg;base64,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' },
      { id: 'a7', name: 'Склад', color: '#66bb6a', proxy: null, pinned: false, unread: 1, attention: false, awake: true },
    ],
    active: 'a1',
    settings: { sleep_enabled: true, max_awake: 8, notifications: true, notify_preview: true, close_to_tray: true, ui_scale: 100, bc_limit: 50, bc_pause_min: 25, bc_pause_max: 70, bc_warned: false },
    total_unread: 19,
    feed: (function () {
      // one clock with the chat list below: its newest chat is 12:42 today, the feed counts back from it
      var t = new Date().setHours(12, 42, 0, 0);
      var m = function (min) { return t - min * 60000; };
      return [
        { key: 9, account: 'a2', title: 'Денис Карпов', body: 'Добрый вечер! Когда будет возврат по заказу 2231?', time: m(0) },
        { key: 8, account: 'a1', title: 'Ирина Морозова', body: 'Счёт получила, оплачу сегодня 👍', time: m(1) },
        { key: 7, account: 'a3', title: 'Опт: заявки', body: 'Марк: Нужно 40 коробок к пятнице, успеете?', time: m(2) },
        { key: 6, account: 'a2', title: 'Светлана', body: 'Не приходит код подтверждения, что делать?', time: m(6) },
        { key: 5, account: 'a4', title: 'Ольга', body: 'Спасибо, всё пришло! Оставлю отзыв', time: m(9) },
        { key: 4, account: 'a7', title: 'Склад, смена 2', body: 'Паллеты на утро собраны, ждём машину', time: m(14) },
        { key: 3, account: 'a1', title: 'Кафе «Терраса»', body: 'Можно перенести доставку на среду?', time: m(24) },
        { key: 2, account: 'a2', title: 'Павел', body: 'Фото брака прикрепил, посмотрите', time: m(31) },
      ];
    })(),
    // what each account's page shows in its chat list ("Все чаты")
    chats: {
      a1: [
        { name: 'Ирина Морозова', time: '12:41', preview: 'Счёт получила, оплачу сегодня 👍', unread: 2, avatar: '' },
        { name: 'Кафе «Терраса»', time: '12:18', preview: 'Можно перенести доставку на среду?', unread: 1, avatar: '' },
        { name: 'Лиза', time: 'Вчера', preview: 'Хорошо, договорились', unread: 0, avatar: '' },
        { name: 'Бухгалтерия', time: 'Пн', preview: '📄 Акт сверки за октябрь.pdf', unread: 0, avatar: '' },
      ],
      a2: [
        { name: 'Денис Карпов', time: '12:42', preview: 'Добрый вечер! Когда будет возврат по заказу 2231?', unread: 3, avatar: '' },
        { name: 'Светлана', time: '12:36', preview: 'Не приходит код подтверждения, что делать?', unread: 1, avatar: '' },
        { name: 'Павел', time: '12:11', preview: 'Фото брака прикрепил, посмотрите', unread: 0, avatar: '' },
        { name: 'Gem Space', time: '09:30', preview: 'Новый вход в аккаунт с устройства Windows', unread: 0, avatar: '' },
      ],
      a3: [
        { name: 'Опт: заявки', time: '12:40', preview: 'Марк: Нужно 40 коробок к пятнице, успеете?', unread: 5, avatar: '' },
        { name: 'Марк', time: 'Вчера', preview: 'Скинул прайс на декабрь', unread: 0, avatar: '' },
      ],
      a4: [
        { name: 'Ольга', time: '12:33', preview: 'Спасибо, всё пришло! Оставлю отзыв', unread: 0, avatar: '' },
        { name: 'Сергей Лебедев', time: '11:02', preview: '📷 Фото', unread: 0, avatar: '' },
      ],
      a7: [
        { name: 'Склад, смена 2', time: '12:28', preview: 'Паллеты на утро собраны, ждём машину', unread: 1, avatar: '' },
      ],
    },
    // labels the user put on chats ("Все чаты", right click)
    labels: [{ id: 'l1', name: 'Клиенты', color: '#26a69a' }, { id: 'l2', name: 'Ждут оплату', color: '#ab47bc' }],
    chat_labels: { 'a1|Ирина Морозова': ['l2'], 'a2|Денис Карпов': ['l1'], 'a1|Кафе «Терраса»': ['l1', 'l2'], 'a3|Опт: заявки': ['l1'] },
    // notes, statuses and reminders of chats, and the quick-reply templates (right click on a chat)
    statuses: [{ id: 's-urgent', name: 'Срочно', color: '#e53935' }, { id: 's-open', name: 'Открыт', color: '#1e88e5' }, { id: 's-work', name: 'В работе', color: '#f57c00' }, { id: 's-wait', name: 'Ждёт клиента', color: '#8e24aa' }, { id: 's-done', name: 'Готово', color: '#00a884' }],
    chat_status: { 'a2|Денис Карпов': 's-open', 'a2|Светлана': 's-open', 'a1|Ирина Морозова': 's-wait', 'a2|Павел': 's-wait', 'a4|Ольга': 's-done', 'a1|Лиза': 's-done' },
    notes: { 'a1|Ирина Морозова': 'Оптовик, скидка 10%. Звонить после 15:00.', 'a3|Опт: заявки': 'Марк отвечает за закупки' },
    reminders: (function () { var t = Date.now(); return { 'a2|Павел': t - 5 * 60000, 'a1|Ирина Морозова': new Date(new Date().setHours(24 + 9, 0, 0, 0)).getTime() }; })(),
    templates: [
      { id: 't1', title: 'Приветствие', text: 'Здравствуйте, {имя}! Чем могу помочь?' },
      { id: 't2', title: 'Счёт отправлен', text: '{имя}, счёт отправил. Проверьте, пожалуйста, и напишите, если будут вопросы.' },
      { id: 't3', title: 'Возврат оформлен', text: 'Возврат оформили, деньги придут на карту за 3–5 рабочих дней.' },
      { id: 't4', title: 'Спасибо за заказ', text: 'Спасибо за заказ, {имя}! Как только отправим, пришлю номер для отслеживания.' },
    ],
    version: '0.1.0',
  };
  var view = /[?&]view=(list|grid)/.exec(location.search);
  if (view) state.settings.rail_view = view[1];
  // ?many: 34 accounts, for the «Сетка» view that fits about that many without scrolling
  if (/[?&]many/.test(location.search)) {
    var more = [['Валентина', '#ec407a'], ['Алексей М.', '#3aa0ff'], ['Александр', '#7e57c2'], ['Mark O.', '#26a69a'], ['Мариночка', '#ef5350'], ['Алтайская', '#ffa726'],
      ['Aleksandra', '#5c6bc0'], ['Константин', '#66bb6a'], ['Дмитрий', '#8d6e63'], ['Екатерина', '#ab47bc'], ['Игорь Б.', '#29b6f6'], ['Ольга В.', '#ff7043'],
      ['Павел', '#5c6bc0'], ['Светлана', '#26a69a'], ['Татьяна', '#ec407a'], ['Юлия', '#ffa726'], ['Роман', '#3aa0ff'], ['Ксения', '#ab47bc'], ['Никита', '#66bb6a'],
      ['Елена П.', '#8d6e63'], ['Сергей', '#29b6f6'], ['Виктория', '#ec407a'], ['Артём', '#7e57c2'], ['Наталья', '#26a69a'], ['Олег', '#ff7043'], ['Мария С.', '#5c6bc0'], ['Bot Market', '#ef5350']];
    var pics = state.accounts.filter(function (x) { return x.avatar; }).map(function (x) { return x.avatar; });
    var unread = { 1: 3, 4: 1, 9: 7, 13: 2, 17: 5, 22: 1 };
    more.forEach(function (m, i) {
      state.accounts.push({ id: 'm' + i, name: m[0], color: m[1], proxy: null, pinned: false, unread: unread[i] || 0, attention: i === 11,
        awake: i < 10 || !!unread[i], avatar: i % 4 === 0 ? pics[(i / 4) % pics.length] : '' });
    });
  }
  if (/[?&](personal|menu)/.test(location.search)) state.accounts[0].personal_only = true;
  if (/[?&]empty/.test(location.search)) { state.accounts = []; state.active = null; state.feed = []; state.chats = {}; state.total_unread = 0; }
  const tab = /[?&](chats|feed)/.exec(location.search);
  if (tab) {
    try { localStorage.setItem('gs-feed-tab', tab[1] === 'feed' ? 'new' : 'all'); } catch (e) {}
    addEventListener('load', () => setTimeout(() => document.querySelector('#feed') && document.querySelector('#feed').click(), 50));
  }
  // «Чаты», «Ждут повтора» and «Журнал» of «Автоответы» and «Автоповтор»
  var ago = function (min) { return Date.now() - min * 60000; };
  var autoLog = {
    auto: [
      { at: ago(12), what: 'ai', account: 'a1', chat: 'Ирина Морозова', text: 'Доставка по городу 300 ₽, от 5000 ₽ бесплатно. Оформить заказ?' },
      { at: ago(34), what: 'hand', account: 'a2', chat: 'Денис Карпов', text: 'Передал ваш вопрос менеджеру, он ответит в рабочее время.' },
      { at: ago(660), what: 'plain', account: 'a2', chat: 'Светлана', text: 'Здравствуйте! Спасибо за сообщение. Менеджер ответит вам после 09:00.' },
      { at: ago(700), what: 'plain', account: 'a4', chat: 'Ольга', text: 'Здравствуйте! Спасибо за сообщение. Менеджер ответит вам после 09:00.' },
    ],
    repeat: [
      { at: ago(95), what: 'repeat', account: 'a1', chat: 'Лиза', text: 'Здравствуйте! Напомню о своём сообщении выше 🙂' },
      { at: ago(240), what: 'repeat_off', account: 'a2', chat: 'Светлана', text: 'Клиент ответил' },
    ],
    quiet: [{ account: 'a2', chat: 'Денис Карпов', text: '', until: Date.now() + 41400000, at: 0 }],
    waiting: [
      { account: 'a2', chat: 'Павел', text: 'Здравствуйте, Павел! Поступила новая партия, прислать прайс?', at: ago(1300), until: Date.now() + 140 * 60000 },
      { account: 'a4', chat: 'Ольга', text: 'Здравствуйте, Ольга! Поступила новая партия, прислать прайс?', at: ago(400), until: Date.now() + 1040 * 60000 },
    ],
    ai_sent: { a1: 6, a2: 3 }, repeat_sent: { a1: 1 },
  };
  var listeners = [];
  window.__TAURI__ = {
    core: {
      invoke: function (cmd, args) {
        if (cmd === 'get_state') return Promise.resolve(state);
        // ?noserver: the proxy opens Gem Space's page but not its server (desktop/src/relay.rs Fail::NoServer)
        if (cmd === 'check_proxy' && /[?&]noserver/.test(location.search)) return new Promise(function (ok, no) { setTimeout(function () { no('Прокси открывает страницу Gem Space, но не пускает к его серверу gemim.gemspace.com: вход будет, а после входа страница останется пустой. Нужен другой прокси'); }, 300); });
        // the demo's broadcast "sends" after a moment; a chat named Павел fails, to show an error row
        if (cmd === 'broadcast_send') return new Promise(function (ok, no) { setTimeout(function () { args.name === 'Павел' ? no('В поле уже есть черновик, чат пропущен') : ok(1); }, 600); });
        if (cmd === 'ai_get') return Promise.resolve({ has_key: true, away: [0, 2, 5, 10, 30], pauses: [2, 5, 10, 20, 30],
          providers: [{ id: 'gemini', title: 'Google Gemini', default_model: 'gemini-2.5-flash', key_hint: 'Ключ бесплатный: aistudio.google.com' }] });
        if (cmd === 'auto_log') return Promise.resolve(autoLog);
        return Promise.resolve(null);
      },
    },
    event: { listen: function (n, cb) { listeners.push(cb); return Promise.resolve(function () {}); } },
    // the native menu the rail asks for is handed to the demo window (desktop.html ?menu), which draws a replica of it
    menu: { Menu: { new: function (o) {
      var items = ((o && o.items) || []).map(function (it) {
        if (it.item === 'Separator') return { sep: true };
        var icon = it.icon ? 'data:image/png;base64,' + btoa(String.fromCharCode.apply(null, it.icon)) : '';
        var parts = String(it.text).split('\t');
        return { text: parts[0], tick: parts[1] || '', icon: icon, danger: it.id === 'remove' };
      });
      return Promise.resolve({ popup: function () { try { parent.postMessage({ hoviMenu: items }, '*'); } catch (e) {} } });
    } } },
  };
})();
