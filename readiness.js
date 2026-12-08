/* =========================================================
   Readiness scorecard engine
   Used by commercial-readiness.html and development-readiness.html.
   Each page sets window.PC_QUIZ before loading this file:

   {
     id: "commercial",
     subject: "Commercial readiness scorecard",
     questions: [
       { id, cat, q, help?, type: "radio"|"check", options: [
           { v: "label", p: points, good?: "strength text", tip?: "gap text" }
         ], max?: number,            // check questions: points cap
         derive?: function(answers)  // optional: returns {p, max, good, tip}
       }
     ],
     cats: { key: "Label" },
     bands: [ { min, label, lead, next } ],   // highest min first
     ctas: [ { href, label, ghost? } ]
   }

   One question per screen. Radio questions advance on click; checkbox
   questions and the details screen have a Next button. No progress bar
   or question count, by design. The score is only shown after the lead
   has been accepted by /api/enquire (Turnstile checked server-side).
   ========================================================= */
(function () {
  "use strict";

  var Q = window.PC_QUIZ;
  if (!Q) return;

  var root = document.getElementById("quiz");
  var stage = document.getElementById("quizStage");
  var backBtn = document.getElementById("quizBack");
  var nextBtn = document.getElementById("quizNext");
  var nav = document.getElementById("quizNav");
  var main = document.getElementById("main");

  var TURNSTILE_SITE_KEY = "0x4AAAAAAGR2ENzdiprSVls5";
  var MIN_FILL_MS = 12000;
  var loadedAt = Date.now();

  var answers = {};             /* id -> string (radio) | string[] (check) */
  var questions = Q.questions;
  var current = Q.intro ? -1 : 0; /* -1 = start screen, 0..n-1 = questions, n = details */
  var detailsIdx = questions.length;
  var turnstile = { token: "", rendered: false, el: null };
  var sending = false;
  var details = { Name: "", Email: "", Phone: "", State: "", Message: "" };

  function esc(s) {
    return String(s).replace(/[&<>"']/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c];
    });
  }

  /* ---------------- scoring ---------------- */
  function optOf(q, v) {
    for (var i = 0; i < q.options.length; i++) if (q.options[i].v === v) return q.options[i];
    return null;
  }

  function scoreQuestion(q) {
    if (q.derive) return q.derive(answers);
    var a = answers[q.id];
    if (q.type === "check") {
      var picked = Array.isArray(a) ? a : [];
      var sum = 0;
      picked.forEach(function (v) { var o = optOf(q, v); if (o) sum += o.p; });
      var max = q.max || q.options.reduce(function (t, o) { return t + Math.max(0, o.p); }, 0);
      var p = Math.min(sum, max);
      var r = { p: p, max: max };
      if (q.good && p / max >= 0.7) r.good = q.good;
      if (q.tip && p / max < 0.7) {
        var missing = q.options.filter(function (o) { return o.p > 0 && picked.indexOf(o.v) === -1; })
          .map(function (o) { return o.short || o.v; });
        r.tip = q.tip.replace("{missing}", missing.join(", ").toLowerCase());
      }
      return r;
    }
    var o = optOf(q, a);
    if (!o || o.p == null) return null;
    var m = q.options.reduce(function (t, x) { return Math.max(t, x.p == null ? 0 : x.p); }, 0);
    return { p: o.p, max: m, good: o.good, tip: o.tip };
  }

  function results() {
    var cats = {};
    var total = 0, max = 0, goods = [], tips = [];
    questions.forEach(function (q) {
      var r = scoreQuestion(q);
      if (!r || !r.max) return;
      total += r.p; max += r.max;
      if (q.cat) {
        cats[q.cat] = cats[q.cat] || { p: 0, max: 0 };
        cats[q.cat].p += r.p; cats[q.cat].max += r.max;
      }
      var ratio = r.p / r.max;
      if (r.good && ratio >= 0.7) goods.push({ t: r.good, w: r.max * ratio });
      if (r.tip && ratio < 0.7) tips.push({ t: r.tip, w: r.max * (1 - ratio) });
    });
    var score = max ? Math.round((total / max) * 100) : 0;
    var band = Q.bands[Q.bands.length - 1];
    for (var i = 0; i < Q.bands.length; i++) { if (score >= Q.bands[i].min) { band = Q.bands[i]; break; } }
    goods.sort(function (a, b) { return b.w - a.w; });
    tips.sort(function (a, b) { return b.w - a.w; });
    return { score: score, band: band, cats: cats, goods: goods.slice(0, 4), tips: tips.slice(0, 4) };
  }

  /* ---------------- rendering ---------------- */
  function renderQuestion(i) {
    var q = questions[i];
    var a = answers[q.id];
    var type = q.type === "check" ? "checkbox" : "radio";
    var html = '<fieldset class="quiz-step" data-q="' + esc(q.id) + '">' +
      '<legend class="quiz-q">' + esc(q.q) + "</legend>" +
      (q.help ? '<p class="quiz-help">' + esc(q.help) + "</p>" : "") +
      '<div class="opts"' + (type === "radio" ? ' role="radiogroup"' : "") + ">";
    q.options.forEach(function (o, k) {
      var checked = type === "radio" ? a === o.v : Array.isArray(a) && a.indexOf(o.v) !== -1;
      html += '<label class="opt"><input type="' + type + '" name="q_' + esc(q.id) + '" value="' + esc(o.v) + '"' +
        (checked ? " checked" : "") + ' data-k="' + k + '" /><span>' + esc(o.v) + "</span></label>";
    });
    html += "</div></fieldset>";
    stage.innerHTML = html;

    var inputs = stage.querySelectorAll("input");
    Array.prototype.forEach.call(inputs, function (inp) {
      inp.addEventListener("change", function () {
        if (type === "radio") {
          answers[q.id] = inp.value;
          refreshNav();
        } else {
          answers[q.id] = Array.prototype.filter.call(inputs, function (x) { return x.checked; })
            .map(function (x) { return x.value; });
          refreshNav();
        }
      });
    });
    var first = stage.querySelector("input:checked") || inputs[0];
    if (first) first.focus({ preventScroll: true });
  }

  var STATES = ["Queensland", "New South Wales", "Victoria", "Western Australia", "South Australia",
    "Tasmania", "Australian Capital Territory", "Northern Territory", "Outside Australia"];

  function renderDetails() {
    var opts = '<option value="" disabled' + (details.State ? "" : " selected") + ">Select your state</option>" +
      STATES.map(function (s) { return "<option" + (details.State === s ? " selected" : "") + ">" + s + "</option>"; }).join("");
    stage.innerHTML =
      '<div class="quiz-step">' +
      '<p class="quiz-q">See where you stand and get your readiness report</p>' +
      '<p class="quiz-help">Add your details to unlock your score, what\'s working for you, the gaps to close and a PDF readiness report to download.</p>' +
      '<div class="q q-contact">' +
      '<div class="field"><label for="qName">Name</label><input type="text" id="qName" autocomplete="name" required value="' + esc(details.Name) + '" /></div>' +
      '<div class="field"><label for="qEmail">Email</label><input type="email" id="qEmail" autocomplete="email" required value="' + esc(details.Email) + '" /></div>' +
      '<div class="field"><label for="qPhone">Phone</label><input type="tel" id="qPhone" autocomplete="tel" required value="' + esc(details.Phone) + '" /></div>' +
      '<div class="field"><label for="qState">Which state do you live in?</label><select id="qState" autocomplete="address-level1" required>' + opts + "</select></div>" +
      '<input type="text" id="qHp" tabindex="-1" autocomplete="off" aria-hidden="true" class="hp" />' +
      '<div class="field" id="turnstileBox" hidden></div>' +
      '<p class="form-note" id="qNote" aria-live="polite"></p>' +
      "</div>" +
      '<p class="form-fineprint">I\'ll only use your details to follow up on your score.</p>' +
      "</div>";

    var map = { qName: "Name", qEmail: "Email", qPhone: "Phone", qState: "State" };
    Object.keys(map).forEach(function (id) {
      var el = document.getElementById(id);
      var h = function () { details[map[id]] = el.value; refreshNav(); };
      el.addEventListener("input", h);
      el.addEventListener("change", h);
    });
    turnstile.rendered = false;
    turnstile.token = "";
    renderTurnstile();
    document.getElementById("qName").focus({ preventScroll: true });
  }

  function renderTurnstile() {
    if (!TURNSTILE_SITE_KEY || turnstile.rendered || !window.turnstile) return;
    var box = document.getElementById("turnstileBox");
    if (!box) return;
    turnstile.rendered = true;
    turnstile.el = box;
    box.hidden = false;
    window.turnstile.render(box, {
      sitekey: TURNSTILE_SITE_KEY,
      theme: "dark",
      size: "flexible",
      "refresh-expired": "auto",
      callback: function (t) { turnstile.token = t; refreshNav(); },
      "expired-callback": function () { turnstile.token = ""; refreshNav(); },
      "error-callback": function () { turnstile.token = ""; refreshNav(); }
    });
  }
  if (TURNSTILE_SITE_KEY) {
    window.onTurnstileLoad = function () { if (current === detailsIdx) renderTurnstile(); };
    var ts = document.createElement("script");
    ts.src = "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit&onload=onTurnstileLoad";
    ts.async = true;
    document.head.appendChild(ts);
  }

  function detailsValid() {
    var email = details.Email.trim();
    return details.Name.trim() && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) &&
      details.Phone.replace(/\D/g, "").length >= 8 && details.State;
  }

  function stepValid() {
    if (current === detailsIdx) return !!detailsValid() && (!TURNSTILE_SITE_KEY || !!turnstile.token) && !sending;
    var q = questions[current];
    var a = answers[q.id];
    if (q.type === "check") return true;      /* "none of these" is a valid answer */
    return !!a;
  }

  function refreshNav() {
    /* Back and Next always sit side by side. Nothing moves on by itself:
       Next lights up once the question is answered. Back on the first
       question returns to the start screen. */
    backBtn.hidden = false;
    nextBtn.hidden = false;
    nextBtn.textContent = current === detailsIdx ? (sending ? "Working it out…" : "See my score") : "Next";
    nextBtn.disabled = !stepValid();
    nav.hidden = false;
  }

  /* Start screen: the hook. Nothing is asked until they click Start. */
  function renderIntro() {
    var I = Q.intro;
    stage.innerHTML =
      '<div class="quiz-step quiz-intro">' +
      '<p class="kicker">' + esc(I.kicker) + "</p>" +
      '<h2 class="quiz-intro-head">' + esc(I.title) + "</h2>" +
      '<p class="quiz-help">' + esc(I.text) + "</p>" +
      '<ul class="quiz-intro-list">' + I.points.map(function (p) { return "<li>" + esc(p) + "</li>"; }).join("") + "</ul>" +
      '<button type="button" class="btn btn-accent quiz-start" id="quizStart">' + esc(I.button) + "</button>" +
      '<p class="form-fineprint quiz-intro-meta">' + esc(I.meta) + "</p>" +
      "</div>";
    document.getElementById("quizStart").addEventListener("click", start);
  }

  function start() {
    if (current !== -1) return;
    loadedAt = Date.now();
    current = 0;
    if (main) main.classList.add("quiz-started");
    render();
  }

  /* Phone-only button under the headline: start and jump to the card */
  var jump = document.getElementById("quizJump");
  if (jump) jump.addEventListener("click", function (e) {
    e.preventDefault();
    start();
    root.scrollIntoView({ behavior: "smooth", block: "start" });
  });

  function render() {
    if (current === -1) { renderIntro(); nav.hidden = true; return; }
    if (current === detailsIdx) renderDetails();
    else renderQuestion(current);
    refreshNav();
  }

  function go(dir) {
    var n = current + dir;
    if (n === -1) { current = -1; if (main) main.classList.remove("quiz-started"); render(); return; }
    if (n < 0 || n > detailsIdx) return;
    if (dir > 0 && !stepValid()) return;
    current = n;
    render();
    /* keep the card in view on phones */
    var top = root.getBoundingClientRect().top;
    if (top < 0 || top > window.innerHeight * 0.6) root.scrollIntoView({ behavior: "smooth", block: "start" });
  }

  backBtn.addEventListener("click", function () { go(-1); });
  nextBtn.addEventListener("click", function () {
    if (current === detailsIdx) submit();
    else go(1);
  });

  /* ---------------- submit ---------------- */
  function note(msg) {
    var el = document.getElementById("qNote");
    if (el) { el.textContent = msg || ""; el.className = "form-note" + (msg ? " is-bad" : ""); }
  }

  function answerText(q) {
    var a = answers[q.id];
    if (Array.isArray(a)) return a.length ? a.join(", ") : "None of these";
    return a || "";
  }

  function submit() {
    if (!stepValid() || sending) return;
    var hp = document.getElementById("qHp");
    var R = results();
    if (hp && hp.value) { showResults(R); return; }
    if (Date.now() - loadedAt < MIN_FILL_MS) { showResults(R); return; }   /* bot speed: show, send nothing */

    var text = details.Message + " " + details.Name;
    if (/https?:\/\/|www\./i.test(text)) {
      note("Please remove any links from your message and try again.");
      return;
    }

    sending = true;
    refreshNav();
    note("");

    var data = {
      _subject: Q.subject + ": " + R.score + "/100 (" + R.band.label + ")",
      Scorecard: Q.subject,
      Score: R.score + "/100",
      Band: R.band.label
    };
    Object.keys(Q.cats).forEach(function (k) {
      var c = R.cats[k];
      if (c && c.max) data["Score: " + Q.cats[k]] = Math.round((c.p / c.max) * 100) + "%";
    });
    questions.forEach(function (q) { data[q.short || q.q] = answerText(q); });
    data.Name = details.Name.trim();
    data.Email = details.Email.trim();
    data.Phone = details.Phone.trim();
    data.State = details.State;
    if (details.Message.trim()) data.Message = details.Message.trim();
    if (turnstile.token) data["cf-turnstile-response"] = turnstile.token;

    fetch("/api/enquire", {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify(data)
    }).then(function (r) {
      return r.json().catch(function () { return { ok: false }; });
    }).then(function (res) {
      if (res && res.ok) {
        if (window.pcTrack) {
          window.pcTrack("Lead", { content_name: Q.subject, content_category: "Scorecard", value: R.score });
          window.pcTrack("CompleteRegistration", { content_name: Q.subject, status: R.band.label });
        }
        showResults(R); return;
      }
      var msg = "Sorry, that didn't go through. Please try again in a moment.";
      if (res && res.reason === "email") msg = "That email address doesn't look right. Please check it.";
      if (res && res.reason === "spam") msg = "Your message looks like advertising or contains a link. Please reword it.";
      if (res && res.reason === "captcha") msg = "The security check expired. Please tick it again.";
      if (res && res.reason === "rate") msg = "Too many attempts. Please wait a minute and try again.";
      fail(msg);
    }).catch(function () {
      fail("Sorry, that didn't go through. Please check your connection and try again.");
    });
  }

  function fail(msg) {
    sending = false;
    if (turnstile.rendered && window.turnstile && turnstile.el) {
      turnstile.token = "";
      window.turnstile.reset(turnstile.el);
    }
    refreshNav();
    note(msg);
  }

  /* ---------------- results ---------------- */
  function showResults(R) {
    sending = false;
    nav.hidden = true;
    if (main) main.classList.add("quiz-done");
    var C = 2 * Math.PI * 52;
    var catsHtml = Object.keys(Q.cats).map(function (k) {
      var c = R.cats[k];
      if (!c || !c.max) return "";
      var pct = Math.round((c.p / c.max) * 100);
      return '<div class="rs-cat"><div class="rs-cat-top"><span>' + esc(Q.cats[k]) + "</span><span>" + pct + "%</span></div>" +
        '<div class="rs-cat-bar"><span style="width:' + pct + '%"></span></div></div>';
    }).join("");
    var list = function (arr, cls) {
      return arr.length ? '<ul class="rs-list ' + cls + '">' + arr.map(function (x) { return "<li>" + esc(x.t) + "</li>"; }).join("") + "</ul>"
        : '<p class="rs-empty">' + (cls === "is-good" ? "Nothing standing out yet, which is normal at the start." : "No big gaps. Nice work.") + "</p>";
    };
    var first = details.Name.trim().split(/\s+/)[0];
    stage.innerHTML =
      '<div class="rs" tabindex="-1" id="rs">' +
      '<div class="rs-head">' +
      '<div class="rs-ring" role="img" aria-label="Score ' + R.score + ' out of 100">' +
      '<svg viewBox="0 0 120 120" aria-hidden="true"><circle cx="60" cy="60" r="52" class="rs-ring-bg"/>' +
      '<circle cx="60" cy="60" r="52" class="rs-ring-fg" stroke-dasharray="' + C.toFixed(1) + '" stroke-dashoffset="' + C.toFixed(1) + '" data-off="' + (C * (1 - R.score / 100)).toFixed(1) + '"/></svg>' +
      '<div class="rs-num"><strong>' + R.score + "</strong><span>/ 100</span></div></div>" +
      '<div><p class="kicker">' + esc(first ? first + ", your result" : "Your result") + "</p>" +
      '<h2 class="rs-band">' + esc(R.band.label) + "</h2>" +
      '<p class="rs-lead">' + esc(R.band.lead) + "</p></div></div>" +
      '<div class="rs-cats">' + catsHtml + "</div>" +
      '<div class="rs-cols"><div><h3>What\'s working for you</h3>' + list(R.goods, "is-good") + "</div>" +
      "<div><h3>What to work on</h3>" + list(R.tips, "is-tip") + "</div></div>" +
      (Q.pdf ? '<div class="rs-pdf"><div><h3>Your readiness report</h3><p>Your score, the breakdown and every answer in a PDF to keep or share with your broker and accountant.</p></div>' +
        '<button type="button" class="btn btn-accent" id="rsPdf">Download my PDF report</button><p class="form-note" id="rsPdfNote"></p></div>' : "") +
      '<div class="rs-next"><h3>Next step</h3><p>' + esc(R.band.next) + "</p>" +
      '<div class="rs-ctas">' + Q.ctas.map(function (c) {
        return '<a class="btn ' + (c.ghost ? "btn-ghost" : "btn-accent") + '" href="' + esc(c.href) + '">' + esc(c.label) + "</a>";
      }).join("") + "</div></div>" +
      '<p class="form-fineprint">A general guide only, based on your answers. It isn\'t financial, lending or tax advice, and it doesn\'t assess your borrowing capacity. Speak to your broker and accountant before you commit.</p>' +
      "</div>";
    var rs = document.getElementById("rs");
    var pdfBtn = document.getElementById("rsPdf");
    if (pdfBtn) pdfBtn.addEventListener("click", function () {
      var pdfNote = document.getElementById("rsPdfNote");
      try {
        if (!makePdf(R)) throw new Error("no jsPDF");
        if (pdfNote) { pdfNote.textContent = "Downloaded. Check your downloads folder."; pdfNote.className = "form-note"; }
      } catch (e) {
        if (pdfNote) { pdfNote.textContent = "The PDF didn't load. Check your connection and try again."; pdfNote.className = "form-note is-bad"; }
      }
    });
    root.scrollIntoView({ behavior: "smooth", block: "start" });
    rs.focus({ preventScroll: true });
    requestAnimationFrame(function () {
      requestAnimationFrame(function () {
        var fg = stage.querySelector(".rs-ring-fg");
        if (fg) fg.setAttribute("stroke-dashoffset", fg.getAttribute("data-off"));
      });
    });
  }

  /* ---------------- PDF report ----------------
     Same look as the calculator PDFs: brand bar, "THE BOTTOM LINE" box
     first, then the category breakdown, the lists, the next step and
     every answer. Built in the browser with jsPDF; nothing is uploaded. */
  function makePdf(R) {
    if (!window.jspdf || !window.jspdf.jsPDF) return false;
    var doc = new window.jspdf.jsPDF({ unit: "pt", format: "a4" });
    var W = doc.internal.pageSize.getWidth(), H = doc.internal.pageSize.getHeight();
    var L = 48, y = 56, BLUE = [95, 161, 208];
    var clean = window.pcPdf ? window.pcPdf.clean : function (t) { return String(t).replace(/[\u2013\u2014]/g, "-").replace(/[^\x20-\x7E]/g, ""); };
    var name = details.Name.trim();
    var date = new Date().toLocaleDateString("en-AU", { day: "numeric", month: "long", year: "numeric" });

    function room(h) { if (y + h > H - 60) { doc.addPage(); y = 56; } }
    function section(title) {
      room(60);
      doc.setFont("helvetica", "bold"); doc.setFontSize(11); doc.setTextColor(20);
      doc.text(title, L, y); y += 7;
      doc.setDrawColor(220); doc.setLineWidth(0.5); doc.line(L, y, W - L, y); y += 17;
    }
    function para(text, size, color) {
      doc.setFont("helvetica", "normal"); doc.setFontSize(size || 10); doc.setTextColor(color == null ? 50 : color);
      var lines = doc.splitTextToSize(clean(text), W - 2 * L);
      room(lines.length * 14);
      doc.text(lines, L, y, { lineHeightFactor: 1.3 }); y += lines.length * 13.5 + 6;
    }
    function bullets(arr, empty, rgb) {
      if (!arr.length) { para(empty, 10, 110); return; }
      arr.forEach(function (x) {
        doc.setFont("helvetica", "normal"); doc.setFontSize(10);
        var lines = doc.splitTextToSize(clean(x.t), W - 2 * L - 16);
        room(lines.length * 14 + 4);
        doc.setFillColor(rgb[0], rgb[1], rgb[2]); doc.circle(L + 3, y - 3.5, 2.2, "F");
        doc.setTextColor(50); doc.text(lines, L + 14, y, { lineHeightFactor: 1.3 });
        y += lines.length * 13.5 + 6;
      });
    }

    /* header, as on the calculator reports */
    doc.setFillColor(BLUE[0], BLUE[1], BLUE[2]); doc.rect(0, 0, W, 6, "F");
    doc.setFont("helvetica", "bold"); doc.setFontSize(9); doc.setTextColor(BLUE[0], BLUE[1], BLUE[2]);
    doc.text("PROJECT CARTER", L, y);
    doc.setFont("helvetica", "normal"); doc.setTextColor(120);
    doc.text("Developer & Value-Add Investor", W - L, y, { align: "right" });
    doc.setDrawColor(BLUE[0], BLUE[1], BLUE[2]); doc.setLineWidth(1.2); doc.line(L, y + 12, W - L, y + 12);
    doc.setTextColor(20); doc.setFont("helvetica", "bold"); doc.setFontSize(20);
    doc.text(clean(Q.pdf.title), L, y + 44);
    doc.setFont("helvetica", "normal"); doc.setFontSize(10); doc.setTextColor(110);
    doc.text(clean("Prepared for " + (name || "you") + "   |   " + date), L, y + 61);
    y += 100;

    /* score ring stand-in: big number beside the band */
    doc.setDrawColor(225); doc.setLineWidth(7); doc.circle(L + 38, y + 24, 34, "S");
    doc.setDrawColor(BLUE[0], BLUE[1], BLUE[2]);
    var steps = Math.round(R.score * 0.72);
    for (var s = 0; s < steps; s++) {
      var a1 = -Math.PI / 2 + (s / 72) * 2 * Math.PI, a2 = -Math.PI / 2 + ((s + 1) / 72) * 2 * Math.PI;
      doc.line(L + 38 + 34 * Math.cos(a1), y + 24 + 34 * Math.sin(a1), L + 38 + 34 * Math.cos(a2), y + 24 + 34 * Math.sin(a2));
    }
    doc.setLineWidth(0.5);
    doc.setFont("helvetica", "bold"); doc.setFontSize(24); doc.setTextColor(20);
    doc.text(String(R.score), L + 38, y + 30, { align: "center" });
    doc.setFont("helvetica", "normal"); doc.setFontSize(8); doc.setTextColor(120);
    doc.text("/ 100", L + 38, y + 42, { align: "center" });
    doc.setFont("helvetica", "bold"); doc.setFontSize(18); doc.setTextColor(30, 80, 120);
    doc.text(clean(R.band.label), L + 96, y + 18);
    doc.setFont("helvetica", "normal"); doc.setFontSize(10); doc.setTextColor(50);
    var leadLines = doc.splitTextToSize(clean(R.band.lead), W - L - (L + 96));
    doc.text(leadLines, L + 96, y + 36, { lineHeightFactor: 1.3 });
    y += Math.max(80, 36 + leadLines.length * 13.5) + 16;

    /* the answer first, in plain words */
    var weakest = null, strongest = null;
    Object.keys(Q.cats).forEach(function (k) {
      var c = R.cats[k]; if (!c || !c.max) return;
      var p = c.p / c.max;
      if (!weakest || p < weakest.p) weakest = { k: k, p: p };
      if (!strongest || p > strongest.p) strongest = { k: k, p: p };
    });
    var bottom = "You scored " + R.score + " out of 100 (" + R.band.label + ").";
    if (strongest && weakest && strongest.k !== weakest.k)
      bottom += " Your strongest area is " + Q.cats[strongest.k].toLowerCase() + " (" + Math.round(strongest.p * 100) + "%) and the one to work on first is " + Q.cats[weakest.k].toLowerCase() + " (" + Math.round(weakest.p * 100) + "%).";
    if (window.pcPdf) y = window.pcPdf.bottomLine(doc, L, y + 6, bottom);
    else para(bottom, 11, 30);
    y += 8;

    section("Your score by area");
    Object.keys(Q.cats).forEach(function (k) {
      var c = R.cats[k]; if (!c || !c.max) return;
      var pct = Math.round((c.p / c.max) * 100);
      room(28);
      doc.setFont("helvetica", "normal"); doc.setFontSize(10); doc.setTextColor(50);
      doc.text(clean(Q.cats[k]), L, y);
      doc.setFont("helvetica", "bold"); doc.setTextColor(20);
      doc.text(pct + "%", W - L, y, { align: "right" });
      var bx = L + 150, bw = W - L - 40 - bx;
      doc.setFillColor(232, 236, 242); doc.roundedRect(bx, y - 7, bw, 7, 3, 3, "F");
      if (pct > 0) { doc.setFillColor(BLUE[0], BLUE[1], BLUE[2]); doc.roundedRect(bx, y - 7, Math.max(6, bw * pct / 100), 7, 3, 3, "F"); }
      y += 22;
    });
    y += 6;

    section("What's working for you");
    bullets(R.goods, "Nothing standing out yet, which is normal at the start.", [63, 170, 130]);
    y += 6;
    section("What to work on first");
    bullets(R.tips, "No big gaps. Nice work.", [214, 150, 50]);
    y += 6;
    section("Next step");
    para(R.band.next, 10, 50);
    y += 6;

    section("Your answers");
    questions.forEach(function (q) {
      var v = clean(answerText(q) || "-");
      doc.setFontSize(10);
      var lines = doc.splitTextToSize(v, W - 2 * L - 200);
      room(lines.length * 14 + 4);
      doc.setFont("helvetica", "normal"); doc.setTextColor(90);
      doc.text(clean(q.short || q.q), L, y);
      doc.setFont("helvetica", "bold"); doc.setTextColor(20);
      doc.text(lines, W - L, y, { align: "right", lineHeightFactor: 1.3 });
      y += lines.length * 13.5 + 5;
    });
    y += 10;

    /* call to action */
    room(70);
    doc.setFillColor(234, 242, 248); doc.roundedRect(L, y, W - 2 * L, 54, 4, 4, "F");
    doc.setFillColor(BLUE[0], BLUE[1], BLUE[2]); doc.rect(L, y, 4, 54, "F");
    doc.setFont("helvetica", "bold"); doc.setFontSize(11); doc.setTextColor(30, 80, 120);
    doc.text("Want a second opinion on your result?", L + 16, y + 21);
    doc.setFont("helvetica", "normal"); doc.setFontSize(10); doc.setTextColor(50);
    doc.text("Talk it through with me at projectcarter.com.au/enquire", L + 16, y + 38);
    doc.link(L, y, W - 2 * L, 54, { url: "https://www.projectcarter.com.au/enquire" });
    y += 74;

    para("A general guide only, based on your answers. It isn't financial, lending or tax advice, and it doesn't assess your borrowing capacity. Speak to your broker and accountant before you commit.", 8, 130);

    /* page numbers */
    var n = doc.getNumberOfPages();
    for (var i = 1; i <= n; i++) {
      doc.setPage(i); doc.setFont("helvetica", "normal"); doc.setFontSize(8); doc.setTextColor(150);
      doc.text("projectcarter.com.au", L, H - 28);
      doc.text("Page " + i + " of " + n, W - L, H - 28, { align: "right" });
    }

    var who = name ? "-" + name.replace(/[^A-Za-z0-9]+/g, "-").replace(/^-|-$/g, "") : "";
    doc.save(Q.pdf.file + who + ".pdf");
    return true;
  }

  /* expose for testing in the console */
  window.PC_QUIZ_DEBUG = { answers: answers, results: results, details: details, pdf: function () { return makePdf(results()); }, show: function () { showResults(results()); } };

  render();
})();
