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
    marks: sr ? "Моје ознаке" : "Moje oznake",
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

  /* Place each flag in the first-line indent, just left of the first word.
     If there is no indent (heading-adjacent p, obj/ans, hanging enote/arg,
     blockquote), add a small left gutter so the flag does not overlap text. */
  function firstGlyphLeft(el) {
    const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT, {
      acceptNode: function (n) {
        if (n.parentElement && n.parentElement.closest("button.bm-flag")) return NodeFilter.FILTER_REJECT;
        return /\S/.test(n.textContent) ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_SKIP;
      }
    });
    const node = walker.nextNode();
    if (!node) return null;
    const range = document.createRange();
    const s = node.textContent;
    const i = s.search(/\S/);
    range.setStart(node, Math.max(0, i));
    range.setEnd(node, Math.min(s.length, Math.max(0, i) + 1));
    const r = range.getBoundingClientRect();
    return (r.width || r.height) ? r.left : null;
  }

  /* Razine ugniježđenosti (npr. blockquote.motto > p, oba nose zastavicu): uvlaka roditelja
     mijenja širinu djeteta, pa se dijete mjeri tek nakon upisa roditelja, kao i prije. */
  function unitLevels(items, elOf) {
    const levels = [];
    items.forEach(function (it) {
      const el = elOf(it);
      let d = 0;
      let a = el.parentElement ? el.parentElement.closest(".bm-p") : null;
      while (a) { d++; a = a.parentElement ? a.parentElement.closest(".bm-p") : null; }
      (levels[d] || (levels[d] = [])).push(it);
    });
    return levels.filter(Boolean);
  }

  /* Isti račun kao prije, ali u grupama: za svaku razinu ugniježđenosti prvo sva mjerenja,
     zatim svi upisi (umjesto mjerenja i upisa naizmjence po odlomku). Ukupno nekoliko layouta. */
  function layoutFlags() {
    const rootFs = parseFloat(getComputedStyle(document.documentElement).fontSize) || 16;
    const list = [];
    units.forEach(function (el) { if (btnOf.get(el)) list.push(el); });

    // (0) poništi prethodnu uvlaku (samo upisi, čita se samo inline style)
    list.forEach(function (el) {
      const prev = parseFloat(el.style.getPropertyValue("--bm-gutter")) || 0;
      if (prev) {
        const cur = parseFloat(el.style.paddingLeft) || 0;
        const next = cur - prev;
        if (next <= 0.5) el.style.paddingLeft = "";
        else el.style.paddingLeft = next + "px";
        el.style.removeProperty("--bm-gutter");
      }
    });

    const second = [];
    function measure1(el) {
      const btn = btnOf.get(el);
      const cs = getComputedStyle(el);
      const fs = parseFloat(cs.fontSize) || rootFs;
      const flagW = btn.getBoundingClientRect().width || 0.9 * rootFs;
      const inset = Math.max(1.5, 0.06 * fs);
      const gap = Math.max(1.5, 0.06 * fs);
      const need = flagW + inset + gap;
      const box = el.getBoundingClientRect();
      const tl = firstGlyphLeft(el);
      const align = (cs.textAlign || "").toLowerCase();
      const centered = align === "center" || align === "right";
      const pad = parseFloat(cs.paddingLeft) || 0;
      return { el: el, btn: btn, fs: fs, flagW: flagW, inset: inset, gap: gap, need: need, box: box, tl: tl, centered: centered, pad: pad };
    }
    function apply1(p) {
      const el = p.el, btn = p.btn;
      btn.style.left = p.inset + "px";
      if (p.tl == null) {
        el.classList.remove("bm-no-indent");
        return;
      }
      const fromLeft = p.tl - p.box.left;
      if (p.centered && fromLeft > p.need + 2 * p.fs) {
        el.classList.remove("bm-no-indent");
        return;
      }
      if (fromLeft >= p.need) {
        el.classList.remove("bm-no-indent");
        btn.style.left = (fromLeft - p.flagW - p.gap) + "px";
        return;
      }
      el.classList.add("bm-no-indent");
      const extra = p.need - Math.max(fromLeft, 0);
      el.style.paddingLeft = (p.pad + extra) + "px";
      el.style.setProperty("--bm-gutter", extra + "px");
      btn.style.left = p.inset + "px";
      second.push(p);
    }
    // (1) mjerenja, (2) upisi, po razinama
    unitLevels(list, function (el) { return el; }).forEach(function (lvl) {
      lvl.map(measure1).forEach(apply1);
    });
    if (!second.length) return;

    /* Second pass: hanging labels move with the extra padding; re-place flags. */
    function measure2(p) {
      const el = p.el;
      const cs = getComputedStyle(el);
      const fs = parseFloat(cs.fontSize) || rootFs;
      const flagW = p.btn.getBoundingClientRect().width || 0.9 * rootFs;
      const inset = Math.max(1.5, 0.06 * fs);
      const gap = Math.max(1.5, 0.06 * fs);
      const box = el.getBoundingClientRect();
      const tl = firstGlyphLeft(el);
      return { p: p, fs: fs, flagW: flagW, inset: inset, gap: gap, box: box, tl: tl, pad: parseFloat(cs.paddingLeft) || 0 };
    }
    function apply2(q) {
      const el = q.p.el, btn = q.p.btn;
      if (q.tl == null) return;
      const fromLeft = q.tl - q.box.left;
      if (fromLeft > q.flagW + q.gap + q.inset) {
        btn.style.left = (fromLeft - q.flagW - q.gap) + "px";
      } else {
        const more = q.flagW + q.gap + q.inset - Math.max(fromLeft, 0);
        if (more > 0.25) {
          const prev = parseFloat(el.style.getPropertyValue("--bm-gutter")) || 0;
          el.style.paddingLeft = (q.pad + more) + "px";
          el.style.setProperty("--bm-gutter", (prev + more) + "px");
        }
        btn.style.left = q.inset + "px";
      }
    }
    // (3) mjerenja, (4) upisi, po razinama
    unitLevels(second, function (p) { return p.el; }).forEach(function (lvl) {
      lvl.map(measure2).forEach(apply2);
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
      const acc = document.getElementById("account-slot") || side.querySelector(".account-slot");
      if (acc) side.insertBefore(box, acc);
      else side.appendChild(box);
    }
    const mine = marks.filter(function (m) { return m.bookKey === currentBookKey(); })
      .slice().sort(function (a, b) { return (b.at || 0) - (a.at || 0); });
    box.innerHTML = "";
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
      a.textContent = chap + rec.label;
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