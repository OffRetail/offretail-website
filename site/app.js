/* Off Retail front end. No frameworks: reads data/deals.json and data/codes.json,
   which the update script refreshes every six hours. */
(function () {
  "use strict";

  var SECTIONS = [
    { id: "all", label: "All" },
    { id: "beauty", label: "Beauty" },
    { id: "fragrance", label: "Fragrance" },
    { id: "fashion", label: "Designer" },
    { id: "trainers", label: "Trainers" },
    { id: "travel", label: "Travel" },
    { id: "phone", label: "Phone & broadband" }
  ];
  var PAGE = 24;
  var state = { section: "all", q: "", min: 0, sort: "best", shown: PAGE, deals: [], codes: [] };
  var $ = function (id) { return document.getElementById(id); };

  /* ---------- storage (some browsers block it) ---------- */
  function load(k, f) { try { var v = localStorage.getItem(k); return v ? JSON.parse(v) : f; } catch (e) { return f; } }
  function store(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) {} }
  var saved = load("or_saved", {});

  /* ---------- helpers ---------- */
  function money(n, cur) {
    if (n == null || isNaN(n)) return "";
    var s;
    try { s = new Intl.NumberFormat("en-GB", { style: "currency", currency: cur || "GBP" }).format(n); }
    catch (e) { s = "£" + n.toFixed(2); }
    return s.replace(/\.00$/, "");
  }
  function pct(d) { return d.was && d.price && d.was > d.price ? Math.round((1 - d.price / d.was) * 100) : 0; }
  function esc(s) {
    return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c];
    });
  }
  function safeUrl(u) { return /^https?:\/\//i.test(u || "") ? u : "#"; }
  function ago(iso) {
    var t = Date.parse(iso); if (!t) return "";
    var m = Math.round((Date.now() - t) / 60000);
    if (m < 2) return "just now";
    if (m < 60) return m + " minutes ago";
    var h = Math.round(m / 60);
    if (h < 24) return h + (h === 1 ? " hour ago" : " hours ago");
    var d = Math.round(h / 24);
    return d + (d === 1 ? " day ago" : " days ago");
  }
  function day(iso) { var t = Date.parse(iso); return t ? new Date(t).toLocaleDateString("en-GB", { day: "numeric", month: "short" }) : ""; }
  var toastTimer;
  function toast(msg) {
    var el = $("toast"); el.textContent = msg; el.classList.add("show");
    clearTimeout(toastTimer); toastTimer = setTimeout(function () { el.classList.remove("show"); }, 2400);
  }
  function byId(id) { for (var i = 0; i < state.deals.length; i++) if (state.deals[i].id === id) return state.deals[i]; return null; }

  /* ---------- placeholder drawings, used only when a shop sends no image ---------- */
  var GLYPHS = {
    bottle: '<path d="M20 6h8v6h-8z"/><path d="M18 12h12v4H18z"/><path d="M17 16h14v24a2 2 0 0 1-2 2H19a2 2 0 0 1-2-2z"/><path d="M17 24h14"/>',
    lipstick: '<path d="M19 22h10v20H19z"/><path d="M21 22V12l6-6v16"/><path d="M19 30h10"/>',
    perfume: '<path d="M21 6h6v6h-6z"/><path d="M23 12v4M25 12v4"/><rect x="12" y="16" width="24" height="26" rx="3"/><path d="M18 26h12"/>',
    shoe: '<path d="M5 33c0-6 2-12 4-14l6 4c3 2 6 2 8 0l4 4c4 4 10 5 15 6 2 .5 3 2 3 4v2H5z"/><path d="M5 37h40"/><path d="M17 25l2 3M21 25l2 3"/>',
    top: '<path d="M17 7l-9 5 4 9 4-2v22h16V19l4 2 4-9-9-5c-1 3-4 5-7 5s-6-2-7-5z"/>',
    bag: '<path d="M10 18h28l-3 24H13z"/><path d="M18 18v-4a6 6 0 0 1 12 0v4"/>',
    device: '<rect x="18" y="6" width="12" height="36" rx="6"/><circle cx="24" cy="14" r="3"/><path d="M22 28h4"/>',
    plane: '<path d="M6 27l14-3 9-15c1-2 4-2 4 1l-3 13 10 3 4-4h3l-2 8 2 8h-3l-4-4-10 3 3 13c0 3-3 3-4 1l-9-15-14-3z" transform="rotate(-45 24 24) scale(.82) translate(5 5)"/>',
    phone: '<rect x="15" y="5" width="18" height="38" rx="3"/><path d="M22 38h4"/>',
    tag: '<path d="M8 8h16l18 18-16 16L8 24z"/><circle cx="16" cy="16" r="2.5"/>'
  };
  function glyphFor(d) {
    var t = ((d.name || "") + " " + (d.category || "")).toLowerCase();
    if (d.section === "travel") return "plane";
    if (d.section === "phone") return "phone";
    if (/parfum|toilette|perfume|cologne|fragrance|aftershave/.test(t)) return "perfume";
    if (/lipstick|lip |mascara|brow|blush|tint|foundation|concealer|palette/.test(t)) return "lipstick";
    if (/serum|moisturiser|cream|toner|treatment|oil|cleanser|mask|spf/.test(t)) return "bottle";
    if (/brush|device|dryer|straightener|electric/.test(t)) return "device";
    if (/trainer|sneaker|runner|boot|shoe|slide|loafer/.test(t)) return "shoe";
    if (/bag|tote|crossbody|backpack|wallet/.test(t)) return "bag";
    if (/shirt|tee|t-shirt|hoodie|jumper|jacket|coat|puffer|overshirt|jeans|knit|scarf|dress|trouser/.test(t)) return "top";
    return d.section === "beauty" ? "bottle" : d.section === "fragrance" ? "perfume" : d.section === "trainers" ? "shoe" : "tag";
  }
  function tile(d) {
    var art = '<svg viewBox="0 0 48 48" aria-hidden="true">' + GLYPHS[glyphFor(d)] + "</svg>";
    if (!d.image) return '<div class="tile">' + art + "</div>";
    return '<div class="tile"><img loading="lazy" alt="" src="' + esc(safeUrl(d.image)) + '" onerror="this.outerHTML=this.dataset.f" data-f="' + esc(art) + '"></div>';
  }

  /* ---------- price pieces ---------- */
  function prices(d) {
    if (d.priceText) return '<div class="price-line"><span class="now plain">' + esc(d.priceText) + "</span></div>";
    var p = pct(d);
    if (!p) return '<div class="price-line"><span class="now plain">' + money(d.price, d.currency) + "</span></div>";
    return '<div class="price-line"><span class="now"><span class="visually-hidden">Now </span>' + money(d.price, d.currency) + "</span>" +
      '<span class="was"><span class="visually-hidden">was </span>' + money(d.was, d.currency) + "</span>" +
      '<span class="pct">' + p + "% off</span></div>";
  }
  function spark(d, w, h) {
    var s = d.spark;
    if (!s || s.length < 2) return "";
    var lo = Math.min.apply(null, s), hi = Math.max.apply(null, s), span = hi - lo || 1;
    var pts = s.map(function (v, i) {
      var x = (i / (s.length - 1)) * w, y = 2 + (1 - (v - lo) / span) * (h - 4);
      return (i ? "L" : "M") + x.toFixed(1) + " " + y.toFixed(1);
    }).join(" ");
    var lastY = 2 + (1 - (s[s.length - 1] - lo) / span) * (h - 4);
    return '<svg class="spark" viewBox="0 0 ' + w + " " + h + '" width="' + w + '" height="' + h + '" role="img" aria-label="Price over the last ' + s.length + ' days"><path d="' + pts + '"/><circle cx="' + w + '" cy="' + lastY.toFixed(1) + '" r="2.5"/></svg>';
  }

  /* ---------- section navigation ---------- */
  function present() {
    var c = {}; state.deals.forEach(function (d) { c[d.section] = 1; });
    return SECTIONS.filter(function (s) { return s.id === "all" || c[s.id]; });
  }
  function renderNav() {
    var list = present();
    $("sectionNav").innerHTML = list.filter(function (s) { return s.id !== "all"; }).map(function (s) {
      return '<a href="#shop" data-section="' + s.id + '" aria-current="' + (state.section === s.id) + '">' + esc(s.label) + "</a>";
    }).join("") + '<a href="guides/">Guides</a>';
    $("tabs").innerHTML = list.map(function (s) {
      return '<button class="tab" role="tab" type="button" data-section="' + s.id + '" aria-selected="' + (state.section === s.id) + '">' + esc(s.label) + "</button>";
    }).join("");
    $("footSections").innerHTML = "<h3>Shop</h3>" + list.filter(function (s) { return s.id !== "all"; }).map(function (s) {
      return '<a href="#shop" data-section="' + s.id + '">' + esc(s.label) + "</a>";
    }).join("");
  }

  /* ---------- biggest drops ---------- */
  function renderDrops() {
    var top = state.deals.filter(function (d) { return d.price >= 15 && pct(d) > 0; })
      .sort(function (a, b) { return pct(b) - pct(a) || b.was - b.price - (a.was - a.price); }).slice(0, 5);
    if (!top.length) {
      // No product feeds yet: show the sales that are on now instead.
      var sales = state.deals.filter(function (d) { return d.priceText; }).slice(0, 6);
      if (!sales.length) { $("drops").innerHTML = '<li class="drop-empty">Today\'s biggest drops appear here once deals load.</li>'; return; }
      $("dropsTitle").textContent = "Sales on now";
      $("drops").innerHTML = sales.map(function (d) {
        return '<li><a class="drop sale-row" href="' + esc(safeUrl(d.url)) + '" target="_blank" rel="sponsored noopener">' + tile(d) +
          '<span><span class="drop-shop">' + esc(d.merchant) + '</span><span class="drop-name">' + esc(d.name) + "</span></span>" +
          '<span class="prices"><span class="now">' + esc(d.priceText) + "</span></span></a></li>";
      }).join("");
      return;
    }
    $("drops").innerHTML = top.map(function (d) {
      return '<li><a class="drop" href="' + esc(safeUrl(d.url)) + '" target="_blank" rel="sponsored noopener">' + tile(d) +
        '<span><span class="drop-shop">' + esc(d.merchant) + '</span><span class="drop-name">' + esc(d.name) + "</span></span>" +
        spark(d, 84, 28) +
        '<span class="prices"><span class="price-line"><span class="now">' + money(d.price, d.currency) + '</span><span class="was">' + money(d.was, d.currency) + "</span></span>" +
        '<span class="pct">' + pct(d) + "% off</span></span></a></li>";
    }).join("");
  }

  /* ---------- grid ---------- */
  function filtered() {
    var q = state.q.trim().toLowerCase();
    var list = state.deals.filter(function (d) {
      if (state.section !== "all" && d.section !== state.section) return false;
      if (state.min && pct(d) < state.min) return false;
      if (q && (d.name + " " + d.merchant + " " + (d.brand || "")).toLowerCase().indexOf(q) === -1) return false;
      return true;
    });
    var cmp = {
      best: function (a, b) { return pct(b) - pct(a); },
      new: function (a, b) { return (Date.parse(b.firstSeen) || 0) - (Date.parse(a.firstSeen) || 0); },
      low: function (a, b) { return (a.price || 0) - (b.price || 0); },
      high: function (a, b) { return (b.price || 0) - (a.price || 0); }
    }[state.sort];
    return list.sort(cmp);
  }
  var HEART = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 20s-7.5-4.6-7.5-10.2A4.3 4.3 0 0 1 12 7.2a4.3 4.3 0 0 1 7.5 2.6C19.5 15.4 12 20 12 20Z"/></svg>';
  var SHARE = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 15V4M8 8l4-4 4 4"/><path d="M6 12v7a1 1 0 0 0 1 1h10a1 1 0 0 0 1-1v-7"/></svg>';
  function card(d) {
    var on = !!saved[d.id];
    var flag = d.lowest30 ? '<span class="flag">Lowest in 30 days</span>' : (d.dropped ? '<span class="flag">Price just dropped</span>' : "");
    var note = d.note ? '<p class="card-note">' + esc(d.note) + "</p>" : "";
    return '<li class="card" id="deal-' + esc(d.id) + '">' +
      '<a class="card-link" href="' + esc(safeUrl(d.url)) + '" target="_blank" rel="sponsored noopener">' +
        '<div style="position:relative">' + tile(d) + flag + "</div>" +
        '<p class="card-shop">' + esc(d.merchant) + "</p>" +
        '<h3 class="card-name">' + esc(d.name) + "</h3>" + prices(d) + note +
      "</a>" +
      '<div class="card-tools">' +
        '<button type="button" class="mini" data-save="' + esc(d.id) + '" aria-pressed="' + on + '" aria-label="' + (on ? "Remove from saved" : "Save") + '">' + HEART + "</button>" +
        '<button type="button" class="mini" data-share="' + esc(d.id) + '" aria-label="Share">' + SHARE + "</button>" +
      "</div></li>";
  }
  function renderGrid() {
    var list = filtered();
    $("grid").innerHTML = list.length ? list.slice(0, state.shown).map(card).join("") :
      '<li class="empty">Nothing matches that. Try a smaller saving or another section.</li>';
    $("more").hidden = list.length <= state.shown;
    $("resultLine").textContent = list.length + (list.length === 1 ? " deal" : " deals");
  }
  function setSection(id) {
    state.section = id; state.shown = PAGE; renderNav(); renderGrid();
  }

  /* ---------- codes ---------- */
  function renderCodes() {
    var now = Date.now();
    var codes = state.codes.filter(function (c) { return !c.ends || Date.parse(c.ends) > now; })
      .sort(function (a, b) { return (Date.parse(a.ends) || 9e15) - (Date.parse(b.ends) || 9e15); });
    if (!codes.length) { $("codeList").innerHTML = '<li class="code"><p class="code-when">No live codes right now. New ones appear here as soon as brands send them.</p></li>'; return; }
    $("codeList").innerHTML = codes.map(function (c) {
      var left = c.ends ? (Date.parse(c.ends) - now) / 864e5 : null;
      var when = c.ends ? (left < 3 ? '<span class="soon">Ends ' + day(c.ends) + "</span>" : "Ends " + day(c.ends)) : "No end date";
      var action = c.code
        ? '<button type="button" class="code-btn" data-copy="' + esc(c.code) + '" data-url="' + esc(safeUrl(c.url)) + '">' + esc(c.code) + "<span>Copy and shop</span></button>"
        : '<a class="btn ghost" href="' + esc(safeUrl(c.url)) + '" target="_blank" rel="sponsored noopener">See offer</a>';
      return '<li class="code"><span class="code-shop">' + esc(c.merchant) + "</span>" +
        '<div><p class="code-what">' + esc(c.title) + '</p><p class="code-when">' + when + (c.terms ? ". " + esc(c.terms) : "") + "</p></div>" +
        action + "</li>";
    }).join("");
  }

  /* ---------- sales calendar (UK) ---------- */
  function renderCalendar() {
    var y = new Date().getFullYear();
    function mothersDay(yr) {
      var a = yr % 19, b = Math.floor(yr / 100), c = yr % 100, d = Math.floor(b / 4), e = b % 4, f = Math.floor((b + 8) / 25),
        g = Math.floor((b - f + 1) / 3), h = (19 * a + b - d - g + 15) % 30, i = Math.floor(c / 4), k = c % 4,
        l = (32 + 2 * e + 2 * i - h - k) % 7, m = Math.floor((a + 11 * h + 22 * l) / 451),
        mo = Math.floor((h + l - 7 * m + 114) / 31), dd = ((h + l - 7 * m + 114) % 31) + 1;
      var x = new Date(yr, mo - 1, dd); x.setDate(x.getDate() - 21); return x;
    }
    function blackFriday(yr) { var d = new Date(yr, 10, 30); while (d.getDay() !== 5) d.setDate(d.getDate() - 1); return d; }
    var ev = [];
    [y, y + 1].forEach(function (yr) {
      var bf = blackFriday(yr);
      ev.push(
        { s: new Date(yr, 0, 1), e: new Date(yr, 0, 31), t: "January sales", p: "The deepest fashion and beauty reductions of the year, often getting bigger through the month." },
        { s: new Date(yr, 1, 1), e: new Date(yr, 1, 14), t: "Valentine's", p: "Fragrance and beauty gift sets are reduced in the run-up." },
        { s: mothersDay(yr), e: mothersDay(yr), t: "Mother's Day", p: "Gift sets and fragrance offers in the two weeks before." },
        { s: new Date(yr, 5, 15), e: new Date(yr, 6, 31), t: "Summer sales", p: "Mid-season fashion and trainer reductions, and late holiday deals." },
        { s: bf, e: new Date(bf.getTime() + 3 * 864e5), t: "Black Friday to Cyber Monday", p: "Sitewide codes from most beauty and fashion shops." },
        { s: new Date(yr, 11, 26), e: new Date(yr, 11, 31), t: "Boxing Day sales", p: "Big designer and trainer reductions, many online from Christmas Day." }
      );
    });
    var today = new Date(); today.setHours(0, 0, 0, 0);
    var fmt = function (d) { return d.toLocaleDateString("en-GB", { day: "numeric", month: "short" }); };
    $("calList").innerHTML = ev.filter(function (x) { return x.e >= today; }).sort(function (a, b) { return a.s - b.s; }).slice(0, 6).map(function (x) {
      var now = x.s <= today && x.e >= today;
      var when = now ? "On now" : (+x.s === +x.e ? fmt(x.s) : fmt(x.s) + " to " + fmt(x.e));
      return '<li class="cal-item' + (now ? " is-now" : "") + '"><span class="cal-date">' + when + "</span><div><h3>" + esc(x.t) + "</h3><p>" + esc(x.p) + "</p></div></li>";
    }).join("");
  }

  /* ---------- saved ---------- */
  function savedCount() { var n = Object.keys(saved).length; $("savedCount").hidden = !n; $("savedCount").textContent = n; }
  function toggleSave(id) {
    var d = byId(id);
    if (saved[id]) { delete saved[id]; toast("Removed from saved"); }
    else if (d) { saved[id] = { name: d.name, merchant: d.merchant, image: d.image, url: d.url, section: d.section, priceWhenSaved: d.price, currency: d.currency }; toast("Saved. You'll see here if the price drops."); }
    store("or_saved", saved); savedCount();
    document.querySelectorAll('[data-save="' + CSS.escape(id) + '"]').forEach(function (b) {
      var on = !!saved[id]; b.setAttribute("aria-pressed", on); b.setAttribute("aria-label", on ? "Remove from saved" : "Save");
    });
  }
  function renderSaved() {
    var ids = Object.keys(saved);
    $("shareSaved").hidden = !ids.length;
    if (!ids.length) { $("savedList").innerHTML = '<li class="drawer-note" style="padding:16px 0">Nothing saved yet. Tap the heart on any product to keep it here.</li>'; return; }
    $("savedList").innerHTML = ids.map(function (id) {
      var s = saved[id], live = byId(id), line;
      if (!live) line = "<p>No longer reduced</p>";
      else if (live.price < s.priceWhenSaved) line = '<p class="drop-note">Down ' + money(s.priceWhenSaved - live.price, s.currency) + " since you saved it: " + money(live.price, s.currency) + "</p>";
      else line = "<p>" + money(live.price, s.currency) + "</p>";
      return '<li class="saved-item">' + tile({ image: s.image, name: s.name, section: s.section }) +
        '<div><p class="drop-shop">' + esc(s.merchant) + '</p><p><a href="' + esc(safeUrl(live ? live.url : s.url)) + '" target="_blank" rel="sponsored noopener">' + esc(s.name) + "</a></p>" + line + "</div>" +
        '<button type="button" class="mini" data-save="' + esc(id) + '" aria-pressed="true" aria-label="Remove from saved">' + HEART + "</button></li>";
    }).join("");
  }

  /* ---------- sharing ---------- */
  function copy(text, msg) {
    if (navigator.clipboard) navigator.clipboard.writeText(text).then(function () { toast(msg); }, function () { toast(text); });
    else toast(text);
  }
  function share(title, url) {
    if (navigator.share) navigator.share({ title: title, url: url }).catch(function () {});
    else copy(url, "Link copied");
  }
  function here() { return location.origin + location.pathname; }

  /* ---------- events ---------- */
  document.addEventListener("click", function (e) {
    var t = e.target.closest("button, a"); if (!t) return;
    if (t.dataset.section) { if (t.tagName === "A") e.preventDefault(); setSection(t.dataset.section); if (t.tagName === "A") $("shop").scrollIntoView({ behavior: "smooth" }); }
    else if (t.dataset.save) { toggleSave(t.dataset.save); if ($("savedDialog").open) renderSaved(); }
    else if (t.dataset.share) {
      var d = byId(t.dataset.share);
      if (d) share(d.name + (pct(d) ? ", " + pct(d) + "% off" : "") + " at " + d.merchant, here() + "?deal=" + encodeURIComponent(d.id));
    }
    else if (t.dataset.copy) {
      copy(t.dataset.copy, "Code copied. Opening the shop");
      if (t.dataset.url !== "#") setTimeout(function () { window.open(t.dataset.url, "_blank", "noopener"); }, 450);
    }
    else if (t.id === "more") { state.shown += PAGE; renderGrid(); }
    else if (t.id === "searchBtn") { $("shop").scrollIntoView({ behavior: "smooth" }); setTimeout(function () { $("q").focus(); }, 350); }
    else if (t.id === "openSaved") { renderSaved(); $("savedDialog").showModal(); }
    else if (t.id === "closeSaved") { $("savedDialog").close(); }
    else if (t.id === "shareSaved") {
      var text = "My Off Retail list:\n" + Object.keys(saved).map(function (id) { return "- " + saved[id].name + " (" + saved[id].merchant + ")"; }).join("\n") + "\n" + here();
      if (navigator.share) navigator.share({ title: "My Off Retail list", text: text }).catch(function () {}); else copy(text, "List copied");
    }
  });
  $("savedDialog").addEventListener("click", function (e) { if (e.target === this) this.close(); });
  var qt;
  $("q").addEventListener("input", function (e) { clearTimeout(qt); qt = setTimeout(function () { state.q = e.target.value; state.shown = PAGE; renderGrid(); }, 120); });
  $("sort").addEventListener("change", function (e) { state.sort = e.target.value; renderGrid(); });
  $("min").addEventListener("change", function (e) { state.min = +e.target.value; state.shown = PAGE; renderGrid(); });

  /* ---------- install as an app ---------- */
  var prompt = null;
  var standalone = window.matchMedia("(display-mode: standalone)").matches || navigator.standalone;
  window.addEventListener("beforeinstallprompt", function (e) { e.preventDefault(); prompt = e; if (!standalone) $("install").hidden = false; });
  if (/iphone|ipad|ipod/i.test(navigator.userAgent) && !standalone) {
    $("install").hidden = false; $("installBtn").hidden = true;
    $("installHow").textContent = "In Safari, tap Share, then Add to Home Screen. It opens like an app.";
  }
  $("installBtn").addEventListener("click", function () {
    if (!prompt) return; prompt.prompt();
    prompt.userChoice.finally(function () { prompt = null; $("install").hidden = true; });
  });
  if ("serviceWorker" in navigator && location.protocol === "https:") navigator.serviceWorker.register("sw.js").catch(function () {});

  /* ---------- load ---------- */
  function getJSON(p) { return fetch(p, { cache: "no-cache" }).then(function (r) { if (!r.ok) throw new Error(p); return r.json(); }); }
  Promise.all([getJSON("data/deals.json"), getJSON("data/codes.json").catch(function () { return { codes: [] }; })])
    .then(function (r) {
      var data = r[0];
      state.deals = (data.deals || []).filter(function (d) { return d && d.id && d.url; });
      state.codes = r[1].codes || [];
      $("sampleNote").hidden = !data.sample;
      $("checked").innerHTML = '<span class="long">Every price checked with the shop every six hours. </span>Last check ' + esc(ago(data.updatedAt)) + ".";
      $("dropsWhen").textContent = "Updated " + ago(data.updatedAt);
      var target = new URLSearchParams(location.search).get("deal");
      if (target) state.shown = 1e6;
      renderNav(); renderDrops(); renderGrid(); renderCodes(); renderCalendar(); savedCount();
      if (target) { var el = $("deal-" + target); if (el) { el.classList.add("is-target"); el.scrollIntoView({ block: "center" }); } }
      var drops = Object.keys(saved).filter(function (id) { var l = byId(id); return l && l.price < saved[id].priceWhenSaved; }).length;
      if (drops) toast(drops + (drops === 1 ? " saved item is" : " saved items are") + " cheaper than when you saved it");
    })
    .catch(function () {
      $("checked").textContent = "We couldn't load the deals just now. Check your connection and refresh.";
      renderCalendar();
    });
})();
