/* Wits & Wagers: one device. Two versions, switched at the top of the page:
   Basic shows a question and its answer for someone to read out while people
   play at the table; Traditional runs the whole game for 2 to 7 players.

   Rules (classic edition): everyone guesses a number. Unique guesses are
   sorted; the middle one pays 2 to 1 and each step outward pays one more. With
   an even count there is no 2 to 1 slot. "All guesses too high" pays 6 to 1.
   Closest guess without going over wins. Each player places two bets; a bet is
   worth 1 plus any chips added to it. Winning bets pay odds x value, added
   chips on losing bets are lost, and writing the winning guess earns 3 chips.

   The whole Traditional game is one object, S, saved on every change so a refresh or a
   locked phone doesn't lose it. render() draws the screen for S.phase:
   setup, guess, bet, result, over. */
(function () {
  "use strict";

  var BANK = window.WITS_BANK;
  var COLORS = ["#ff7b7b", "#5fb0ff", "#ffd24a", "#58d68d", "#c792ff", "#ffa04d", "#5fe0e0"];
  var MAX = 7, BONUS = 3, HIGH = -1, HIGH_ODDS = 6;
  var KEY = "wits.game", USED = "wits.used", READER = "wits.reader", PREFS = "wits.prefs";
  var YEAR = BANK.units.indexOf("year");
  var screen = document.getElementById("w-screen");
  var quit = document.getElementById("w-quit");
  var tick = null;

  function read(k, d) { try { return JSON.parse(localStorage.getItem(k)) || d; } catch (e) { return d; } }
  function write(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) { /* private mode: this visit only */ } }

  var prefs = Object.assign({ names: ["", "", ""], rounds: 7, timer: 30, paper: false, years: true, off: [], mode: "traditional" }, read(PREFS, {}));
  var S = read(KEY, null) || { phase: "setup" };
  /* Basic: the questions read so far, which one is showing, answer open or not. */
  var R = read(READER, null) || { list: [], at: 0, open: false };

  /* ---------- helpers ---------- */
  function h(tag, props) {
    var el = document.createElement(tag);
    Object.keys(props || {}).forEach(function (k) {
      if (k === "on") Object.keys(props.on).forEach(function (e) { el.addEventListener(e, props.on[e]); });
      else if (k === "color") el.style.setProperty("--c", props.color);
      else if (k in el && k !== "list") el[k] = props[k];
      else el.setAttribute(k, props[k]);
    });
    for (var i = 2; i < arguments.length; i++) [].concat(arguments[i]).forEach(function (c) { if (c != null && c !== false) el.append(c); });
    return el;
  }
  function btn(text, fn, cls) { return h("button", { type: "button", className: cls || "", on: { click: fn } }, text); }
  function dot(i) { return h("span", { className: "w-dot", color: COLORS[i], "aria-hidden": "true" }, S.names[i].charAt(0).toUpperCase()); }
  function plural(n, w) { return n + " " + w + (n === 1 ? "" : "s"); }
  function hash(s) { var x = 5381; for (var i = 0; i < s.length; i++) x = (x * 33 ^ s.charCodeAt(i)) >>> 0; return x; }

  function isYear() { return S.q.unit === "year"; }
  function fmt(n, q) { return (q || S.q).unit === "year" ? String(n) : n.toLocaleString("en-US", { maximumFractionDigits: 4 }); }
  function inWords(n) {
    var units = [[1e15, "quadrillion"], [1e12, "trillion"], [1e9, "billion"], [1e6, "million"]];
    for (var i = 0; i < units.length; i++) {
      if (n >= units[i][0]) return (n / units[i][0]).toLocaleString("en-US", { maximumFractionDigits: 2 }) + " " + units[i][1];
    }
    return "";
  }
  /* "1,250.5" -> 1250.5; anything that isn't a plain number -> null */
  function parse(t) {
    t = String(t).replace(/[,\s$]/g, "");
    return /^(\d+\.?\d*|\.\d+)$/.test(t) && isFinite(+t) ? +t : null;
  }

  /* ---------- questions ---------- */
  function chosen() { return BANK.cats.map(function (_, i) { return i; }).filter(function (i) { return prefs.off.indexOf(i) === -1; }); }
  function pool(cats, years) {
    return BANK.q.filter(function (r) { return cats.indexOf(r[3]) !== -1 && (years || r[2] !== YEAR); });
  }
  function pick(cats, years, last) {
    var used = read(USED, []), seen = {};
    used.forEach(function (x) { seen[x] = 1; });
    var all = pool(cats, years);
    var left = all.filter(function (r) { return !seen[hash(r[0])]; });
    if (!left.length) {                         // every question used: start the bank over
      var mine = {}; all.forEach(function (r) { mine[hash(r[0])] = 1; });
      used = used.filter(function (x) { return !mine[x]; });
      left = all;
    }
    // Even odds per category, not per question, and not the same one twice running.
    var open = cats.filter(function (c) { return left.some(function (r) { return r[3] === c; }); });
    if (open.length > 1 && last) open = open.filter(function (c) { return c !== last.cat; });
    var cat = open[Math.floor(Math.random() * open.length)];
    left = left.filter(function (r) { return r[3] === cat; });
    // Half the bank asks for a year. Keep those to about a third where the
    // category has anything else.
    var wantYear = Math.random() < 1 / 3;
    var kind = left.filter(function (r) { return (r[2] === YEAR) === wantYear; });
    if (kind.length) left = kind;
    var r = left[Math.floor(Math.random() * left.length)];
    used.push(hash(r[0])); write(USED, used);
    return { text: r[0], answer: r[1], unit: BANK.units[r[2]], cat: r[3] };
  }

  /* ---------- game ---------- */
  function start(names) {
    S = {
      names: names, chips: names.map(function () { return 0; }), round: 0,
      rounds: prefs.rounds, timer: prefs.timer, paper: prefs.paper, years: prefs.years,
      cats: chosen()
    };
    nextRound();
  }
  function ask() {
    S.q = pick(S.cats, S.years, S.q); S.phase = "guess"; S.turn = 0; S.ready = false;
    S.guesses = S.names.map(function () { return null; }); S.bets = null; S.result = null;
    go();
  }
  function nextRound() { S.round++; ask(); }

  /* Unique guesses, smallest first, each with its odds and who wrote it. */
  function slots() {
    var by = {};
    S.guesses.forEach(function (g, p) { (by[g] = by[g] || []).push(p); });
    var vals = Object.keys(by).map(Number).sort(function (a, b) { return a - b; });
    var n = vals.length;
    return vals.map(function (v, i) {
      var odds = n % 2 ? 2 + Math.abs(i - (n - 1) / 2) : 2.5 + Math.abs(i - (n - 1) / 2);
      return { value: v, by: by[v], odds: odds };
    });
  }
  function openBets() {
    S.phase = "bet"; S.turn = 0; clocks = {};
    S.bets = S.names.map(function () { return [{ slot: null, chips: 0 }, { slot: null, chips: 0 }]; });
    go();
  }
  function spare(p) { return S.chips[p] - S.bets[p][0].chips - S.bets[p][1].chips; }

  function settle() {
    var list = slots(), win = HIGH;
    list.forEach(function (s, i) { if (s.value <= S.q.answer) win = i; });
    var odds = win === HIGH ? HIGH_ODDS : list[win].odds;
    var before = S.chips.slice();
    var lines = S.names.map(function (_, p) {
      var won = 0, lost = 0, bonus = win !== HIGH && list[win].by.indexOf(p) !== -1 ? BONUS : 0;
      S.bets[p].forEach(function (b) { if (b.slot === win) won += odds * (1 + b.chips); else lost += b.chips; });
      S.chips[p] += won + bonus - lost;
      return { won: won, lost: lost, bonus: bonus };
    });
    S.result = { win: win, before: before, lines: lines };
    S.phase = "result"; go();
  }
  /* The bank has the odd wrong answer: undo the payouts and replay the round. */
  function voidRound() { S.chips = S.result.before; ask(); }

  /* ---------- screens ---------- */
  function go() { write(KEY, S); render(); window.scrollTo(0, 0); screen.focus({ preventScroll: true }); }
  function stay() { write(KEY, S); render(); }

  function question(small) {
    return h("section", { className: "w-q" + (small ? " small" : "") },
      h("p", { className: "w-meta" }, h("span", {}, "Question " + S.round + " of " + S.rounds), h("span", {}, BANK.cats[S.q.cat])),
      h("p", { className: "w-text" }, S.q.text));
  }
  function timer() {
    if (!S.timer) return null;
    var end = Date.now() + S.timer * 1000;
    var el = h("span", { className: "w-time" }, S.timer + "s");
    tick = setInterval(function () {
      var s = Math.max(0, Math.ceil((end - Date.now()) / 1000));
      el.textContent = s ? s + "s" : "Time's up";
      el.classList.toggle("out", s <= 5);
      if (!s) clearInterval(tick);
    }, 250);
    return el;
  }

  function guessField(p, enter) {
    var echo = h("p", { className: "w-echo", "aria-live": "polite" });
    var input = h("input", { type: "text", inputMode: "decimal", autocomplete: "off", id: "w-g" + p, maxLength: 24,
      placeholder: S.q.unit || "number", on: {
        input: show, keydown: function (e) { if (e.key === "Enter") { e.preventDefault(); enter(); } } } });
    if (S.guesses[p] !== null) input.value = String(S.guesses[p]);
    function show() {
      var n = parse(input.value);
      echo.textContent = input.value.trim() === "" ? "" : n === null ? "Numbers only" :
        fmt(n) + (inWords(n) ? " (" + inWords(n) + ")" : "") + (S.q.unit && !isYear() ? " " + S.q.unit : "");
    }
    function times(k) {
      return function () {
        var n = parse(input.value);
        if (n !== null && n * k < 1e21) { input.value = (Math.round(n * k * 1e4) / 1e4).toLocaleString("en-US", { maximumFractionDigits: 4 }); show(); }
        input.focus();
      };
    }
    show();
    return { input: input, el: h("div", { className: "w-guess" },
      h("label", { htmlFor: "w-g" + p }, S.paper ? [dot(p), S.names[p]] : "Your guess" + (S.q.unit ? " (" + S.q.unit + ")" : "")),
      input, echo,
      isYear() || S.paper ? null : h("div", { className: "w-row" }, btn("× thousand", times(1e3)), btn("× million", times(1e6)), btn("× billion", times(1e9)))) };
  }

  function drawGuess() {
    var skip = btn("Skip this question", ask, "link"), err = h("p", { className: "error", role: "alert", hidden: true });
    function bad(t, f) { err.textContent = t; err.hidden = false; f.input.focus(); }

    if (S.paper) {
      var fields = S.names.map(function (_, p) {
        return guessField(p, function () { if (fields[p + 1]) fields[p + 1].input.focus(); else done(); });
      });
      function done() {
        for (var p = 0; p < fields.length; p++) {
          var n = parse(fields[p].input.value);
          if (n === null) return bad("Enter a number for " + S.names[p] + ".", fields[p]);
          S.guesses[p] = n;
        }
        openBets();
      }
      return [question(), h("p", { className: "w-turn" }, "Write your guesses, then type them in", timer()),
        h("div", { className: "card w-paper" }, fields.map(function (f) { return f.el; })), err,
        h("div", { className: "w-foot" }, btn("Show the guesses", done, "primary"), skip)];
    }

    var p = S.turn;
    if (!S.ready) {
      return [question(), h("section", { className: "card w-pass" }, dot(p),
        h("h2", {}, S.names[p] + "'s turn"),
        h("p", { className: "muted" }, p ? "Pass the phone. The last guess is hidden." : "Read the question out loud, then hand over the phone."),
        btn("I'm " + S.names[p], function () { S.ready = true; go(); var i = document.getElementById("w-g" + p); if (i) i.focus(); }, "primary")),
        h("div", { className: "w-foot" }, p ? null : skip)];
    }
    var f = guessField(p, lock);
    function lock() {
      var n = parse(f.input.value);
      if (n === null) return bad("Enter a number.", f);
      S.guesses[p] = n; S.ready = false; S.turn++;
      if (S.turn === S.names.length) openBets(); else go();
    }
    return [question(), h("p", { className: "w-turn" }, dot(p), S.names[p], timer()), f.el, err,
      h("div", { className: "w-foot" }, btn("Lock in", lock, "primary"))];
  }

  function slotName(i, list) { return i === HIGH ? "All guesses too high" : fmt(list[i].value); }

  function mat(list, tap) {
    var res = S.result;
    return h("div", { className: "w-mat" }, [HIGH].concat(list.map(function (_, i) { return i; })).map(function (i) {
      var s = i === HIGH ? { odds: HIGH_ODDS, by: [] } : list[i], tokens = [], mine = false;
      S.bets.forEach(function (pair, p) {
        pair.forEach(function (b) {
          if (b.slot !== i) return;
          if (!res && p === S.turn) mine = true;
          tokens.push(h("span", { className: "w-token", color: COLORS[p], title: S.names[p] }, S.names[p].charAt(0).toUpperCase() + (b.chips ? "+" + b.chips : "")));
        });
      });
      return h(tap ? "button" : "div", Object.assign({ className: "w-slot" + (mine ? " mine" : "") + (res ? (res.win === i ? " win" : " lose") : "") },
          tap ? { type: "button", on: { click: function () { tap(i); } } } : {}),
        h("span", { className: "w-odds" }, "Pays", h("b", {}, s.odds + " to 1")),
        h("span", { className: "w-num" + (i === HIGH || slotName(i, list).length > 10 ? " text" : "") }, slotName(i, list),
          h("span", { className: "w-by" }, i === HIGH ? "Everyone went over" : s.by.map(function (p) { return S.names[p]; }).join(", "))),
        h("span", { className: "w-bets" }, tokens));
    }));
  }

  function drawBet() {
    var list = slots(), p = S.turn, pair = S.bets[p];
    function left(x) { return S.bets[x].filter(function (b) { return b.slot === null; }).length; }
    var waiting = S.names.filter(function (_, x) { return left(x); });

    function tap(i) {
      var b = pair[0].slot === null ? pair[0] : pair[1].slot === null ? pair[1] : null;
      if (b) { b.slot = i; stay(); }
    }
    function row(b, n) {
      if (b.slot === null) return h("div", { className: "w-bet" }, h("span", { className: "muted" }, "Bet " + n + ": tap a slot above"));
      function set(v) { return function () { b.chips = v; stay(); }; }
      var less = btn("−", set(b.chips - 1)), more = btn("+", set(b.chips + 1)), all = btn("All", set(b.chips + spare(p)));
      less.disabled = !b.chips; more.disabled = all.disabled = !spare(p);
      less.setAttribute("aria-label", "One chip fewer"); more.setAttribute("aria-label", "One chip more"); all.setAttribute("aria-label", "Add all chips");
      var off = btn("✕", function () { b.slot = null; b.chips = 0; stay(); });
      off.setAttribute("aria-label", "Take back bet " + n);
      return h("div", { className: "w-bet" }, h("span", {}, "Bet " + n + ": ", h("strong", {}, slotName(b.slot, list))),
        S.chips[p] ? [less, h("output", {}, String(b.chips)), more, all] : null, off);
    }
    var next = null;
    if (!left(p)) for (var k = 1; k < S.names.length && next === null; k++) { var x = (p + k) % S.names.length; if (left(x)) next = x; }

    return [question(true),
      h("p", { className: "w-turn" }, "Place two bets each", timerFor("bet" + S.round)),
      h("div", { className: "w-tabs", role: "group", "aria-label": "Who is betting" }, S.names.map(function (n, x) {
        return h("button", { type: "button", "aria-pressed": String(x === p), on: { click: function () { S.turn = x; stay(); } } },
          dot(x), n, h("small", {}, left(x) ? S.chips[x] + (S.chips[x] === 1 ? " chip" : " chips") : "done"));
      })),
      mat(list, tap),
      h("div", {}, row(pair[0], 1), row(pair[1], 2),
        h("p", { className: "muted small" }, S.chips[p] ? S.names[p] + " has " + plural(spare(p), "chip") + " left to add. Each bet is worth 1 on its own, and that 1 is never lost." :
          "Each bet is worth 1. Win chips to bet more in later rounds.")),
      h("div", { className: "w-foot" },
        next !== null ? btn("Next: " + S.names[next], function () { S.turn = next; stay(); }, "primary") :
          h("button", { type: "button", className: "primary", disabled: waiting.length > 0, on: { click: settle } },
            waiting.length ? "Waiting for " + S.names[p] : "Reveal the answer"),
        btn("Fix a guess", fixGuess, "link"))];
  }
  function fixGuess() {
    confirmBox("Go back to the guesses?", "Bets for this question are cleared. " + (S.paper ? "" : "Everyone enters a guess again."), "Go back", function () {
      S.phase = "guess"; S.turn = 0; S.ready = false; S.bets = null;
      if (!S.paper) S.guesses = S.names.map(function () { return null; });
      go();
    });
  }
  /* The betting screen redraws on every tap, so its clock keeps one end time. */
  var clocks = {};
  function timerFor(id) {
    if (!S.timer) return null;
    var full = S.timer, end = clocks[id] = clocks[id] || Date.now() + S.timer * 1000;
    S.timer = Math.max(0, (end - Date.now()) / 1000) || 0.001;
    var el = timer(); S.timer = full;
    el.textContent = end > Date.now() ? Math.ceil((end - Date.now()) / 1000) + "s" : "Time's up";
    return el;
  }

  function standings() {
    return S.names.map(function (_, p) { return p; }).sort(function (a, b) { return S.chips[b] - S.chips[a]; });
  }
  function drawResult() {
    var list = slots(), r = S.result, last = S.round >= S.rounds, words = inWords(S.q.answer);
    var writers = r.win === HIGH ? null : list[r.win].by.map(function (p) { return S.names[p]; }).join(" and ");
    return [question(true),
      h("section", { className: "card w-answer" }, h("span", { className: "muted" }, "The answer is"),
        h("b", {}, fmt(S.q.answer)),
        h("span", {}, words || (isYear() ? "" : S.q.unit), words && S.q.unit ? " " + S.q.unit : ""),
        h("p", {}, writers ? writers + (list[r.win].by.length > 1 ? " were" : " was") + " closest without going over." : "Every guess was too high.")),
      mat(list, null),
      h("section", { className: "card" }, h("ul", { className: "w-score" }, standings().map(function (p) {
        var l = r.lines[p], parts = [];
        if (l.won) parts.push("+" + l.won + " from bets");
        if (l.bonus) parts.push("+" + l.bonus + " for the winning guess");
        if (l.lost) parts.push("−" + l.lost + " lost");
        return h("li", {}, dot(p), h("div", {}, S.names[p], h("small", {}, parts.join(", ") || "No change")), h("strong", {}, String(S.chips[p])));
      }))),
      h("div", { className: "w-foot" },
        btn(last ? "See who won" : "Next question", function () { if (last) { S.phase = "over"; go(); } else nextRound(); }, "primary"),
        btn("Wrong answer? Replay this round", function () {
          confirmBox("Replay this round?", "Chips go back to what they were before this question, and you get a new one.", "Replay", voidRound);
        }, "link"))];
  }

  function drawOver() {
    var order = standings(), top = S.chips[order[0]];
    var won = order.filter(function (p) { return S.chips[p] === top; });
    return [h("section", { className: "card w-win" }, won.map(dot),
        h("h2", {}, won.map(function (p) { return S.names[p]; }).join(" and ") + (won.length > 1 ? " tie!" : " wins!")),
        h("p", { className: "muted" }, plural(top, "chip") + " after " + plural(S.rounds, "question"))),
      h("section", { className: "card" }, h("ul", { className: "w-score" }, order.map(function (p) {
        return h("li", {}, dot(p), h("div", {}, S.names[p]), h("strong", {}, String(S.chips[p])));
      }))),
      h("div", { className: "w-foot" }, btn("Play again", function () { start(S.names); }, "primary"),
        btn("Change players or settings", toSetup, "link"))];
  }

  function toSetup() { S = { phase: "setup" }; clocks = {}; go(); }

  /* ---------- settings used by both versions ---------- */
  function save() { write(PREFS, prefs); }
  function opt(label, key, choices, changed) {
    var sel = h("select", { on: { change: function () { prefs[key] = JSON.parse(sel.value); save(); if (changed) changed(); } } },
      choices.map(function (c) { return h("option", { value: JSON.stringify(c[0]), selected: prefs[key] === c[0] }, c[1]); }));
    return h("label", { className: "w-opt" }, label, sel);
  }
  function yearOpt(changed) { return opt("“What year” questions", "years", [[true, "Some"], [false, "None"]], changed); }
  function catChips(changed) {
    return h("div", { className: "w-chips" }, BANK.cats.map(function (c, i) {
      var b = h("button", { type: "button", "aria-pressed": String(prefs.off.indexOf(i) === -1), on: { click: function () {
        var at = prefs.off.indexOf(i);
        if (at === -1) prefs.off.push(i); else prefs.off.splice(at, 1);
        b.setAttribute("aria-pressed", String(at !== -1)); save(); changed();
      } } }, c);
      return b;
    }));
  }
  function showCount(el) {
    var n = pool(chosen(), prefs.years).length;
    el.textContent = n ? n.toLocaleString("en-US") + " questions to draw from. No repeats on this device until they run out." : "Pick at least one category.";
    return n;
  }

  /* ---------- Basic: read the questions out loud ---------- */
  function keep() { write(READER, R); render(); }
  function readNext() {
    if (R.at < R.list.length - 1) R.at++;       // came back to an earlier one: step forward again
    else {
      R.list.push(pick(chosen(), prefs.years, R.list[R.at]));
      if (R.list.length > 50) R.list.shift();
      R.at = R.list.length - 1;
    }
    R.open = false; keep(); window.scrollTo(0, 0);
  }
  function drawReader() {
    if (!R.list.length && chosen().length) { R.list.push(pick(chosen(), prefs.years)); R.at = 0; write(READER, R); }
    var q = R.list[R.at], words = q && inWords(q.answer);
    var next = btn("Next question", readNext, R.open ? "primary" : "");
    var back = btn("Previous", function () { R.at--; R.open = true; keep(); });
    var count = h("p", { className: "muted small" });
    function changed() {
      var n = showCount(count);
      if (n && !q && count.isConnected) return keep();
      next.disabled = !n && R.at >= R.list.length - 1;
    }
    changed(); back.disabled = !R.at;
    return [
      q ? h("section", { className: "w-q w-read" }, h("p", { className: "w-meta" }, h("span", {}, BANK.cats[q.cat])), h("p", { className: "w-text" }, q.text)) : null,
      q && (R.open ? h("section", { className: "card w-answer", "aria-live": "polite" }, h("span", { className: "muted" }, "The answer is"),
          h("b", {}, fmt(q.answer, q)),
          h("span", {}, words || (q.unit === "year" ? "" : q.unit), words && q.unit ? " " + q.unit : "")) :
        btn("Show answer", function () { R.open = true; keep(); }, "primary")),
      h("div", { className: "w-row w-nav" }, back, next),
      h("details", { open: !!R.settings, on: { toggle: function (e) { R.settings = e.target.open; write(READER, R); } } },
        h("summary", {}, "Choose categories"), yearOpt(changed), catChips(changed), count,
        h("p", { className: "muted small" }, "Changes start with the next new question.")),
      sources()];
  }

  function drawSetup() {
    S.names = prefs.names.map(function (n, i) { return n || String(i + 1); });
    var err = h("p", { className: "error", role: "alert", hidden: true }), count = h("p", { className: "muted small" });
    function redraw() { save(); render(); }
    function total() { return showCount(count); }
    total();
    return [h("p", { className: "muted" }, "Guess the number, then bet on whose guess is closest without going over."),
      h("h2", {}, "Players"),
      h("div", { className: "w-names" }, prefs.names.map(function (n, i) {
        var input = h("input", { type: "text", value: n, maxLength: 16, placeholder: "Player or team " + (i + 1), autocomplete: "off", "aria-label": "Player " + (i + 1),
          on: { input: function () { prefs.names[i] = input.value; save(); } } });
        var x = btn("✕", function () { prefs.names.splice(i, 1); redraw(); });
        x.setAttribute("aria-label", "Remove player " + (i + 1));
        return h("div", {}, h("span", { className: "w-dot", color: COLORS[i], "aria-hidden": "true" }, String(i + 1)), input, prefs.names.length > 2 ? x : null);
      }), prefs.names.length < MAX ? btn("Add a player", function () { prefs.names.push(""); redraw(); var all = screen.querySelectorAll(".w-names input"); all[all.length - 1].focus(); }) : null),
      h("h2", {}, "Settings"),
      opt("Entering guesses", "paper", [[false, "Pass the phone"], [true, "On paper, one person types"]]),
      opt("Questions per game", "rounds", [[5, "5"], [7, "7 (classic)"], [10, "10"], [15, "15"]]),
      opt("Timer", "timer", [[30, "30 seconds"], [60, "60 seconds"], [0, "Off"]]),
      yearOpt(total),
      h("h2", {}, "Categories"),
      catChips(total), count, err,
      h("div", { className: "w-foot" }, btn("Start game", function () {
        var names = prefs.names.map(function (n, i) { return n.trim() || "Player " + (i + 1); });
        var low = names.map(function (n) { return n.toLowerCase(); });
        if (low.some(function (n, i) { return low.indexOf(n) !== i; })) { err.textContent = "Two players have the same name."; err.hidden = false; return; }
        if (!total()) { err.textContent = "Pick at least one category."; err.hidden = false; return; }
        start(names);
      }, "primary")),
      rules(), sources()];
  }
  function rules() {
    return h("details", {}, h("summary", {}, "How to play"), h("ol", {}, [
      "Everyone secretly guesses the answer. It's always a number.",
      "Guesses are lined up from smallest to largest. The middle one pays 2 to 1, and the odds rise toward both ends. With an even number of different guesses, the middle two pay 3 to 1.",
      "Everyone places two bets, on any guesses, together or apart. If you think every guess is over, bet on “All guesses too high”, which pays 6 to 1.",
      "The closest guess without going over wins. Bets on it pay the odds, and whoever wrote it gets 3 extra chips.",
      "Each bet is worth 1 and that 1 is never lost. From the second question you can add chips you've won, but added chips are lost if the bet loses.",
      "Most chips at the end wins. It's best with 3 or more players or teams."
    ].map(function (t) { return h("li", {}, t); })));
  }
  function sources() {
    function a(t, u) { return h("a", { href: u, target: "_blank", rel: "noopener" }, t); }
    var by = "https://creativecommons.org/licenses/by-sa/4.0/";
    return h("details", {}, h("summary", {}, "Where the questions come from"),
      h("p", { className: "muted small" }, "Free, openly licensed collections: ", a("OpenTriviaQA", "https://github.com/uberspot/OpenTriviaQA"), ", ",
        a("Open Trivia Database", "https://opentdb.com"), " and ", a("MKQA", "https://github.com/apple/ml-mkqa"),
        ", plus facts from ", a("Wikidata", "https://www.wikidata.org"), ". Some were corrected or reworded. The question list is shared under ", a("CC BY-SA 4.0", by), "."),
      h("p", { className: "muted small" }, "Populations and other changing figures are approximate, and a few answers may be out of date. This is a fan-made page, not connected to the makers of the Wits & Wagers board game."));
  }

  /* ---------- confirm box ---------- */
  var box = document.getElementById("w-confirm"), onYes = null;
  function confirmBox(title, text, yes, fn) {
    document.getElementById("w-confirm-title").textContent = title;
    document.getElementById("w-confirm-text").textContent = text;
    document.getElementById("w-yes").textContent = yes;
    onYes = fn; box.showModal();
  }
  document.getElementById("w-no").addEventListener("click", function () { box.close(); });
  document.getElementById("w-yes").addEventListener("click", function () { box.close(); onYes(); });
  quit.addEventListener("click", function () { confirmBox("End this game?", "Scores for this game are lost.", "End game", toSetup); });

  function render() {
    clearInterval(tick);
    var basic = prefs.mode === "basic";
    modes.forEach(function (b) {
      var on = b.dataset.mode === prefs.mode;
      b.classList.toggle("on", on); b.setAttribute("aria-pressed", String(on));
    });
    var draw = basic ? drawReader : { setup: drawSetup, guess: drawGuess, bet: drawBet, result: drawResult, over: drawOver }[S.phase];
    screen.replaceChildren.apply(screen, [].concat(draw()).filter(Boolean));
    quit.hidden = basic || S.phase === "setup" || S.phase === "over";
  }

  /* Switching keeps both: a Traditional game waits where it was left. */
  var modes = [].slice.call(document.querySelectorAll("[data-mode]"));
  modes.forEach(function (b) {
    b.addEventListener("click", function () {
      if (prefs.mode === b.dataset.mode) return;
      prefs.mode = b.dataset.mode; save(); render(); window.scrollTo(0, 0);
    });
  });

  render();
})();
