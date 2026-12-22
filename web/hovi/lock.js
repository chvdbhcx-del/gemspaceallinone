// Hivo Space для iPhone: «Блокировка» — пароль на всё приложение, как в Windows и Android (lock.rs, Lock.kt).
// Подключается первым: с паролем экран закрыт раньше, чем что-то нарисуется. В localStorage («hovi-lock») лежат
// соль и хеш PBKDF2-SHA256, самого пароля нет; в резервную копию они не попадают. Аккаунты под замком работают.
// Это замок экрана: данные Gem Space в iPhone он не шифрует.
(function () {
  "use strict";
  var KEY = "hovi-lock", ROUNDS = 310000, MIN = 4, FREE = 5;
  var changed = function () {}; // оболочка перерисует меню и настройки (app.js)
  var AUTO = [[0, "Никогда"], [1, "1 мин"], [5, "5 мин"], [15, "15 мин"], [60, "1 ч"], [240, "4 ч"]];
  var EYE = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12z"/><circle cx="12" cy="12" r="3"/></svg>';
  var EYE_OFF = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 4l16 16"/><path d="M9.9 5.8A9 9 0 0 1 12 5.5c6 0 9.5 6.5 9.5 6.5a17 17 0 0 1-2.9 3.6M6.2 7.6A16 16 0 0 0 2.5 12S6 18.5 12 18.5a9 9 0 0 0 4-.9"/><path d="M10 10a3 3 0 0 0 4 4"/></svg>';

  // ---------- пароль ----------
  var cfg = null;
  try { cfg = JSON.parse(localStorage.getItem(KEY)); } catch (e) {}
  if (!cfg || typeof cfg.hash !== "string" || typeof cfg.salt !== "string") cfg = null;
  var b64 = function (b) { return btoa(String.fromCharCode.apply(null, new Uint8Array(b))); };
  var bytes = function (s) { return Uint8Array.from(atob(s), function (c) { return c.charCodeAt(0); }); };
  function derive(password, salt, rounds) {
    return crypto.subtle.importKey("raw", new TextEncoder().encode(password), "PBKDF2", false, ["deriveBits"]).then(function (k) {
      return crypto.subtle.deriveBits({ name: "PBKDF2", hash: "SHA-256", salt: bytes(salt), iterations: rounds }, k, 256);
    }).then(b64);
  }
  function store(next) {
    if (next) localStorage.setItem(KEY, JSON.stringify(next)); else localStorage.removeItem(KEY);
    cfg = next;
  }
  // пять ошибок без ожидания, дальше 30 с, вдвое дольше до пяти минут; проверки идут по одной
  var failed = 0, until = 0, line = Promise.resolve();
  var left = function () { return Math.max(0, Math.ceil((until - Date.now()) / 1000)); };
  var waitText = function () { return "Слишком много попыток, подождите " + left() + " с"; };
  /** Пусто — пароль верный, иначе что не так. */
  function check(password) {
    var job = line.then(function () {
      if (!cfg) return "";
      if (left()) return waitText();
      return derive(password, cfg.salt, cfg.rounds || ROUNDS).then(function (h) {
        if (h === cfg.hash) { failed = 0; until = 0; return ""; }
        failed++;
        if (failed >= FREE) until = Date.now() + Math.min(30 * Math.pow(2, failed - FREE), 300) * 1000;
        return left() ? waitText() : "Неверный пароль";
      });
    });
    line = job.catch(function () {});
    return job;
  }
  function setPassword(password) {
    var salt = b64(crypto.getRandomValues(new Uint8Array(16)));
    return derive(password, salt, ROUNDS).then(function (hash) { store({ salt: salt, hash: hash, rounds: ROUNDS, auto: cfg ? cfg.auto : 0 }); });
  }

  // ---------- поле пароля ----------
  function field(label, auto) {
    return '<label class="lk-f"><span>' + label + '</span><span class="lk-box"><input type="password" maxlength="128" autocapitalize="off" autocorrect="off" spellcheck="false" autocomplete="' + auto +
      '"><button type="button" class="lk-eye" aria-label="Показать пароль">' + EYE + "</button></span></label>";
  }
  document.addEventListener("click", function (e) {
    var b = e.target.closest && e.target.closest(".lk-eye");
    if (!b) return;
    e.preventDefault();
    var i = b.parentNode.querySelector("input"), open = i.type === "password";
    i.type = open ? "text" : "password";
    b.innerHTML = open ? EYE_OFF : EYE;
    b.setAttribute("aria-label", open ? "Скрыть пароль" : "Показать пароль");
    i.focus();
  });
  function shake(el) {
    if (el.animate && !matchMedia("(prefers-reduced-motion: reduce)").matches) {
      el.animate([{ transform: "none" }, { transform: "translateX(-8px)" }, { transform: "translateX(7px)" }, { transform: "translateX(-4px)" }, { transform: "none" }], { duration: 320 });
    }
  }

  // ---------- экран блокировки ----------
  var screen = null, away = 0;
  function lock() {
    if (!cfg || screen) return;
    if (document.activeElement) document.activeElement.blur();
    document.body.classList.add("locked"); // под замком ничего не нарисовано и не нажимается (style.css)
    screen = document.createElement("form");
    screen.id = "lock";
    screen.setAttribute("aria-label", "Hivo Space заблокирован");
    screen.innerHTML = '<img src="/hovi/icons/icon-180.png" alt=""><h1>Hivo Space заблокирован</h1><p>Введите пароль, чтобы продолжить</p>' + field("Пароль", "current-password") +
      '<p class="lk-note" role="alert"></p><button class="pbtn">Разблокировать</button>';
    var me = screen, input = me.querySelector("input"), note = me.querySelector(".lk-note"), go = me.querySelector(".pbtn"), busy = false, timer = 0;
    var say = function (t, bad) { note.textContent = t; note.classList.toggle("bad", !!bad); input.classList.toggle("bad", !!bad); };
    // ждать осталось: секунды идут, потом можно пробовать снова
    var count = function () {
      clearTimeout(timer);
      go.disabled = left() > 0;
      if (!left()) return say("");
      say(waitText(), true);
      timer = setTimeout(count, 500);
    };
    if (left()) count();
    input.addEventListener("input", function () { if (!left()) say(""); });
    me.addEventListener("submit", function (e) {
      e.preventDefault();
      if (busy || left() || !input.value) return input.focus();
      busy = true;
      go.disabled = true;
      say("Проверяем…");
      check(input.value).catch(function () { return "Не получилось проверить пароль, попробуйте ещё раз"; }).then(function (err) {
        busy = false;
        go.disabled = false;
        input.value = "";
        if (!err) return unlock();
        shake(input);
        say(err, true);
        if (left()) count(); else input.focus();
      });
    });
    document.body.appendChild(me);
  }
  function unlock() {
    if (!screen) return;
    screen.remove();
    screen = null;
    away = 0;
    document.body.classList.remove("locked");
    changed();
  }
  // свёрнутое приложение iPhone может и выгрузить: тогда при новом запуске оно закрыто и так
  document.addEventListener("visibilitychange", function () {
    if (document.hidden) { away = Date.now(); return; }
    if (cfg && cfg.auto && away && Date.now() - away >= cfg.auto * 60000) lock();
    away = 0;
  });
  // открыто давно, но время шло, пока iPhone спал: таймеры стоят, поэтому смотрим при возвращении (выше)
  lock();


  // ---------- «Настройки» → «Блокировка» (лист оболочки, app.js) ----------
  var FORMS = {
    set: ["Задать пароль", "Сохранить", ["fresh", "again"]],
    change: ["Сменить пароль", "Сохранить", ["current", "fresh", "again"]],
    off: ["Выключить блокировку", "Выключить", ["current"]],
  };
  var LABEL = { current: "Текущий пароль", fresh: "Новый пароль", again: "Повторите пароль" };
  /** Лист: `H.sheet` рисует его, `H.close` закрывает, `H.done` говорит, что получилось; `mode` — открытая форма. */
  function lockSheet(H, mode) {
    var head = '<div class="sh-head"><h1>' + (mode ? FORMS[mode][0] : "Блокировка") + '</h1><button class="x" data-act="close" aria-label="Закрыть">✕</button></div>';
    var box;
    if (mode) {
      box = H.sheet(head + '<form class="lk-form">' + FORMS[mode][2].map(function (k) {
        return field(mode === "set" && k === "fresh" ? "Пароль" : LABEL[k], k === "current" ? "current-password" : "new-password").replace("<input ", '<input data-f="' + k + '" ');
      }).join("") + '<p class="lk-note" role="alert"></p><button class="pbtn">' + FORMS[mode][1] + '</button><button type="button" class="gbtn" data-lk="cancel">Отмена</button></form>' +
        (mode === "off" ? "" : '<p class="note lk-hint">Забытый пароль не восстановить: тогда придётся удалить данные этого сайта в настройках Safari и войти в аккаунты заново.</p>'));
      box.querySelector("form").addEventListener("submit", function (e) { e.preventDefault(); send(this); });
      box.querySelector("input").focus();
    } else {
      box = H.sheet(head + (cfg
        ? '<div class="scard"><label class="srow"><div class="st"><b>Автоблокировка</b><small>Через сколько времени в фоне Hivo Space закроется сам</small></div><select class="lk-auto">' + AUTO.map(function (a) {
            return '<option value="' + a[0] + '"' + (a[0] === (cfg.auto || 0) ? " selected" : "") + ">" + a[1] + "</option>";
          }).join("") + '</select></label></div><div class="mgroup"><button class="mi" data-lk="now"><span>Заблокировать сейчас</span></button><button class="mi" data-lk="change"><span>Сменить пароль</span></button>' +
          '<button class="mi red" data-lk="off"><span>Выключить блокировку</span></button></div>'
        : '<div class="mgroup"><button class="mi" data-lk="set"><span>Задать пароль<em>Не короче ' + MIN + ' символов</em></span></button></div>') +
        '<p class="note lk-hint">Hivo Space открывается по паролю: при запуске, после «Заблокировать сейчас» и когда приложение долго свёрнуто. Это замок экрана: данные Gem Space в iPhone он не шифрует.</p>');
      if (cfg) box.querySelector(".lk-auto").addEventListener("change", function () { cfg.auto = Number(this.value); store(cfg); });
    }
    box.addEventListener("click", function (e) {
      var b = e.target.closest("[data-lk]");
      if (!b) return;
      if (b.dataset.lk === "now") { H.close(); lock(); } else lockSheet(H, b.dataset.lk === "cancel" ? "" : b.dataset.lk);
    });
    function send(form) {
      var get = function (k) { var i = form.querySelector('[data-f="' + k + '"]'); return i ? i.value : null; };
      var note = form.querySelector(".lk-note"), go = form.querySelector(".pbtn");
      var fail = function (k, t) {
        var i = form.querySelector('[data-f="' + k + '"]');
        note.textContent = t;
        note.classList.add("bad");
        go.disabled = false;
        shake(i);
        i.focus();
      };
      var fresh = get("fresh"), current = get("current");
      if (fresh !== null && Array.from(fresh).length < MIN) return fail("fresh", "Не короче " + MIN + " символов");
      if (fresh !== null && fresh !== get("again")) return fail("again", "Пароли не совпадают");
      go.disabled = true;
      (current === null ? Promise.resolve("") : check(current)).then(function (err) {
        if (err) return fail("current", err);
        if (mode === "off") store(null);
        return Promise.resolve(mode === "off" ? null : setPassword(fresh)).then(function () {
          changed();
          lockSheet(H, "");
          H.done(mode === "off" ? "Блокировка выключена" : mode === "set" ? "Блокировка включена" : "Пароль изменён");
        });
      }).catch(function () { fail(current === null ? "fresh" : "current", "Не получилось сохранить, попробуйте ещё раз"); });
    }
  }

  window.__hvLock = {
    on: function () { return !!cfg; },
    locked: function () { return !!screen; },
    lock: lock,
    sheet: function (H) { lockSheet(H, ""); },
    onchange: function (f) { changed = f; },
  };
})();
