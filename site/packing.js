/* Packing list. Items live in the packing_items table (0009), never in this
   file. Taps show at once and are saved one after another in the background;
   if a save fails, the list reloads so the screen matches what's stored.

   What's on screen is built in this order: search and section filter, then
   duplicates folded together, then All / To pack / Packed, then sorting. */
(function () {
  "use strict";

  var K = window.KMWO;
  var $ = function (id) { return document.getElementById(id); };
  var NEW = "\u0000new";
  var FIELDS = "id, section, name, done, position";

  var items = [], loaded = false;
  var query = "";
  var prefs = { show: "all", sort: "list", place: "mixed", section: "", dupes: false, folded: [] };
  try { Object.assign(prefs, JSON.parse(localStorage.getItem("packing.prefs") || "{}")); } catch (e) { /* defaults */ }
  function savePrefs() {
    try { localStorage.setItem("packing.prefs", JSON.stringify(prefs)); } catch (e) { /* not remembered */ }
  }

  /* ---- data ---- */

  var queue = Promise.resolve(), pending = 0, edits = 0;

  // quiet: a background check, so nothing to say if it fails.
  function load(quiet) {
    var at = edits;
    return K.db.from("packing_items").select(FIELDS).order("position").then(function (r) {
      if (r.error) throw r.error;
      if (pending || at !== edits) return; // something was tapped meanwhile
      if (loaded && JSON.stringify(items) === JSON.stringify(r.data)) return;
      items = r.data;
      loaded = true;
      render();
    }).then(null, function (e) { if (quiet !== true) K.showError("Couldn't load the list: " + (e.message || e)); });
  }

  var failed = false;
  function save(run) {
    edits++; pending++;
    queue = queue.then(run).then(function (r) { return r.error; }, function (e) { return e; }).then(function (err) {
      pending--;
      if (err) { failed = true; K.showError("That change wasn't saved: " + (err.message || err)); }
      if (pending) return;
      if (failed) { failed = false; return load(); }
      K.showError("");
    });
  }

  function setDone(list, done) {
    var ids = list.map(function (i) { return i.id; });
    if (!ids.length) return;
    items.forEach(function (i) { if (ids.indexOf(i.id) >= 0) i.done = done; });
    save(function () { return K.db.from("packing_items").update({ done: done }).in("id", ids); });
  }
  function insert(rows) {
    items = items.concat(rows);
    save(function () { return K.db.from("packing_items").insert(rows); });
  }

  /* ---- what to show ---- */

  // Same item written slightly differently: case, punctuation, plurals and
  // a count ("Speakers x 2") don't matter.
  function key(name) {
    var k = name.toLowerCase().replace(/&/g, " and ").replace(/['\u2019]/g, "")
      .replace(/\(s\??\)/g, "").replace(/\bx\s*\d+\b/g, " ").replace(/[^\p{L}\p{N}]+/gu, " ").trim()
      .split(" ").map(function (w) { return w.length > 3 && /[^s]s$/.test(w) ? w.slice(0, -1) : w; }).join(" ");
    return k || name;
  }

  function byName(a, b) { return a.localeCompare(b, undefined, { sensitivity: "base", numeric: true }); }

  function sections() { // in list order
    var seen = [];
    items.slice().sort(function (a, b) { return a.position - b.position; })
      .forEach(function (i) { if (seen.indexOf(i.section) < 0) seen.push(i.section); });
    return seen;
  }

  // Entries are { item, copies, done }. With duplicates hidden, one entry
  // stands for every copy, and ticking it ticks them all.
  function entries(list, order) {
    var sorted = list.slice().sort(function (a, b) {
      return order.indexOf(a.section) - order.indexOf(b.section) || a.position - b.position;
    });
    if (!prefs.dupes) return sorted.map(function (i) { return { item: i, copies: [i], done: i.done }; });
    var map = new Map();
    sorted.forEach(function (i) {
      var k = key(i.name), e = map.get(k);
      if (e) e.copies.push(i); else map.set(k, { item: i, copies: [i] });
    });
    return Array.from(map.values()).map(function (e) {
      e.done = e.copies.every(function (i) { return i.done; });
      return e;
    });
  }

  function arrange(list, alpha) {
    var out = list.slice();
    if (alpha) out.sort(function (a, b) { return byName(a.item.name, b.item.name); });
    if (prefs.place !== "mixed") {
      var up = prefs.place === "top";
      out.sort(function (a, b) { return a.done === b.done ? 0 : a.done === up ? 1 : -1; });
    }
    return out;
  }

  /* ---- drawing ---- */

  function el(tag, cls, text) {
    var e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text != null) e.textContent = text;
    return e;
  }
  function icon(d) {
    var ns = "http://www.w3.org/2000/svg", s = document.createElementNS(ns, "svg"), p = document.createElementNS(ns, "path");
    s.setAttribute("viewBox", "0 0 24 24"); s.setAttribute("class", "i"); s.setAttribute("aria-hidden", "true");
    p.setAttribute("d", d); s.appendChild(p);
    return s;
  }
  function iconBtn(d, label, onClick) {
    var b = el("button", "iconbtn");
    b.type = "button"; b.setAttribute("aria-label", label);
    b.appendChild(icon(d)); b.addEventListener("click", onClick);
    return b;
  }
  function options(sel, list, value) {
    sel.textContent = "";
    list.forEach(function (o) { sel.appendChild(new Option(o[1], o[0])); });
    sel.value = value;
    if (sel.selectedIndex < 0) sel.selectedIndex = 0;
  }

  function row(e, flat) {
    var li = el("li", "pack-row" + (e.done ? " done" : ""));
    var lab = el("label"), box = el("input"), text = el("span", "", e.item.name);
    box.type = "checkbox"; box.checked = e.done; box.id = "c-" + e.item.id;
    box.addEventListener("change", function () { tick(e, box.checked); });
    var others = e.copies.slice(1).map(function (i) { return i.section; });
    var note = [];
    if (flat) note.push(e.item.section);
    if (others.length) note.push("Also in " + others.filter(function (s, i) { return others.indexOf(s) === i; }).join(", "));
    if (note.length) text.appendChild(el("small", "", note.join(" · ")));
    lab.append(box, text);
    li.append(lab, iconBtn("M5 12h.01M12 12h.01M19 12h.01", "Edit " + e.item.name, function () { openEdit(e.item); }));
    return li;
  }

  function group(name, all, shown, alpha) {
    var g = el("div", "pack-group"), head = el("div", "pack-ghead"), fold = el("button", "fold");
    // A search always opens the sections it matches.
    var open = !!query || prefs.folded.indexOf(name) < 0;
    var n = all.filter(function (e) { return e.done; }).length;
    fold.type = "button"; fold.id = "f-" + name; fold.setAttribute("aria-expanded", open ? "true" : "false");
    fold.append(icon("M6 9l6 6 6-6"), el("span", "nm", name), el("span", "ct" + (n === all.length ? " full" : ""), n + "/" + all.length));
    fold.addEventListener("click", function () {
      var i = prefs.folded.indexOf(name);
      if (i < 0) prefs.folded.push(name); else prefs.folded.splice(i, 1);
      savePrefs(); render();
    });
    head.append(fold, iconBtn("M12 5v14M5 12h14", "Add to " + name, function () { openAdd(name); }));
    g.appendChild(head);
    if (open) {
      var ul = el("ul");
      arrange(shown, alpha).forEach(function (e) { ul.appendChild(row(e)); });
      g.appendChild(ul);
    }
    return g;
  }

  function render() {
    if (!loaded) return;
    var focus = document.activeElement && document.activeElement.id;
    var order = sections();
    if (prefs.section && order.indexOf(prefs.section) < 0) prefs.section = "";

    var whole = entries(items, order);
    var packed = whole.filter(function (e) { return e.done; }).length;
    $("p-count").textContent = packed + " of " + whole.length + " packed";
    $("p-meter").style.width = (whole.length ? packed / whole.length * 100 : 0) + "%";

    var q = query.toLowerCase();
    var base = entries(items.filter(function (i) {
      return (!prefs.section || i.section === prefs.section) && (!q || i.name.toLowerCase().indexOf(q) >= 0);
    }), order);
    var nDone = base.filter(function (e) { return e.done; }).length;
    var counts = { all: base.length, todo: base.length - nDone, done: nDone };
    document.querySelectorAll("#packing [data-show]").forEach(function (b) {
      var on = b.dataset.show === prefs.show;
      b.classList.toggle("on", on);
      b.setAttribute("aria-pressed", on ? "true" : "false");
      b.textContent = { all: "All", todo: "To pack", done: "Packed" }[b.dataset.show] + " " + counts[b.dataset.show];
    });
    var shown = base.filter(function (e) { return prefs.show === "all" || e.done === (prefs.show === "done"); });

    $("p-sort").value = prefs.sort;
    $("p-place").value = prefs.place;
    $("p-dupes").setAttribute("aria-checked", prefs.dupes ? "true" : "false");
    options($("p-section"), [["", "All sections"]].concat(order.map(function (s) { return [s, s]; })), prefs.section);
    var pick = $("p-new-section").value;
    options($("p-new-section"), order.map(function (s) { return [s, s]; }).concat([[NEW, "New section\u2026"]]), pick);
    newSection();

    var host = $("p-list");
    host.textContent = "";
    if (prefs.sort === "flat") {
      if (shown.length) {
        var g = el("div", "pack-group"), ul = el("ul", "flat");
        arrange(shown, true).forEach(function (e) { ul.appendChild(row(e, true)); });
        g.appendChild(ul); host.appendChild(g);
      }
    } else {
      var names = prefs.sort === "section" || prefs.sort === "both" ? order.slice().sort(byName) : order;
      names.forEach(function (s) {
        var inS = function (e) { return e.item.section === s; };
        var mine = shown.filter(inS);
        if (mine.length) host.appendChild(group(s, base.filter(inS), mine, prefs.sort === "item" || prefs.sort === "both"));
      });
    }
    $("p-empty").hidden = shown.length > 0;
    $("p-empty").firstElementChild.textContent = !items.length ? "Nothing here yet. Add your first item."
      : !base.length ? "No items match." : prefs.show === "todo" ? "Everything here is packed." : "Nothing here is packed yet.";
    $("p-showall").hidden = !items.length;
    $("p-reset").disabled = !items.some(function (i) { return i.done; });
    $("p-copy").disabled = !shown.length;
    if (focus && $(focus) && document.activeElement !== $(focus)) $(focus).focus({ preventScroll: true });
  }

  /* ---- actions ---- */

  var toastTimer;
  function toast(text, undo) {
    var t = $("p-toast"), b = t.lastElementChild;
    t.firstElementChild.textContent = text;
    b.hidden = !undo;
    b.onclick = function () { t.hidden = true; undo(); render(); };
    t.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { t.hidden = true; }, undo ? 7000 : 3000);
  }

  function tick(e, done) {
    var changed = e.copies.filter(function (i) { return i.done !== done; });
    setDone(changed, done);
    render();
    // It just left this view, so offer the way back.
    if (prefs.show !== "all") {
      toast((done ? "Packed: " : "Unpacked: ") + e.item.name, function () { setDone(changed, !done); });
    }
  }

  function showAll() {
    prefs.show = "all"; prefs.section = ""; query = ""; $("p-search").value = "";
    savePrefs(); render();
  }

  function newSection() { $("p-newsec-wrap").hidden = $("p-new-section").value !== NEW; }

  function openAdd(section) {
    if (section) { $("p-new-section").value = section; newSection(); }
    document.body.classList.add("adding");
    $("p-new").focus();
  }
  function closeAdd() {
    if (!document.body.classList.contains("adding")) return;
    document.body.classList.remove("adding");
    if ($("p-open").offsetParent !== null || getComputedStyle($("p-open")).display !== "none") $("p-open").focus({ preventScroll: true });
  }

  function onAdd(ev) {
    ev.preventDefault();
    if (!loaded) return;
    var section = $("p-new-section").value;
    if (section === NEW) {
      section = $("p-newsec").value.trim();
      if (!section) { $("p-newsec").focus(); return; }
      // "play" typed for an existing "Play" goes into it.
      section = sections().find(function (s) { return s.toLowerCase() === section.toLowerCase(); }) || section;
    }
    var pos = items.reduce(function (m, i) { return Math.max(m, i.position); }, 0);
    var rows = [], also = "";
    $("p-new").value.split("\n").forEach(function (line) {
      // Pasted notes may carry bullets and boxes: "* [x] Name".
      var m = line.trim().match(/^(?:[*\u2022-]\s+)?(?:\[([ xX]?)\]\s*)?(.*)$/);
      var name = m[2].trim().slice(0, 200);
      if (!name) return;
      var twin = items.concat(rows).find(function (i) { return key(i.name) === key(name); });
      if (twin) also = twin.section;
      rows.push({ id: crypto.randomUUID(), section: section, name: name, done: /x/i.test(m[1] || ""), position: ++pos });
    });
    if (!rows.length) { $("p-new").focus(); return; }
    insert(rows);
    $("p-new").value = ""; $("p-newsec").value = "";
    // Make sure what was just added can be seen.
    prefs.folded = prefs.folded.filter(function (s) { return s !== section; });
    showAll();
    $("p-new-section").value = section; newSection();
    toast((rows.length === 1 ? "Added " + rows[0].name : "Added " + rows.length + " items") + " to " + section +
      (also ? (rows.length === 1 ? ". Already in " + also + "." : ". Some were already on the list.") : ""),
      function () { remove(rows); });
    $("p-new").focus();
  }

  function remove(rows) {
    var ids = rows.map(function (i) { return i.id; });
    items = items.filter(function (i) { return ids.indexOf(i.id) < 0; });
    save(function () { return K.db.from("packing_items").delete().in("id", ids); });
  }

  var editing = null;
  function openEdit(item) {
    editing = item;
    $("p-edit-name").value = item.name;
    options($("p-edit-section"), sections().map(function (s) { return [s, s]; }), item.section);
    $("p-edit").showModal();
  }
  function onEdit(ev) {
    ev.preventDefault();
    var name = $("p-edit-name").value.trim(), section = $("p-edit-section").value;
    if (!name) return;
    var id = editing.id, change = { name: name, section: section };
    if (section !== editing.section) { // goes to the end of its new section
      change.position = items.reduce(function (m, i) { return Math.max(m, i.position); }, 0) + 1;
    }
    items.forEach(function (i) { if (i.id === id) Object.assign(i, change); });
    save(function () { return K.db.from("packing_items").update(change).eq("id", id); });
    $("p-edit").close();
    render();
  }
  function onDelete() {
    var gone = Object.assign({}, items.find(function (i) { return i.id === editing.id; }) || editing);
    remove([gone]);
    $("p-edit").close();
    render();
    toast("Deleted " + gone.name, function () { insert([gone]); });
  }

  function onReset() {
    var was = items.filter(function (i) { return i.done; });
    setDone(was, false);
    render();
    toast("Unchecked " + was.length + (was.length === 1 ? " item" : " items"), function () {
      var ids = was.map(function (i) { return i.id; });
      setDone(items.filter(function (i) { return ids.indexOf(i.id) >= 0; }), true);
    });
  }

  // Copies what's on screen, in the same "[x] item" form it can be pasted back in.
  function onCopy() {
    var out = [];
    document.querySelectorAll("#p-list .pack-group").forEach(function (g) {
      var nm = g.querySelector(".nm");
      if (nm) out.push((out.length ? "\n" : "") + nm.textContent);
      g.querySelectorAll(".pack-row").forEach(function (r) {
        out.push("* [" + (r.querySelector("input").checked ? "x" : " ") + "] " + r.querySelector("label > span").firstChild.data);
      });
    });
    navigator.clipboard.writeText(out.join("\n")).then(
      function () { toast("Copied the list"); },
      function () { K.showError("Couldn't copy the list."); });
  }

  /* ---- start ---- */

  K.ready.then(function () {
    function pref(id, name) {
      $(id).addEventListener("change", function () { prefs[name] = $(id).value; savePrefs(); render(); });
    }
    pref("p-sort", "sort"); pref("p-place", "place"); pref("p-section", "section");
    $("p-dupes").addEventListener("click", function () { prefs.dupes = !prefs.dupes; savePrefs(); render(); });
    document.querySelectorAll("#packing [data-show]").forEach(function (b) {
      b.addEventListener("click", function () { prefs.show = b.dataset.show; savePrefs(); render(); });
    });
    $("p-search").addEventListener("input", function () { query = $("p-search").value.trim(); render(); });
    $("p-showall").addEventListener("click", showAll);
    $("p-reset").addEventListener("click", onReset);
    $("p-copy").addEventListener("click", onCopy);

    $("p-open").addEventListener("click", function () { openAdd(prefs.section); });
    $("p-close").addEventListener("click", closeAdd);
    $("p-back").addEventListener("click", closeAdd);
    $("p-new-section").addEventListener("change", newSection);
    $("p-form").addEventListener("submit", onAdd);
    $("p-new").addEventListener("keydown", function (ev) { // Enter adds, Shift+Enter is a new line
      if (ev.key === "Enter" && !ev.shiftKey && !ev.isComposing) { ev.preventDefault(); $("p-form").requestSubmit(); }
    });
    document.addEventListener("keydown", function (ev) { if (ev.key === "Escape") closeAdd(); });

    $("p-edit-form").addEventListener("submit", onEdit);
    $("p-delete").addEventListener("click", onDelete);
    $("p-cancel").addEventListener("click", function () { $("p-edit").close(); });

    // The list can be shared: pick up changes made by someone else or on
    // another device, on coming back to the page and while it's open.
    document.addEventListener("visibilitychange", function () { if (!document.hidden) load(); });
    setInterval(function () { if (!document.hidden && !pending) load(true); }, 15000);
    load();
  });
})();
