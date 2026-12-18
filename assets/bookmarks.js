/* Reformacijska čitaonica — oznake (Moje oznake).
   Gost: localStorage. Prijavljen: Supabase (tablica bookmarks),
   a ako tablica još ne postoji, ostaje samo lokalno spremanje.

   Jedinica oznake (zastavice):
   - "sec"  = broj odjeljka (p.sec s vodećim span.secno), uključeno za Mastricht HR i SR
              (putanja /knjige/mastricht/ i /knjige/mastricht-sr/). Stranice bez takvih
              odjeljaka (uvod, dodatak, b9, b10) vraćaju se na "para".
   - "para" = svaki odlomak (p, blockquote, .enote), dosadašnje ponašanje svih ostalih knjiga.
   Uključivanje za drugu knjigu: u <head> dodati <meta name="bm-unit" content="sec">
   (ili <body data-bm-unit="sec">), ili proširiti SEC_PATH ispod. Isključivanje: content="para".

   Stare oznake na odlomcima spremaju se i dalje kao što jesu (paraId se ne mijenja ni ne briše);
   u načinu "sec" pokazuju se na zastavici odjeljka u kojem odlomak leži (vidi enclosingUnit). */
(function () {

  const sr = (document.documentElement.lang || "").indexOf("sr") === 0;
  const t = {
    marks: sr ? "Књижне ознаке" : "Knjižne oznake",  // t313: naslov popisa u desnom panelu
    add: sr ? "Додај ознаку" : "Dodaj oznaku",
    remove: sr ? "Уклони ознаку" : "Ukloni oznaku",
    del: sr ? "Уклони" : "Ukloni",
    empty: ""
  };

  const LS_MARKS = "citaonica-bookmarks";
  const LAST_UID = "citaonica-last-uid";
  const SEC_PATH = /\/knjige\/mastricht(?:-sr)?\//;
  let marks = load(LS_MARKS, []);
  try { localStorage.removeItem("citaonica-progress"); } catch (e) {}
  let cloudOff = false;

  let mode = "para";            // "sec" | "para"
  let units = [];               // elementi koji nose zastavicu, redom u dokumentu
  let unitSet = new Set();
  let unitById = new Map();     // paraId -> element zastavice
  let btnOf = new Map();        // element zastavice -> gumb
  let markIndex = new Map();    // element zastavice -> oznake koje se na njega odnose
  let autoEls = new Set();      // elementi kojima je id dodijeljen skriptom (bm-…)
  let legacyIds = null;         // lijeno: stari bm-… id -> element (samo ako treba)
  let headingsCache = null;



  function load(key, fallback) {
    try {
      const v = JSON.parse(localStorage.getItem(key) || "");
      return v == null ? fallback : v;
    } catch (e) { return fallback; }
  }

  function save(key, val) {
    try { localStorage.setItem(key, JSON.stringify(val)); } catch (e) {}
  }

  function isHome() {
    return !!(document.querySelector("main.catalog-home, body.catalog"));
  }

  function bookTitle() {
    const m = document.querySelector('meta[name="book-title"]');
    if (m && m.content) return m.content;
    const ttl = document.querySelector("a.book-home .ttl");
    return (ttl && ttl.textContent.trim()) || document.title || "";
  }

  function lang() {
    return (document.documentElement.lang || "hr").split("-")[0];
  }

  function bookKeyFromMeta() {
    return lang() + "|" + bookTitle();
  }

  function pathFromRoot() {
    const parts = location.pathname.split("/").filter(Boolean);
    const i = parts.indexOf("knjige");
    if (i >= 0) return parts.slice(i).join("/");
    return parts[parts.length - 1] || "index.html";
  }

  function hrefTo(rel) {
    const brand = document.querySelector("a.brand");
    const home = brand ? brand.getAttribute("href") : "index.html";
    const base = home.replace(/[^/]*$/, "");
    return base + rel;
  }

  function firstWords(el, n) {
    const text = (el.innerText || el.textContent || "").replace(/\s+/g, " ").trim();
    const words = text.split(" ").filter(Boolean);
    return words.slice(0, n).join(" ") + (words.length > n ? "…" : "");
  }

  function chapterOf(el) {
    let n = el;
    while (n && n !== document.body) {
      let p = n.previousElementSibling;
      while (p) {
        if (/^H[1-4]$/.test(p.tagName)) {
          const ttl = p.querySelector(".ttl");
          return ((ttl || p).textContent || "").replace(/\s+/g, " ").trim();
        }
        p = p.previousElementSibling;
      }
      n = n.parentElement;
      if (n && n.matches && n.matches("main")) break;
    }
    const sub = document.querySelector("header.titlepage .subtitle");
    return sub ? sub.textContent.trim() : "";
  }

  function hashStr(s) {
    let h = 2166136261;
    for (let i = 0; i < s.length; i++) {
      h ^= s.charCodeAt(i);
      h = Math.imul(h, 16777619);
    }
    return (h >>> 0).toString(36);
  }

  function normText(el) {
    /* Isto što i nekadašnji innerText, ali bez prisilnog layouta: textContent vrijedi za običan
       inline sadržaj; samo odlomci s <br> ili blokovskim potomcima idu preko innerText
       (isti rezultat kao prije, pa stari bm-… id-ovi ostaju isti). */
    const raw = el.querySelector("br, p, div, blockquote, ul, ol, li, table, pre, hr, h1, h2, h3, h4, h5, h6")
      ? (el.innerText || el.textContent || "")
      : (el.textContent || "");
    return raw.replace(/\s+/g, " ").trim().slice(0, 200);
  }

  const EXCLUDE = ".titlepage, .tpage, .licence, .footer-nav, .toc, .tts-bar, .auth-modal, .attr, .canon, .bm-shelf, .home-bookmarks, .home-continue";
  function eligible(el) {
    if (el.closest(EXCLUDE)) return false;
    if (el.classList.contains("footer-nav") || el.classList.contains("attr") || el.classList.contains("running")) return false;
    if (!el.textContent.trim()) return false;
    return true;
  }

  function targetParas() {
    const root = document.querySelector("main.wrap");
    if (!root || isHome()) return [];
    return Array.prototype.filter.call(root.querySelectorAll("p, blockquote, .enote"), eligible);
  }

  function unitMode() {
    const meta = document.querySelector('meta[name="bm-unit"]');
    const v = (meta && meta.content) || (document.body && document.body.getAttribute("data-bm-unit")) || "";
    if (v === "sec" || v === "para") return v;
    return SEC_PATH.test(location.pathname) ? "sec" : "para";
  }

  function isSecUnit(el) {
    const f = el.firstElementChild;
    return !!(f && f.classList.contains("secno"));
  }

  function collectUnits() {
    mode = unitMode();
    if (mode === "sec") {
      const root = document.querySelector("main.wrap");
      const secs = Array.prototype.filter.call(root.querySelectorAll("p.sec"), function (el) {
        return isSecUnit(el) && eligible(el);
      });
      if (secs.length) return secs;
      mode = "para";
    }
    return targetParas();
  }

  /* Daje id-ove (samo odlomcima koji ih nemaju), klasu bm-p i data-bm-id.
     Faza 1 čita tekst (bez ikakvih upisa u DOM), faza 2 upisuje. */
  function prepareUnits() {
    const need = [];
    units.forEach(function (el, i) { if (!el.id) need.push(i); });
    const texts = {};
    need.forEach(function (i) { texts[i] = normText(units[i]); });
    const seen = {};
    units.forEach(function (el, i) {
      let id = el.id;
      if (!id) {
        id = "bm-" + hashStr(texts[i] + "#" + i);
        if (document.getElementById(id) || seen[id]) id = id + "-" + i;
        el.id = id;
        autoEls.add(el);
      }
      seen[id] = true;
      el.classList.add("bm-p");
      el.setAttribute("data-bm-id", id);
      unitById.set(id, el);
      unitSet.add(el);
    });
  }

  /* Lijeno: stari id-ovi odlomaka (bm-hash od innerText + indeks), samo kad je oznaka
     s takvim id-om u spremištu, a element se ne nalazi običnim putem. Čita bez pisanja,
     pa je to jedan jedini layout. */
  function legacyMap() {
    if (legacyIds) return legacyIds;
    legacyIds = new Map();
    const paras = targetParas();
    const texts = paras.map(function (el) {
      return (el.innerText || el.textContent || "").replace(/\s+/g, " ").trim().slice(0, 200);
    });
    paras.forEach(function (el, i) {
      if (el.id && !autoEls.has(el)) return;
      const base = "bm-" + hashStr(texts[i] + "#" + i);
      if (!legacyIds.has(base)) legacyIds.set(base, el);
      legacyIds.set(base + "-" + i, el);
    });
    return legacyIds;
  }

  function resolveEl(paraId) {
    if (!paraId) return null;
    const u = unitById.get(paraId);
    if (u) return u;
    const byId = document.getElementById(paraId);
    if (byId) return byId;
    if (/^bm-/.test(paraId)) {
      const l = legacyMap().get(paraId);
      if (l) return l;
    }
    try { return document.querySelector('[data-bm-id="' + CSS.escape(paraId) + '"]'); } catch (e) { return null; }
  }

  function headings() {
    if (!headingsCache) {
      const root = document.querySelector("main.wrap");
      headingsCache = root ? Array.prototype.slice.call(root.querySelectorAll("h1, h2")) : [];
    }
    return headingsCache;
  }

  /* Zastavica kojoj pripada element: u načinu "para" sam element; u načinu "sec" odjeljak
     (p.sec s brojem) u kojem element leži, tj. zadnji takav ispred njega u istom poglavlju
     (naslov h1/h2 između prekida pripadnost). Bilješka (.enote) pripada odjeljku u kojem
     stoji njezina oznaka u tekstu (a.backref). */
  function enclosingUnit(el) {
    if (unitSet.has(el)) return el;
    if (mode !== "sec" || !units.length) return null;
    let ref = el;
    if (el.classList && el.classList.contains("enote")) {
      const back = el.querySelector("a.backref");
      const href = back && back.getAttribute("href");
      let target = null;
      if (href) { try { target = document.getElementById(decodeURIComponent(href.replace(/^#/, ""))); } catch (e) {} }
      if (!target) return null;
      ref = target;
    }
    let lo = 0, hi = units.length - 1, best = -1;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      if (units[mid].compareDocumentPosition(ref) & Node.DOCUMENT_POSITION_FOLLOWING) { best = mid; lo = mid + 1; }
      else hi = mid - 1;
    }
    if (best < 0) return null;
    const u = units[best];
    const hs = headings();
    for (let i = 0; i < hs.length; i++) {
      if ((u.compareDocumentPosition(hs[i]) & Node.DOCUMENT_POSITION_FOLLOWING) &&
          (hs[i].compareDocumentPosition(ref) & Node.DOCUMENT_POSITION_FOLLOWING)) return null;
    }
    return u;
  }

  function unitFor(paraId) {
    const direct = unitById.get(paraId);
    if (direct) return direct;
    const el = resolveEl(paraId);
    return el ? enclosingUnit(el) : null;
  }

  function indexMarks() {
    markIndex = new Map();
    const key = currentBookKey();
    const url = pathFromRoot();
    marks.forEach(function (m) {
      if (m.bookKey !== key || (m.url || "").split("#")[0] !== url) return;
      const u = unitFor(m.paraId);
      if (!u) return;
      const arr = markIndex.get(u);
      if (arr) arr.push(m); else markIndex.set(u, [m]);
    });
  }

  function refreshFlags() {
    units.forEach(syncFlag);
  }

  function syncFlag(el) {
    const btn = btnOf.get(el);
    if (!btn) return;
    const on = markIndex.has(el);
    if (btn.classList.contains("is-on") === on) return;
    btn.classList.toggle("is-on", on);
    btn.setAttribute("aria-pressed", on ? "true" : "false");
    btn.setAttribute("aria-label", on ? t.remove : t.add);
  }

  function flagSvg() {
    const ns = "http://www.w3.org/2000/svg";
    const svg = document.createElementNS(ns, "svg");
    svg.setAttribute("viewBox", "0 0 16 16");
    svg.setAttribute("width", "16");
    svg.setAttribute("height", "16");
    svg.setAttribute("aria-hidden", "true");
    svg.setAttribute("focusable", "false");
    const p = document.createElementNS(ns, "path");
    p.setAttribute("d", "M3 1.2v13.6M3.2 2.1h9.2l-2.4 3.15 2.4 3.15H3.2");
    p.setAttribute("fill", "currentColor");
    p.setAttribute("fill-opacity", "0.18");
    p.setAttribute("stroke", "currentColor");
    p.setAttribute("stroke-width", "1.35");
    p.setAttribute("stroke-linejoin", "round");
    p.setAttribute("stroke-linecap", "round");
    svg.appendChild(p);
    return svg;
  }

  function currentBookKey() { return bookKeyFromMeta(); }

  function markRecord(el) {
    const paraId = el.id || el.getAttribute("data-bm-id");
    return {
      id: "b" + Date.now().toString(36) + Math.random().toString(36).slice(2, 7),
      bookKey: currentBookKey(),
      bookTitle: bookTitle(),
      chapterTitle: chapterOf(el),
      url: pathFromRoot(),
      paraId: paraId,
      label: firstWords(el, 8),
      at: Date.now()
    };
  }

  function toggleMark(el) {
    const existing = markIndex.get(el);
    if (existing && existing.length) {
      /* Zastavica je uključena (vlastita oznaka odjeljka i/ili stare oznake odlomaka u njemu):
         isključivanje uklanja sve oznake koje se na nju odnose. */
      const ids = {};
      existing.forEach(function (m) { ids[m.id] = true; });
      const gone = marks.filter(function (m) { return ids[m.id]; });
      marks = marks.filter(function (m) { return !ids[m.id]; });
      persistMarks();
      gone.forEach(cloudDelete);
    } else {
      const rec = markRecord(el);
      marks.push(rec);
      persistMarks();
      cloudUpsertMark(rec);
    }
    indexMarks();
    syncFlag(el);
    renderShelf();
  }

  function removeMark(rec) {
    marks = marks.filter(function (m) { return m.id !== rec.id; });
    persistMarks();
    cloudDelete(rec);
    indexMarks();
    refreshFlags();
    renderShelf();
    renderHome();
  }

  function persistMarks() { save(LS_MARKS, marks); }

  let flagTpl = null;
  function newFlag() {
    if (!flagTpl) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "bm-flag";
      btn.setAttribute("aria-label", t.add);
      btn.setAttribute("aria-pressed", "false");
      btn.appendChild(flagSvg());
      flagTpl = btn;
    }
    return flagTpl.cloneNode(true);
  }

  function placeFlags() {
    units.forEach(function (el) {
      let btn = el.firstElementChild && el.firstElementChild.classList.contains("bm-flag") ? el.firstElementChild : null;
      if (!btn) {
        btn = newFlag();
        el.insertBefore(btn, el.firstChild);
      }
      btnOf.set(el, btn);
      syncFlag(el);
    });
  }

  /* Jedan delegirani slušatelj umjesto po jednog na svaki odlomak. */
  function bindFlagClicks() {
    const root = document.querySelector("main.wrap");
    if (!root || bindFlagClicks.bound) return;
    bindFlagClicks.bound = true;
    root.addEventListener("click", function (ev) {
      const b = ev.target && ev.target.closest ? ev.target.closest("button.bm-flag") : null;
      if (!b || !root.contains(b)) return;
      ev.preventDefault();
      ev.stopPropagation();
      const el = b.parentElement;
      if (el && unitSet.has(el)) toggleMark(el);
    }, false);
  }

  function isTouchFlags() {
    try {
      return window.matchMedia("(hover: none), (max-width: 640px)").matches;
    } catch (e) {
      return ("ontouchstart" in window) || (navigator.maxTouchPoints || 0) > 0;
    }
  }

  function clearReveal(except) {
    document.querySelectorAll(".bm-p.bm-reveal").forEach(function (p) {
      if (p !== except) p.classList.remove("bm-reveal");
    });
  }

  /* Cap deep outline indents (inline padding-left such as 20em on Mastricht
     kazalo) so wrap cannot be panned sideways on a narrow screen. Only
     reduces padding; never increases it. Files stay byte-exact.
     Sva čitanja prije svih upisa (nema izmjeničnog čitanja i pisanja). */
  function capMobileIndents() {
    if (!isTouchFlags()) return;
    const root = document.querySelector("main.wrap");
    if (!root) return;
    const fs = parseFloat(getComputedStyle(document.documentElement).fontSize) || 16;
    const cap = 4.5 * fs;
    const els = root.querySelectorAll("p, li, blockquote, .enote");
    const over = [];
    for (let i = 0; i < els.length; i++) {
      const pl = parseFloat(getComputedStyle(els[i]).paddingLeft) || 0;
      if (pl > cap) over.push(els[i]);
    }
    over.forEach(function (el) { el.style.paddingLeft = cap + "px"; });
  }

  /* Zastavica stoji u lijevom rubu (margini), lijevo od okvira odlomka, pa se tekst
     nikad ne pomiče: izgled teksta je isti sa zastavicom i bez nje (t306).
     Ranije je zastavica stajala u uvuci prvog retka, a odlomcima bez uvuce
     (h2.sec + p, obj/ans, enote, blockquote...) dodavana je lijeva uvlaka (padding-left),
     zbog čega je cijeli odlomak bio pomaknut udesno.
     Ako je rub uzak (mobitel), zastavica se pomiče udesno samo toliko da ostane vidljiva
     unutar .wrap (koji na uskim zaslonima reže vodoravni višak); tekst se ni tada ne miče. */
  function layoutFlags() {
    const root = document.querySelector("main.wrap");
    if (!root) return;
    const rootFs = parseFloat(getComputedStyle(document.documentElement).fontSize) || 16;
    const list = [];
    units.forEach(function (el) { if (btnOf.get(el)) list.push(el); });

    // (0) poništi uvlaku koju je eventualno postavila ranija verzija (samo upisi)
    list.forEach(function (el) {
      const prev = parseFloat(el.style.getPropertyValue("--bm-gutter")) || 0;
      if (prev) {
        const cur = parseFloat(el.style.paddingLeft) || 0;
        const next = cur - prev;
        if (next <= 0.5) el.style.paddingLeft = "";
        else el.style.paddingLeft = next + "px";
        el.style.removeProperty("--bm-gutter");
      }
      el.classList.remove("bm-no-indent");
    });

    // (1) mjerenja
    const wrapLeft = root.getBoundingClientRect().left + (parseFloat(getComputedStyle(root).borderLeftWidth) || 0);
    const m = list.map(function (el) {
      const btn = btnOf.get(el);
      const cs = getComputedStyle(el);
      const fs = parseFloat(cs.fontSize) || rootFs;
      return { el: el, btn: btn, fs: fs, flagW: btn.getBoundingClientRect().width || 0.9 * rootFs,
               box: el.getBoundingClientRect(), border: parseFloat(cs.borderLeftWidth) || 0 };
    });
    // (2) upisi
    m.forEach(function (p) {
      const gap = Math.max(2, 0.1 * p.fs);
      // lijevi rub zastavice u koordinatama odlomka (apsolutni položaj kreće od padding-ruba)
      let left = -p.border - p.flagW - gap;
      const minLeft = wrapLeft + 1 - (p.box.left + p.border);
      if (left < minLeft) left = minLeft;
      p.btn.style.left = left.toFixed(2) + "px";
    });
  }

  function revealTarget(ev) {
    if (!isTouchFlags()) return;
    const t = ev.target;
    if (!t || !t.closest) return;
    if (t.closest("button.bm-flag")) return;
    if (t.closest("a, button, input, textarea, select, .tts-bar, .tts-toggle-fab, .tts-toggle-nav, .shelfbar, .topnav, .auth-modal, .notes-panel")) {
      clearReveal();
      return;
    }
    const sel = window.getSelection && window.getSelection();
    if (sel && !sel.isCollapsed && String(sel).length > 0) return;
    const para = t.closest(".bm-p");
    if (para) {
      clearReveal(para);
      para.classList.add("bm-reveal");
    } else {
      clearReveal();
    }
  }

  function bindReveal() {
    if (bindReveal.bound) return;
    bindReveal.bound = true;
    document.addEventListener("click", revealTarget, false);
  }

  function flash(el) {
    if (!el) return;
    el.classList.remove("bm-flash");
    void el.offsetWidth;
    el.classList.add("bm-flash");
    setTimeout(function () { el.classList.remove("bm-flash"); }, 1600);
  }

  function jumpTo(paraId, doFlash) {
    const el = resolveEl(paraId);
    if (!el) return false;
    /* Glatko pomicanje samo za bliske ciljeve; daleki skok ide odmah (inače se na vrlo dugim
       stranicama glatko pomicanje zaustavi prije cilja). */
    const far = Math.abs(el.getBoundingClientRect().top) > 3 * window.innerHeight;
    el.scrollIntoView({ block: "start", behavior: far ? "instant" : "smooth" });
    if (doFlash !== false) flash(el);
    return true;
  }

  function goTo(rec) {
    const here = pathFromRoot();
    const dest = rec.url.split("#")[0];
    if (here === dest) {
      jumpTo(rec.paraId, true);
      return;
    }
    location.href = hrefTo(dest) + "#" + encodeURIComponent(rec.paraId);
  }

  /* t309/t310: popis "Moje oznake" više nije u lijevoj traci nego u desnom panelu
     (.notes-panel, isti panel kao "Označeno"). U lijevoj traci je umjesto popisa tipka
     "Knjižne oznake" (SR: "Књижне ознаке"), oblikovana kao "Označeno" i vidljiva samo kad
     knjiga ima spremljenih oznaka; otvara desni panel. */
  const LBL_BTN = sr ? "Књижне ознаке" : "Knjižne oznake";

  function notesPanel() {
    let panel = document.getElementById("notes-panel");
    if (!panel) {
      // stranica bez notes.js: isti panel kao u notes.js
      panel = document.createElement("aside");
      panel.id = "notes-panel";
      panel.className = "notes-panel";
      const head = document.createElement("div");
      head.className = "notes-panel-head";
      const h = document.createElement("p");
      h.className = "notes-panel-title";
      h.textContent = sr ? "Означено" : "Označeno";
      const close = document.createElement("button");
      close.type = "button";
      close.className = "notes-panel-x";
      close.setAttribute("aria-label", sr ? "Затвори" : "Zatvori");
      close.textContent = "×";
      close.addEventListener("click", function () { document.body.classList.remove("notes-open"); });
      head.appendChild(h);
      head.appendChild(close);
      panel.appendChild(head);
      document.body.appendChild(panel);
    }
    return panel;
  }

  /* notes.js pri svakom iscrtavanju briše sadržaj panela (innerHTML = ""), auth.js ispisuje
     lijevu traku iznova: vrati popis i tipku na mjesto kad nestanu. */
  function keepPlaced(target, fix) {
    if (!target || typeof MutationObserver === "undefined") return;
    new MutationObserver(function () { fix(); }).observe(target, { childList: true, subtree: target.id === "account-slot" });
  }

  function placeBox(box) {
    // notes.js pri ponovnom iscrtavanju može ostaviti stari čvor; zadrži samo jedan popis
    const live = document.getElementById("bm-shelf");
    if (live && live !== box) box = live;
    document.querySelectorAll(".bm-shelf").forEach(function (b) { if (b !== box) b.remove(); });
    const panel = notesPanel();
    const head = panel.querySelector(".notes-panel-head");
    if (head ? box.previousElementSibling !== head || box.parentElement !== panel : box.parentElement !== panel) {
      if (head) head.insertAdjacentElement("afterend", box);
      else panel.insertBefore(box, panel.firstChild);
    }
    if (!box.dataset.bmKept) {
      box.dataset.bmKept = "1";
      keepPlaced(panel, function () { placeBox(box); });
    }
  }

  function leftButton() {
    let btn = document.getElementById("bm-open");
    if (!btn) {
      btn = document.createElement("button");
      btn.type = "button";
      btn.id = "bm-open";
      btn.className = "markup-link bm-open";
      btn.textContent = LBL_BTN;
      btn.setAttribute("aria-controls", "notes-panel");
      btn.hidden = true;
      btn.addEventListener("click", function () {
        // isto kao "Označeno": na dodirnom zaslonu zatvori lijevu traku, otvori desni panel
        if (isTouchFlags()) document.body.classList.remove("shelf-open");
        notesPanel();
        document.body.classList.add("notes-open");
        const box = document.getElementById("bm-shelf");
        if (box && !box.hidden) { try { box.scrollIntoView({ block: "nearest" }); } catch (e) {} }
      });
    }
    const acc = document.getElementById("account-slot");
    if (acc) {
      const tools = document.getElementById("markup-tools");
      if (tools && acc.contains(tools)) {
        // prijavljen: odmah iza "Označeno" (zadnje tipke u #markup-tools)
        if (btn.parentElement !== tools) tools.appendChild(btn);
      } else {
        // gost: iza "Prijava", u istom bloku
        const block = acc.querySelector(".markup-block") || acc;
        if (btn.parentElement !== block) block.appendChild(btn);
      }
      if (!acc.dataset.bmKept) {
        acc.dataset.bmKept = "1";
        keepPlaced(acc, function () { leftButton(); });
      }
    }
    decorateLeftIcons();
    btn.hidden = !marks.some(function (m) { return m.bookKey === currentBookKey(); });
    return btn;
  }

  /* t311/t312: ikonice u lijevom sidebaru (OZNAČAVANJE), u boji teksta (currentColor):
     "Označi" = marker, "Označeno" = oblačić za poruku/komentar, "Knjižne oznake" = ista
     zastavica kao uz odlomke u knjizi. Ikonica stoji odmah iza natpisa. Stil je inline
     (reader.css ostaje netaknut). */
  function iconSvg(kind) {
    if (kind === "flag") {
      const f = flagSvg();
      f.setAttribute("class", "bm-ico");
      return f;
    }
    const ns = "http://www.w3.org/2000/svg";
    const svg = document.createElementNS(ns, "svg");
    svg.setAttribute("viewBox", "0 0 16 16");
    svg.setAttribute("width", "16");
    svg.setAttribute("height", "16");
    svg.setAttribute("aria-hidden", "true");
    svg.setAttribute("focusable", "false");
    svg.setAttribute("class", "bm-ico");
    const p = document.createElementNS(ns, "path");
    if (kind === "marker") {
      // marker (highlighter): koso tijelo s vrhom dolje lijevo i crta ispod
      p.setAttribute("d", "M9.6 1.9l4.5 4.5-6.3 6.3-3.1.8-1.4-1.4.8-3.1zM3.3 12.1l1.6 1.6M1.5 14.8h6");
    } else {
      // oblačić za poruku/komentar
      p.setAttribute("d", "M2.2 3.1h11.6v7.3H7.1l-3.3 2.8v-2.8H2.2z");
    }
    p.setAttribute("fill", "none");
    p.setAttribute("stroke", "currentColor");
    p.setAttribute("stroke-width", "1.35");
    p.setAttribute("stroke-linejoin", "round");
    p.setAttribute("stroke-linecap", "round");
    svg.appendChild(p);
    return svg;
  }

  function setIcon(btn, kind) {
    if (!btn) return;
    const have = btn.querySelector(":scope > svg.bm-ico");
    if (have && have.getAttribute("data-ico") === kind && btn.lastElementChild === have) return;
    if (have) have.remove();
    const svg = iconSvg(kind);
    svg.setAttribute("data-ico", kind);
    svg.style.width = "0.95em";
    svg.style.height = "0.95em";
    svg.style.marginLeft = "0.4em";
    svg.style.verticalAlign = "-0.12em";
    svg.style.display = "inline-block";
    svg.style.flex = "none";
    svg.style.color = "currentColor";
    btn.appendChild(svg);
  }

  function decorateLeftIcons() {
    const tools = document.getElementById("markup-tools");
    if (tools) {
      setIcon(document.getElementById("notes-toggle"), "marker");
      Array.prototype.forEach.call(tools.querySelectorAll("button.markup-link"), function (b) {
        if (b.id === "bm-open" || b.id === "notes-toggle") return;
        setIcon(b, "comment");
      });
    }
    setIcon(document.getElementById("bm-open"), "flag");
  }

  function renderShelf() {
    if (isHome()) return;
    const side = document.querySelector(".shelfbar");
    if (!side) return;
    let box = document.getElementById("bm-shelf");
    if (!box) {
      box = document.createElement("div");
      box.id = "bm-shelf";
      box.className = "bm-shelf";
      box.setAttribute("hidden", "");
    }
    placeBox(box);
    const btn = leftButton();
    const mine = marks.filter(function (m) { return m.bookKey === currentBookKey(); })
      .slice().sort(function (a, b) { return (b.at || 0) - (a.at || 0); });
    box.innerHTML = "";
    btn.hidden = !mine.length;
    if (!mine.length) { box.hidden = true; return; }
    box.hidden = false;
    const kicker = document.createElement("p");
    kicker.className = "markup-kicker";
    kicker.textContent = t.marks;
    box.appendChild(kicker);
    const ul = document.createElement("ul");
    ul.className = "bm-list";
    mine.forEach(function (rec) {
      const li = document.createElement("li");
      const a = document.createElement("a");
      a.href = hrefTo(rec.url) + "#" + encodeURIComponent(rec.paraId);
      a.className = "bm-link";
      const chap = rec.chapterTitle ? rec.chapterTitle + " · " : "";
      // t313: mala zastavica (ista kao uz odlomke) lijevo od teksta, u boji teksta;
      // flex: zastavica u svom stupcu, tekst se prelama uz nju. Stil inline (reader.css netaknut).
      a.style.display = "flex";
      a.style.alignItems = "flex-start";
      a.style.gap = "0.35rem";
      const fl = flagSvg();
      fl.setAttribute("class", "bm-li-flag");
      fl.style.flex = "none";
      fl.style.width = "0.8rem";
      fl.style.height = "0.9rem";
      fl.style.marginTop = "0.12rem";
      fl.style.color = "currentColor";
      const tx = document.createElement("span");
      tx.className = "bm-link-text";
      tx.style.flex = "1 1 auto";
      tx.style.minWidth = "0";
      tx.textContent = chap + rec.label;
      a.appendChild(fl);
      a.appendChild(tx);
      a.addEventListener("click", function (ev) {
        ev.preventDefault();
        goTo(rec);
      });
      const del = document.createElement("button");
      del.type = "button";
      del.className = "bm-del";
      del.setAttribute("aria-label", t.remove);
      del.textContent = "×";
      del.addEventListener("click", function (ev) {
        ev.preventDefault();
        ev.stopPropagation();
        removeMark(rec);
      });
      li.appendChild(a);
      li.appendChild(del);
      ul.appendChild(li);
    });
    box.appendChild(ul);
  }

  function renderHome() {
    ["home-continue", "home-bookmarks"].forEach(function (id) {
      const el = document.getElementById(id);
      if (el) el.remove();
    });
    document.querySelectorAll(".home-continue, .home-bookmarks").forEach(function (el) {
      el.remove();
    });
  }

  /* —— Supabase —— */

  function client() {
    try { return window.CitaonicaAuth && window.CitaonicaAuth.client && window.CitaonicaAuth.client(); }
    catch (e) { return null; }
  }

  function userId() {
    const u = window.CitaonicaAuth && window.CitaonicaAuth.getUser && window.CitaonicaAuth.getUser();
    return u && u.id;
  }

  function missingTable(err) {
    if (!err) return false;
    const m = String(err.message || "") + " " + String(err.code || "") + " " + String(err.details || "");
    return /does not exist|42P01|PGRST205|schema cache|Could not find the table/i.test(m);
  }

  function noteCloud(err) {
    if (missingTable(err)) { cloudOff = true; return true; }
    return false;
  }

  async function cloudUpsertMark(rec) {
    const c = client(), uid = userId();
    if (cloudOff || !c || !uid) return;
    const row = {
      id: rec.id,
      user_id: uid,
      book_key: rec.bookKey,
      book_title: rec.bookTitle,
      chapter_title: rec.chapterTitle || "",
      url: rec.url,
      para_id: rec.paraId,
      label: rec.label || "",
      updated_at: new Date(rec.at || Date.now()).toISOString()
    };
    try {
      const res = await c.from("bookmarks").upsert(row, { onConflict: "id" });
      if (res.error) { if (!noteCloud(res.error)) console.warn("bookmarks upsert", res.error); }
    } catch (e) { if (!noteCloud(e)) console.warn("bookmarks upsert", e); }
  }

  async function cloudDelete(rec) {
    const c = client(), uid = userId();
    if (cloudOff || !c || !uid || !rec) return;
    try {
      let q = c.from("bookmarks").delete().eq("user_id", uid);
      if (rec.id) q = q.eq("id", rec.id);
      else q = q.eq("book_key", rec.bookKey).eq("para_id", rec.paraId);
      const res = await q;
      if (res.error && !noteCloud(res.error)) console.warn("bookmarks delete", res.error);
    } catch (e) { if (!noteCloud(e)) console.warn("bookmarks delete", e); }
  }

  function markKey(m) { return (m.bookKey || "") + "\t" + (m.url || "").split("#")[0] + "\t" + (m.paraId || ""); }

  async function pullAndMerge() {
    const c = client(), uid = userId();
    if (cloudOff || !c || !uid) return;
    try {
      const res = await c.from("bookmarks").select("*");
      if (res.error) { noteCloud(res.error); return; }
      const by = {};
      marks.forEach(function (m) { by[markKey(m)] = m; });
      (res.data || []).forEach(function (row) {
        const it = {
          id: row.id,
          bookKey: row.book_key,
          bookTitle: row.book_title,
          chapterTitle: row.chapter_title || "",
          url: row.url,
          paraId: row.para_id,
          label: row.label || "",
          at: row.updated_at ? Date.parse(row.updated_at) : Date.now()
        };
        const k = markKey(it);
        const local = by[k];
        if (!local || it.at >= (local.at || 0)) by[k] = it;
      });
      marks = Object.keys(by).map(function (k) { return by[k]; });
      persistMarks();
      const localOnly = marks.filter(function (m) {
        return !(res.data || []).some(function (row) { return row.id === m.id || (row.book_key === m.bookKey && row.para_id === m.paraId && (row.url || "").split("#")[0] === (m.url || "").split("#")[0]); });
      });
      for (let i = 0; i < localOnly.length; i++) await cloudUpsertMark(localOnly[i]);
    } catch (e) { if (!noteCloud(e)) console.warn("bookmarks pull", e); }

    renderShelf();
    renderHome();
    indexMarks();
    refreshFlags();
  }

  function clearLocal() {
    try { localStorage.removeItem(LS_MARKS); } catch (e) {}
    marks = [];
    indexMarks();
    refreshFlags();
    renderShelf();
    renderHome();
  }

  window.CitaonicaBookmarks = {
    clearLocal: clearLocal,
    syncAuth: function (u) {
      const id = (u && u.id) || userId();
      let last = null;
      try { last = localStorage.getItem(LAST_UID); } catch (e) {}
      if (id && last && last !== id) clearLocal();
      if (id) {
        try { localStorage.setItem(LAST_UID, id); } catch (e) {}
        pullAndMerge();
      } else {
        renderShelf();
        renderHome();
      }
    }
  };

  function boot() {
    if (!isHome()) {
      if (document.querySelector("main.wrap")) {
        units = collectUnits();
        prepareUnits();
        indexMarks();
        placeFlags();
        bindFlagClicks();
        capMobileIndents();
        layoutFlags();
        bindReveal();
        if (!layoutFlags.boundResize) {
          layoutFlags.boundResize = true;
          let rid = 0;
          window.addEventListener("resize", function () {
            clearTimeout(rid);
            rid = setTimeout(function () { capMobileIndents(); layoutFlags(); }, 120);
          });
        }
      }
      renderShelf();
      const hash = location.hash.replace(/^#/, "");
      if (hash) {
        setTimeout(function () { jumpTo(decodeURIComponent(hash), true); }, 80);
      }
    } else {
      renderHome();
    }
    if (window.CitaonicaAuth && window.CitaonicaAuth.onChange) {
      window.CitaonicaAuth.onChange(function (u) {
        window.CitaonicaBookmarks.syncAuth(u);
      });
    }
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", boot);
  else boot();
})();