// «По номерам» of «Рассылка»: the list of phone numbers, whether each has a Gem Space account, and who was
// written to already. Used by the Windows rail and, copied by web/build.mjs, by the iPhone site; Android has the
// same rules in Numbers.kt. The page asks Gem Space (shared/forward.js, __hoviPhone), here one number at a time
// with pauses. A number's chat has the name "tel:<digits>#<Gem Space user id>#<name>" in a broadcast.
'use strict';
(function () {
  var MAX = 1000, SENT_MAX = 20000;
  // pace of the check: seconds between two numbers, and a longer break after every few
  var GAP_MIN = 4, GAP_MAX = 8, REST_EVERY = 25, REST_MIN = 60, REST_MAX = 120;

  /** Digits with the country code; Russian numbers written any usual way, other countries with a leading +. */
  function normal(raw) {
    var d = String(raw).replace(/\D/g, ''), plus = /^\s*\+/.test(raw);
    if (d.length === 11 && d[0] === '7') return d;
    if (!plus && d.length === 11 && d[0] === '8') return '7' + d.slice(1);
    if (!plus && d.length === 10 && d[0] === '9') return '7' + d;
    return plus && d.length >= 8 && d.length <= 15 ? d : '';
  }
  function pretty(p) {
    var m = /^7(\d{3})(\d{3})(\d{2})(\d{2})$/.exec(p);
    return m ? '+7 ' + m[1] + ' ' + m[2] + '-' + m[3] + '-' + m[4] : '+' + p;
  }
  function clean(n) { return String(n || '').replace(/[#|\s]+/g, ' ').trim().slice(0, 60); }
  /** One person per line: a number and, optionally, a name, split by ; , or tab, or the name simply after the number. */
  function parse(text) {
    var out = [], bad = [];
    String(text).split(/\r\n?|\n/).forEach(function (line) {
      line = line.replace(/^\ufeff/, '').trim();
      if (!line) return;
      var parts = line.split(/[\t;,]/).map(function (x) { return x.trim().replace(/^"+|"+$/g, '').trim(); });
      var at = -1, phone = '', name = '';
      parts.some(function (x, i) {
        var m = /^(\+?[\d\s().-]{8,})(.*)$/.exec(x), p = m && normal(m[1]);
        if (p && !/\d/.test(m[2])) { at = i; phone = p; name = m[2].trim(); }
        return !!phone;
      });
      if (!phone) { if (/\d/.test(line)) bad.push(line.slice(0, 40)); return; }
      parts.forEach(function (x, i) { if (!name && i !== at && x && !/\d/.test(x)) name = x; });
      out.push({ p: phone, n: clean(name) });
    });
    return { people: out, bad: bad };
  }

  var isTel = function (name) { return /^tel:/.test(name); };
  function key(x) { return 'tel:' + x.p + '#' + x.id + '#' + clean(x.n || x.g); }
  /** { p, n } of a broadcast's chat by number, null for any other chat. */
  function read(name) {
    var m = /^tel:(\d+)#[^#]*#(.*)$/.exec(name);
    return m ? { p: m[1], n: m[2] } : null;
  }
  function title(name) { var t = read(name); return t ? (t.n ? t.n + ', ' : '') + pretty(t.p) : name; }
  /** {имя} for somebody whose name is not known goes together with the space before the next sign. */
  function personal(text, name) {
    var t = read(name), first = String(t ? t.n.replace(/^@.*/, '') : name).replace(/[«»"“”]/g, '').trim().split(/\s+/)[0] || '';
    var out = text.replace(/\{имя\}/gi, function () { return first; });
    return first || out === text ? out : out.replace(/ +([,.!?])/g, '$1').replace(/ {2,}/g, ' ').replace(/^[ ,]+/, '');
  }

  /**
   * o.load() / o.save(data): the list between two starts; o.ask(account, phone): a promise of the page's answer;
   * o.changed(): the list or the check moved on; o.may(): why the check may not run now, or ''.
   */
  function create(o) {
    var d = o.load() || {};
    var my = {
      list: Array.isArray(d.list) ? d.list.filter(function (x) { return x && /^\d{8,15}$/.test(x.p); }).slice(0, MAX) : [],
      sent: d.sent && typeof d.sent === 'object' ? d.sent : {},
      accs: Array.isArray(d.accs) ? d.accs : [],
      running: false, now: '', reason: '', until: 0,
    };
    var stop = null, idle = Promise.resolve(), nap = o.nap || function (ms) { return new Promise(function (ok) { my.wake = ok; setTimeout(ok, ms); }); };
    function save() { o.save({ list: my.list, sent: my.sent, accs: my.accs }); }
    function moved() { save(); o.changed(); }
    var count = function (st) { return my.list.filter(function (x) { return x.st === st; }).length; };
    my.count = count;
    my.left = function () { return my.list.filter(function (x) { return !x.st || x.st === 'err'; }).length; };
    /** Those a broadcast may go to now: found, not written to yet, not unticked. */
    my.free = function (x) { return x.st === 'yes' && !my.sent[x.p]; };
    my.picked = function () { return my.list.filter(function (x) { return my.free(x) && !x.off; }); };
    my.add = function (text) {
      var r = parse(text), have = {}, info = { added: 0, dup: 0, over: 0, bad: r.bad };
      my.list.forEach(function (x) { have[x.p] = 1; });
      r.people.forEach(function (x) {
        if (have[x.p]) { info.dup++; return; }
        if (my.list.length >= MAX) { info.over++; return; }
        have[x.p] = 1; info.added++; my.list.push(x);
      });
      if (info.added) moved();
      return info;
    };
    my.clear = function () { my.halt(); my.list = []; my.reason = ''; moved(); };
    my.tick = function (p, on) { my.list.forEach(function (x) { if (p === null || x.p === p) x.off = !on; }); moved(); };
    my.setAccs = function (ids) { my.accs = ids; moved(); };
    my.wrote = function (name) {
      var t = read(name); if (!t) return;
      my.sent[t.p] = Date.now();
      var all = Object.keys(my.sent);
      if (all.length > SENT_MAX) all.sort(function (a, b) { return my.sent[a] - my.sent[b]; }).slice(0, all.length - SENT_MAX).forEach(function (p) { delete my.sent[p]; });
      moved();
    };
    /** The picked numbers as a broadcast's chats, shared out among the accounts in turn. */
    my.items = function (accs) { return my.picked().map(function (x, i) { return { account: accs[i % accs.length], name: key(x) }; }); };
    /** Ends the check; the promise is kept once the number on its way has its answer. */
    my.halt = function () { if (stop) { stop.on = true; if (my.wake) my.wake(); } return idle; };
    my.check = function (account) {
      if (my.running) return idle;
      var why = o.may ? o.may() : '';
      if (why) { my.reason = why; o.changed(); return idle; }
      var run = stop = { on: false }, fails = 0, done = 0;
      my.running = true; my.reason = '';
      my.list.forEach(function (x) { if (x.st === 'err') { delete x.st; delete x.e; } });
      idle = (async function () {
        for (;;) {
          var x = my.list.filter(function (y) { return !y.st; })[0];
          if (!x || run.on) break;
          my.now = x.p; o.changed();
          try {
            var a = await o.ask(account, x.p);
            fails = 0; done++;
            if (a === 'me') { x.st = 'me'; }
            else if (!a) x.st = 'no';
            else {
              var u = JSON.parse(a);
              if (!u || !/^[^#|\s]+$/.test(String(u.id || ''))) throw new Error('непонятный ответ страницы');
              x.st = 'yes'; x.id = String(u.id); x.g = clean(u.name);
              if (u.kept) x.kept = 1;
            }
          } catch (e) {
            var msg = String((e && e.message) || e || 'ошибка');
            x.st = 'err'; x.e = msg.replace(/^[A-Z0-9_]+:\s*/, '').slice(0, 160);
            // Gem Space's own limit or a changed page: asking on would only make it worse
            if (/^E_/.test(msg)) { my.reason = x.e + '. Проверка остановлена.'; run.on = true; }
            else if (++fails >= 3) { my.reason = 'Три ошибки подряд, проверка остановлена: ' + x.e + '.'; run.on = true; }
          }
          my.now = ''; moved();
          if (run.on || !my.list.some(function (y) { return !y.st; })) break;
          var rest = done > 0 && done % REST_EVERY === 0;
          var ms = (rest ? REST_MIN + Math.random() * (REST_MAX - REST_MIN) : GAP_MIN + Math.random() * (GAP_MAX - GAP_MIN)) * 1000;
          my.until = rest ? Date.now() + ms : 0; o.changed();
          await nap(ms);
          my.until = 0;
        }
        my.running = false; my.now = ''; o.changed();
      })();
      return idle;
    };
    my.line = function () {
      if (!my.list.length) return '';
      var s = 'Есть аккаунт: ' + count('yes') + ' · не найдено: ' + count('no') + (count('err') ? ' · ошибок: ' + count('err') : '') + (my.left() - count('err') ? ' · не проверено: ' + (my.left() - count('err')) : '');
      return (my.running ? (my.until ? 'Перерыв до ' + new Date(my.until).toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' }) + '. ' : 'Проверяю… ') : '') + s;
    };
    /** What a row says about its number. */
    my.say = function (x) {
      return my.sent[x.p] ? 'уже писали' : x.p === my.now ? 'проверяю…' : x.st === 'yes' ? 'есть аккаунт' + (x.kept ? ', остался в контактах' : '') : x.st === 'no' ? 'не найден' : x.st === 'me' ? 'ваш номер' : x.st === 'err' ? 'ошибка: ' + x.e : 'не проверен';
    };
    return my;
  }
  /** What the user is told after adding. */
  function told(r) {
    return 'Добавлено: ' + r.added + '.' + (r.dup ? ' Повторы пропущены: ' + r.dup + '.' : '') + (r.over ? ' Не влезли (больше ' + MAX + '): ' + r.over + '.' : '') + (r.bad.length ? ' Не похожи на номер: ' + r.bad.length + ' (например «' + r.bad[0] + '»).' : '');
  }
  /** An answer about one person or the account's new chats, not about the broadcast: that number is skipped. */
  var ONE = /^E_(NEWCHATS|CLOSED)\b/, FULL = /^E_NEWCHATS\b/;
  window.hvNumbers = { create: create, parse: parse, normal: normal, pretty: pretty, isTel: isTel, read: read, title: title, personal: personal, told: told, ONE: ONE, FULL: FULL };
})();
