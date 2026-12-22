// Hivo Space для iPhone: «Группы аккаунтов» — как в версиях для Windows и Android (groups.rs, Groups.kt) и в
// Hivo WA и Hivo Max. Выбранная группа оставляет в полосе, во «Входящих» и во «Всех чатах» только свои аккаунты,
// остальные работают дальше. У группы можно выключить уведомления или дать ей тихие часы вместо общих.
// Аккаунт — не больше чем в одной группе. Хранится в S.groups оболочки (app.js):
// { list: [{ id, name, color, accounts, notify, quiet, quiet_from, quiet_to }], current }.
window.GROUPS = function (H) {
  "use strict";
  var S = H.S, esc = H.esc, ico = H.ico;
  var MAX = 20;

  /** Время «9:5» → «09:05», не время → обычное. */
  function time(v, def) {
    var m = /^(\d{1,2}):(\d{1,2})$/.exec(String(v || "").trim());
    return m && m[1] < 24 && m[2] < 60 ? m[1].padStart(2, "0") + ":" + m[2].padStart(2, "0") : def;
  }
  /** Список, каким он хранится: известные аккаунты, каждый в одной группе, настоящие цвета и время. */
  function clean(g) {
    var ids = {}, taken = {}, list = [];
    (g && Array.isArray(g.list) ? g.list : []).forEach(function (x) {
      if (!x || !/^[A-Za-z0-9]{1,24}$/.test(x.id || "") || ids[x.id] || list.length >= MAX) return;
      ids[x.id] = 1;
      list.push({
        id: x.id, name: String(x.name || "").trim().slice(0, 32) || "Группа " + (list.length + 1),
        color: /^#[0-9a-fA-F]{6}$/.test(x.color || "") ? x.color : H.colors[list.length % H.colors.length],
        accounts: (Array.isArray(x.accounts) ? x.accounts : []).filter(function (a) { return H.acc(a) && !taken[a] && (taken[a] = 1); }),
        notify: x.notify !== false, quiet: !!x.quiet, quiet_from: time(x.quiet_from, "22:00"), quiet_to: time(x.quiet_to, "08:00"),
      });
    });
    return { list: list, current: g && ids[g.current] ? g.current : "" };
  }
  S.groups = clean(S.groups);

  function by(id) { return S.groups.list.find(function (g) { return g.id === id; }) || null; }
  function of(acc) { return S.groups.list.find(function (g) { return g.accounts.indexOf(acc) >= 0; }) || null; }
  function cur() { return by(S.groups.current); }
  function shows(acc) { var g = cur(); return !g || g.accounts.indexOf(acc) >= 0; }
  function put(acc, id) {
    S.groups.list.forEach(function (g) {
      g.accounts = g.accounts.filter(function (a) { return a !== acc; });
      if (g.id === id) g.accounts.push(acc);
    });
  }
  /** Нет баннеров сейчас: выключены у группы или идут тихие часы — её собственные, а без них общие. */
  function silent(acc) {
    var g = of(acc);
    if (g && !g.notify) return true;
    return g && g.quiet ? H.within(g.quiet_from, g.quiet_to) : H.quietNow();
  }
  /** Непрочитанное в аккаунтах, которых сейчас не видно. */
  function rest() { return S.accounts.some(function (a) { return !shows(a.id) && H.unread(a) > 0; }); }

  function pick(id) { S.groups.current = by(id) ? id : ""; H.changed(); }

  /** Меню кнопки «Группы»: какую показывать. */
  function menu() {
    var c = cur();
    var row = function (g) {
      var on = g ? g === c : !c;
      return { icon: on ? "check" : "folder", label: g ? g.name : "Все аккаунты", hint: g ? count(g) : "", go: function () { H.close(); pick(g ? g.id : ""); } };
    };
    H.actions("Группы аккаунтов", "", [row(null)].concat(S.groups.list.map(row), [{ icon: "gear", label: "Настроить группы", go: settings }]));
  }
  /** «Группа» в меню аккаунта. */
  function accountMenu(id) {
    var a = H.acc(id), own = of(id);
    var row = function (g) {
      return { icon: (g ? g === own : !own) ? "check" : "folder", label: g ? g.name : "Без группы", go: function () { H.close(); put(id, g ? g.id : ""); H.changed(); } };
    };
    H.actions("Группа для «" + a.name + "»", "", [row(null)].concat(S.groups.list.map(row), [{ icon: "gear", label: "Настроить группы", go: settings }]));
  }
  function count(g) {
    var n = g.accounts.length;
    return !n ? "пока пустая" : "Аккаунтов: " + n;
  }

  // ---- настройки: карточка на группу ----
  function toggle(g, k, title, sub) {
    return '<div class="srow"><div class="st"><b>' + title + "</b>" + (sub ? "<small>" + sub + "</small>" : "") + '</div><button class="sw' + (g[k] ? " on" : "") + '" data-gk="' + k + '" role="switch" aria-checked="' + g[k] + '" aria-label="' + title + '"></button></div>';
  }
  function card(g) {
    var chips = S.accounts.map(function (a) {
      var on = g.accounts.indexOf(a.id) >= 0, other = !on && of(a.id);
      return '<button class="' + (on ? "on" : other ? "else" : "") + '" data-ga="' + a.id + '" aria-pressed="' + on + '"' +
        (other ? ' aria-label="' + esc(a.name) + ", сейчас в группе " + esc(other.name) + '"' : "") + '><i style="background:' + a.color + '"></i><span class="cn">' + esc(a.name) + "</span></button>";
    }).join("");
    return '<div class="scard grc" data-g="' + g.id + '"><div class="grh"><label class="grd" style="background:' + g.color + '"><input type="color" value="' + g.color + '" aria-label="Цвет группы"></label>' +
      '<input class="inp grn" maxlength="32" enterkeyhint="done" autocomplete="off" value="' + esc(g.name) + '" aria-label="Название группы"><button class="grx" data-gdel aria-label="Удалить группу ' + esc(g.name) + '">' + ico("trash") + "</button></div>" +
      (chips ? '<div class="chips flat">' + chips + "</div>" : '<p class="sub">Сначала добавьте аккаунт.</p>') +
      toggle(g, "notify", "Уведомления") +
      (g.notify ? toggle(g, "quiet", "Свои тихие часы", "Для этой группы вместо общих") : "") +
      (g.notify && g.quiet ? '<div class="hmrow"><span>с</span><input class="inp" type="time" data-gt="quiet_from" aria-label="Начало тихих часов группы" value="' + g.quiet_from + '"><span>до</span><input class="inp" type="time" data-gt="quiet_to" aria-label="Конец тихих часов группы" value="' + g.quiet_to + '"></div>' : "") + "</div>";
  }
  function settings() {
    var box = H.sheet('<div class="sh-head"><h1 class="hv-titled">Группы аккаунтов</h1><button class="x" data-act="close" aria-label="Закрыть">✕</button></div>' +
      '<p class="sub grs">Например «Работа» и «Личное». Выбранная группа оставляет в списке аккаунтов, во «Входящих» и во «Всех чатах» только свои аккаунты. Остальные продолжают работать.</p>' +
      '<div id="grl"></div><button class="pbtn" id="gradd">Добавить группу</button>', { tall: true });
    var list = box.querySelector("#grl"), add = box.querySelector("#gradd");
    var paint = function () { list.innerHTML = S.groups.list.map(card).join(""); add.hidden = S.groups.list.length >= MAX; };
    var at = function (e) { var c = e.target.closest("[data-g]"); return c && by(c.dataset.g); };
    paint();
    add.addEventListener("click", function () {
      H.tap();
      var n = S.groups.list.length + 1, used = S.groups.list.map(function (g) { return g.color.toLowerCase(); });
      while (S.groups.list.some(function (g) { return g.name === "Группа " + n; })) n++;
      var id = "g" + Date.now().toString(36);
      S.groups.list.push({ id: id, name: "Группа " + n, color: H.colors.find(function (c) { return used.indexOf(c.toLowerCase()) < 0; }) || H.colors[0], accounts: [], notify: true, quiet: false, quiet_from: "22:00", quiet_to: "08:00" });
      H.changed(); paint();
      list.lastChild.scrollIntoView({ block: "center" });
      list.lastChild.querySelector(".grn").select();
    });
    list.addEventListener("click", function (e) {
      var g = at(e), b = e.target.closest("button");
      if (!g || !b) return;
      H.tap();
      if (b.dataset.ga) put(b.dataset.ga, g.accounts.indexOf(b.dataset.ga) >= 0 ? "" : g.id);
      else if (b.dataset.gk) g[b.dataset.gk] = !g[b.dataset.gk];
      else if ("gdel" in b.dataset) {
        return H.confirm("Удалить группу «" + g.name + "»?", "Её аккаунты останутся, но без группы.", "Удалить", function () {
          S.groups = clean({ list: S.groups.list.filter(function (x) { return x.id !== g.id; }), current: S.groups.current });
          H.changed(); settings();
        }, true);
      }
      H.changed(); paint();
    });
    list.addEventListener("change", function (e) {
      var g = at(e), t = e.target;
      if (!g) return;
      if (t.type === "color") { g.color = t.value; t.parentNode.style.background = t.value; }
      else if (t.classList.contains("grn")) { t.value = g.name = t.value.trim().slice(0, 32) || g.name; }
      else if (t.dataset.gt) t.value = g[t.dataset.gt] = time(t.value, g[t.dataset.gt]);
      H.changed();
    });
    list.addEventListener("keydown", function (e) { if (e.key === "Enter" && e.target.classList.contains("grn")) e.target.blur(); });
  }

  return {
    shows: shows, silent: silent, of: of, current: cur, menu: menu, accountMenu: accountMenu, settings: settings, pick: pick,
    shown: function () { return S.accounts.filter(function (a) { return shows(a.id); }); },
    /** Аккаунт открывают: группа, в которой его нет, уступает место «Все». */
    reveal: function (acc) { if (!shows(acc)) S.groups.current = ""; },
    /** Новый аккаунт — в показанную группу: иначе его не было бы в полосе. */
    added: function (acc) { if (S.groups.current) put(acc, S.groups.current); },
    removed: function (acc) { put(acc, ""); },
    /** Кнопка в начале полосы: только когда группы есть. */
    tile: function () {
      if (!S.groups.list.length) return "";
      var g = cur(), more = g && rest();
      return '<button class="tile grp" data-act="groups" aria-label="' + (g ? "Группа " + esc(g.name) + (more ? ", в остальных есть непрочитанные" : "") : "Группы аккаунтов") + '"><span class="ic"' + (g ? ' style="color:' + g.color + '"' : "") + ">" + ico("folder") +
        '</span><span class="lbl">' + (g ? esc(g.name) : "Группы") + "</span>" + (more ? '<span class="badge dot"></span>' : "") + "</button>";
    },
    /** Вид «Список аккаунтов»: группы рядом фишек над аккаунтами. */
    chips: function () {
      if (!S.groups.list.length) return "";
      var c = cur();
      return '<div class="chips grpchips"><button data-grp=""' + (c ? "" : ' class="on"') + '><span class="cn">Все</span></button>' + S.groups.list.map(function (g) {
        return '<button data-grp="' + g.id + '"' + (g === c ? ' class="on"' : "") + '><i style="background:' + g.color + '"></i><span class="cn">' + esc(g.name) + "</span></button>";
      }).join("") + "</div>";
    },
    /** Строка настроек: сколько групп. */
    hint: function () { return S.groups.list.length ? String(S.groups.list.length) : "Нет"; },
    /** Из резервной копии: её группы вместо здешних, как в Windows и Android; ids — новые id аккаунтов. */
    restore: function (g, ids) {
      if (!g || !Array.isArray(g.list) || !g.list.length) return;
      S.groups = clean({ list: g.list.map(function (x) {
        return Object.assign({}, x, { accounts: (x && Array.isArray(x.accounts) ? x.accounts : []).map(function (a) { return ids[a] || a; }) });
      }) });
    },
  };
};
