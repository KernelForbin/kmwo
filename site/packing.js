/* Packing list. Items live in the packing_items table (0009), never in this
   file. Taps show at once and are saved one after another in the background;
   if a save fails, the list reloads so the screen matches what's stored.

   Each item is to pack, packed (done) or N/A this trip (na); a tap moves it
   to the next one.

   Tags go on items or on whole sections; a section's tags count for every
   item in it, including ones added later. (0011 to 0013)

   What's on screen is built in this order: search, section and tag filters,
   then duplicates folded together, then All / To pack / Packed / N/A, then
   sorting. */
(function () {
  "use strict";

  var K = window.KMWO;
  var $ = function (id) { return document.getElementById(id); };
  var NEW = "\u0000new";
  var NO_TAG = "\u0000none";
  var FIELDS = "id, section, name, done, na, tags, position";
  var NEXT = { todo: "done", done: "na", na: "todo" };

  var items = [], tags = [], secs = [], loaded = false; // secs: packing_sections rows
  var query = "";
  var prefs = { show: "all", sort: "list", place: "mixed", section: "", dupes: false, tags: [], folded: [] };
  try { Object.assign(prefs, JSON.parse(localStorage.getItem("packing.prefs") || "{}")); } catch (e) { /* defaults */ }
  function savePrefs() {
    try { localStorage.setItem("packing.prefs", JSON.stringify(prefs)); } catch (e) { /* not remembered */ }
  }

  /* ---- data ---- */

  var queue = Promise.resolve(), pending = 0, edits = 0;

  // quiet: a background check, so nothing to say if it fails.
  function load(quiet) {
    var at = edits;
    return Promise.all([
      K.db.from("packing_items").select(FIELDS).order("position"),
      K.db.from("packing_tags").select("name, position").order("position").order("name"),
      K.db.from("packing_sections").select("name, position, tags").order("name")
    ]).then(function (both) {
      var r = both[0], names;
      if (r.error) throw r.error;
      if (both[1].error) throw both[1].error;
      if (both[2].error) throw both[2].error;
      if (pending || at !== edits) return; // something was tapped meanwhile
      names = both[1].data.map(function (t) { return t.name; });
      if (loaded && JSON.stringify([items, tags, secs]) === JSON.stringify([r.data, names, both[2].data])) return;
      items = r.data;
      tags = names;
      secs = both[2].data;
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

  function stateOf(i) { return i.na ? "na" : i.done ? "done" : "todo"; }
  function snapshot(list) {
    var s = {};
    list.forEach(function (i) { s[i.id] = stateOf(i); });
    return s;
  }
  function setStates(want) { // { id: state }
    Object.keys(NEXT).forEach(function (s) {
      var hit = items.filter(function (i) { return want[i.id] === s && stateOf(i) !== s; });
      if (!hit.length) return;
      var ids = hit.map(function (i) { return i.id; }), change = { done: s === "done", na: s === "na" };
      hit.forEach(function (i) { Object.assign(i, change); });
      save(function () { return K.db.from("packing_items").update(change).in("id", ids); });
    });
  }
  function setAll(list, state) {
    var want = {};
    list.forEach(function (i) { want[i.id] = state; });
    setStates(want);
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

  function sections() { // in list order: as arranged, then by first item
    var seen = [];
    items.slice().sort(function (a, b) { return a.position - b.position; })
      .forEach(function (i) { if (seen.indexOf(i.section) < 0) seen.push(i.section); });
    function at(s) { var p = sec(s).position; return p == null ? Infinity : p; }
    return seen.map(function (s, n) { return { s: s, at: at(s), n: n }; })
      .sort(function (a, b) { return a.at === b.at ? a.n - b.n : a.at - b.at; })
      .map(function (x) { return x.s; });
  }

  function sec(name) {
    return secs.find(function (s) { return s.name === name; }) || { name: name, position: null, tags: [] };
  }
  // Changes a section's row, here and in the database.
  function setSec(name, change) {
    secs = secs.filter(function (s) { return s.name !== name; }).concat([Object.assign({}, sec(name), change)])
      .sort(function (a, b) { return a.name < b.name ? -1 : 1; });
    save(function () {
      return K.db.from("packing_sections").upsert(Object.assign({ name: name }, change), { onConflict: "user_id,name" });
    });
  }

  /* ---- tags ---- */

  function hasMark(i, t) { return i.tags.indexOf(t) >= 0 || sec(i.section).tags.indexOf(t) >= 0; }
  function untagged(i) { return !tags.some(function (t) { return hasMark(i, t); }); }
  function withTag(list, t, on) {
    return list.filter(function (x) { return x !== t; }).concat(on ? [t] : []);
  }

  // After a tap the row stays where it is for a moment, even if it no longer
  // belongs in this view, so it can be tapped again to reach N/A. "held" has
  // the state each tapped item had before.
  var held = new Map(), settleTimer;
  function hold(list) {
    list.forEach(function (i) { if (!held.has(i.id)) held.set(i.id, stateOf(i)); });
    clearTimeout(settleTimer);
    settleTimer = setTimeout(function () { release(); render(); }, 2500);
  }
  function release() { clearTimeout(settleTimer); held.clear(); }

  function combine(states) {
    if (states.every(function (s) { return s === "na"; })) return "na";
    return states.indexOf("todo") < 0 ? "done" : "todo";
  }
  function withState(e) {
    e.state = combine(e.copies.map(stateOf));
    e.at = combine(e.copies.map(function (i) { return held.get(i.id) || stateOf(i); }));
    return e;
  }
  function hasTag(e, t) {
    return e.copies.some(function (i) { return t === NO_TAG ? untagged(i) : hasMark(i, t); });
  }

  // Entries are { item, copies, state, at }: at is the state to file it
  // under. With duplicates hidden, one entry stands for every copy, and
  // ticking it ticks them all.
  function entries(list, order) {
    var sorted = list.slice().sort(function (a, b) {
      return order.indexOf(a.section) - order.indexOf(b.section) || a.position - b.position;
    });
    if (!prefs.dupes) return sorted.map(function (i) { return withState({ item: i, copies: [i] }); });
    var map = new Map();
    sorted.forEach(function (i) {
      var k = key(i.name), e = map.get(k);
      if (e) e.copies.push(i); else map.set(k, { item: i, copies: [i] });
    });
    return Array.from(map.values()).map(withState);
  }

  function arrange(list, alpha) {
    var out = list.slice();
    if (alpha) out.sort(function (a, b) { return byName(a.item.name, b.item.name); });
    if (prefs.place !== "mixed") {
      var rank = prefs.place === "top" ? { todo: 0, done: 1, na: 2 } : { done: 0, na: 1, todo: 2 };
      out.sort(function (a, b) { return rank[a.at] - rank[b.at]; });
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

  // A row of on/off tag buttons. pressed(tag) says which are on.
  function chips(host, names, pressed, onTap) {
    if (host.dataset.names !== JSON.stringify(names)) {
      host.dataset.names = JSON.stringify(names);
      host.textContent = "";
      names.forEach(function (t) {
        var b = el("button", t === NEW ? "new" : "", t === NO_TAG ? "No tags" : t === NEW ? "+ New tag" : t);
        b.type = "button"; b.dataset.tag = t;
        host.appendChild(b);
      });
    }
    Array.from(host.children).forEach(function (b) {
      if (b.dataset.tag !== NEW) b.setAttribute("aria-pressed", pressed(b.dataset.tag) ? "true" : "false");
      b.onclick = function () { onTap(b.dataset.tag, b); };
    });
  }
  // For the add and edit forms: the buttons themselves hold the choice.
  function pickTags(host, chosen) {
    chips(host, tags.concat([NEW]), function (t) { return chosen.indexOf(t) >= 0; }, function (t, b) {
      if (t === NEW) {
        askTag(function (name) { pickTags(host, pickedTags(host).concat([name])); });
        return;
      }
      b.setAttribute("aria-pressed", b.getAttribute("aria-pressed") === "true" ? "false" : "true");
    });
  }
  function pickedTags(host) {
    return Array.from(host.children).filter(function (b) { return b.getAttribute("aria-pressed") === "true"; })
      .map(function (b) { return b.dataset.tag; });
  }
  // The small tag labels, or null if there are none.
  function labels(test) {
    var line = el("small", "tags");
    tags.filter(test).forEach(function (t) { line.appendChild(el("i", "", t)); });
    return line.childElementCount ? line : null;
  }

  var tagging = ""; // the tag being put on items and sections by tapping, if any

  function row(e, flat, group) {
    var li = el("li", "pack-row" + (tagging || e.state === "todo" ? "" : " " + e.state));
    li.dataset.state = e.state;
    var lab = el("label"), box = el("input"), text = el("span", "", e.item.name);
    box.type = "checkbox"; box.id = "c-" + (group || "") + e.item.id;
    if (tagging) {
      box.checked = hasTag(e, tagging);
      // On through its section, so it can only be changed there.
      box.disabled = e.copies.some(function (i) { return sec(i.section).tags.indexOf(tagging) >= 0; });
      box.addEventListener("change", function () { tagEntry(e, box.checked); });
    } else {
      box.checked = e.state === "done";
      box.indeterminate = e.state === "na";
      box.addEventListener("change", function () { tick(e); });
      if (e.state === "na") text.appendChild(el("b", "pill-na", "N/A"));
    }
    var others = e.copies.slice(1).map(function (i) { return i.section; });
    var note = [];
    if (flat) note.push(e.item.section);
    if (others.length) note.push("Also in " + others.filter(function (s, i) { return others.indexOf(s) === i; }).join(", "));
    if (note.length) text.appendChild(el("small", "", note.join(" \u00b7 ")));
    // Under its section heading, only what the section doesn't already show.
    var line = labels(function (t) {
      return e.copies.some(function (i) {
        return flat || e.copies.length > 1 ? hasMark(i, t) : i.tags.indexOf(t) >= 0;
      });
    });
    if (line) text.appendChild(line);
    lab.append(box, text);
    li.append(lab, iconBtn("M5 12h.01M12 12h.01M19 12h.01", "Edit " + e.item.name, function () { openEdit(e.item); }));
    return li;
  }

  // tag: this group is a tag (or NO_TAG) instead of a section.
  function group(name, all, shown, alpha, tag) {
    var g = el("div", "pack-group"), head = el("div", "pack-ghead"), fold = el("button", "fold");
    var k = tag ? "tag:" + tag : name;
    // A search always opens the sections it matches.
    var open = !!query || prefs.folded.indexOf(k) < 0;
    var n = all.filter(function (e) { return e.state === "done"; }).length;
    var need = all.filter(function (e) { return e.state !== "na"; }).length;
    fold.type = "button"; fold.id = "f-" + k; fold.setAttribute("aria-expanded", open ? "true" : "false");
    var title = el("span", "ttl"), line = tag ? null : labels(function (t) { return sec(name).tags.indexOf(t) >= 0; });
    title.appendChild(el("span", "nm", name));
    if (line) title.appendChild(line);
    fold.append(icon("M6 9l6 6 6-6"), title,
      el("span", "ct" + (need && n === need ? " full" : ""), need ? n + "/" + need : "N/A"));
    fold.addEventListener("click", function () {
      var i = prefs.folded.indexOf(k);
      if (i < 0) prefs.folded.push(k); else prefs.folded.splice(i, 1);
      savePrefs(); render();
    });
    if (tagging && !tag) {
      var wrap = el("label", "secbox"), box = el("input");
      box.type = "checkbox"; box.id = "s-" + name;
      box.checked = sec(name).tags.indexOf(tagging) >= 0;
      box.setAttribute("aria-label", "Whole section: " + name);
      box.addEventListener("change", function () {
        setSec(name, { tags: withTag(sec(name).tags, tagging, box.checked) });
        render();
      });
      wrap.appendChild(box); head.appendChild(wrap);
    }
    head.append(fold);
    if (tag !== NO_TAG) {
      var more = iconBtn("M5 12h.01M12 12h.01M19 12h.01", "Edit " + (tag ? "tag " : "section ") + name, function () {
        if (tag) askTag(null, tag); else openSection(name);
      });
      more.classList.add("dots");
      head.append(more);
    }
    head.append(iconBtn("M12 5v14M5 12h14", "Add to " + name, function () {
      if (tag) openAdd("", tag === NO_TAG ? [] : [tag]); else openAdd(name);
    }));
    g.appendChild(head);
    if (open) {
      var ul = el("ul");
      arrange(shown, alpha).forEach(function (e) { ul.appendChild(row(e, !!tag, tag ? k + "-" : "")); });
      g.appendChild(ul);
    }
    return g;
  }

  function tally(list) {
    var n = { all: list.length, todo: 0, done: 0, na: 0 };
    list.forEach(function (e) { n[e.state]++; });
    return n;
  }

  function render() {
    if (!loaded) return;
    var focus = document.activeElement && document.activeElement.id;
    var order = sections();
    if (prefs.section && order.indexOf(prefs.section) < 0) prefs.section = "";

    var whole = entries(items, order);
    var sum = tally(whole), need = sum.all - sum.na;
    $("p-count").textContent = sum.done + " of " + need + " packed" + (sum.na ? " \u00b7 " + sum.na + " N/A" : "");
    $("p-meter").style.width = (need ? sum.done / need * 100 : 0) + "%";

    prefs.tags = prefs.tags.filter(function (t) { return t === NO_TAG || tags.indexOf(t) >= 0; });
    $("p-tags").hidden = false;
    $("p-tagfilter").hidden = $("p-tagstart").hidden = $("p-tagedit").hidden = !tags.length;
    if ($("p-tagedits").open) drawTagList();
    if ($("p-secedits").open) drawSecList();
    document.querySelectorAll(".pack-tagfield").forEach(function (f) { f.hidden = false; });
    if (tagging && tags.indexOf(tagging) < 0) tagging = "";
    if (tagging) tagOptions(tagging);
    chips($("p-tagfilter"), tags.concat([NO_TAG]), function (t) { return prefs.tags.indexOf(t) >= 0; }, function (t) {
      var i = prefs.tags.indexOf(t);
      if (i < 0) prefs.tags.push(t); else prefs.tags.splice(i, 1);
      changeView();
    });
    pickTags($("p-new-tags"), pickedTags($("p-new-tags")));

    var q = query.toLowerCase();
    var base = entries(items.filter(function (i) {
      return (!prefs.section || i.section === prefs.section) && (!q || i.name.toLowerCase().indexOf(q) >= 0) &&
        (!prefs.tags.length || prefs.tags.some(function (t) { return hasTag({ copies: [i] }, t); }));
    }), order);
    var counts = tally(base);
    document.querySelectorAll("#packing [data-show]").forEach(function (b) {
      var on = b.dataset.show === prefs.show;
      b.classList.toggle("on", on);
      b.setAttribute("aria-pressed", on ? "true" : "false");
      b.textContent = { all: "All", todo: "To pack", done: "Packed", na: "N/A" }[b.dataset.show] + " " + counts[b.dataset.show];
    });
    var shown = base.filter(function (e) { return prefs.show === "all" || e.at === prefs.show; });

    $("p-sort").value = prefs.sort;
    $("p-place").value = prefs.place;
    $("p-dupes").setAttribute("aria-checked", prefs.dupes ? "true" : "false");
    options($("p-section"), [["", "All sections"]].concat(order.map(function (s) { return [s, s]; })), prefs.section);
    var pick = $("p-new-section").value;
    options($("p-new-section"), order.map(function (s) { return [s, s]; }).concat([[NEW, "New section\u2026"]]), pick);
    newSection();

    var host = $("p-list");
    // Tagging needs the section headings, to tag a whole section.
    var sort = tagging && (prefs.sort === "flat" || prefs.sort === "tag") ? "list" : prefs.sort;
    host.textContent = "";
    if (sort === "flat") {
      if (shown.length) {
        var g = el("div", "pack-group"), ul = el("ul", "flat");
        arrange(shown, true).forEach(function (e) { ul.appendChild(row(e, true)); });
        g.appendChild(ul); host.appendChild(g);
      }
    } else if (sort === "tag") { // an item with two tags is under both
      tags.concat([NO_TAG]).forEach(function (t) {
        if (prefs.tags.length && prefs.tags.indexOf(t) < 0) return;
        var inT = function (e) { return hasTag(e, t); };
        var mine = shown.filter(inT);
        if (mine.length) host.appendChild(group(t === NO_TAG ? "No tags" : t, base.filter(inT), mine, false, t));
      });
    } else {
      var names = sort === "section" || sort === "both" ? order.slice().sort(byName) : order;
      names.forEach(function (s) {
        var inS = function (e) { return e.item.section === s; };
        var mine = shown.filter(inS);
        if (mine.length) host.appendChild(group(s, base.filter(inS), mine, sort === "item" || sort === "both"));
      });
    }
    $("p-empty").hidden = shown.length > 0;
    $("p-empty").firstElementChild.textContent = !items.length ? "Nothing here yet. Add your first item."
      : !base.length ? "No items match." : prefs.show === "todo" ? "Everything here is packed." : prefs.show === "na" ? "Nothing here is N/A."
      : "Nothing here is packed yet.";
    $("p-showall").hidden = !items.length;
    $("p-reset").disabled = !items.some(function (i) { return i.done || i.na; });
    $("p-unclear").hidden = !lastClear();
    document.body.classList.toggle("tagging", !!tagging);
    $("p-tagbar").hidden = !tagging;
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

  function tick(e) {
    var to = NEXT[e.state], before = {};
    hold(e.copies);
    e.copies.forEach(function (i) { before[i.id] = held.get(i.id); });
    setAll(e.copies, to);
    render();
    // It's about to leave this view, so offer the way back.
    if (prefs.show !== "all") {
      toast({ todo: "To pack: ", done: "Packed: ", na: "N/A: " }[to] + e.item.name, function () { release(); setStates(before); });
    }
  }

  function tagOptions(value) {
    options($("p-tagpick"), tags.map(function (t) { return [t, t]; }).concat([[NEW, "New tag\u2026"]]), value);
  }

  // Asks for a name, creates the tag, then calls then(name). A name that's
  // already a tag, in any case, is that tag. With old, renames that tag.
  var afterTag = null, oldTag = "";
  function askTag(then, old) {
    afterTag = then;
    oldTag = old || "";
    $("p-newtag-title").textContent = old ? "Edit tag" : "New tag";
    $("p-newtag-ok").textContent = old ? "Save" : "Create";
    $("p-newtag-delete").hidden = !old;
    $("p-newtag-name").value = oldTag;
    $("p-newtag-name").setCustomValidity("");
    $("p-newtag").showModal();
  }
  function onNewTag(ev) {
    ev.preventDefault();
    var name = $("p-newtag-name").value.trim().replace(/\s+/g, " ");
    if (!name) { $("p-newtag-name").focus(); return; }
    var have = tags.find(function (t) { return t.toLowerCase() === name.toLowerCase(); });
    if (oldTag) {
      if (have && have !== oldTag) { // two tags can't share a name
        $("p-newtag-name").setCustomValidity(have + " is already a tag.");
        $("p-newtag-name").reportValidity();
        return;
      }
      $("p-newtag").close();
      if (name !== oldTag) changeTag(oldTag, name);
      return;
    }
    if (!have) {
      var row = { name: name, position: tags.length + 1 };
      tags = tags.concat([name]);
      save(function () {
        return K.db.from("packing_tags").upsert(row, { onConflict: "user_id,name", ignoreDuplicates: true });
      });
    }
    $("p-newtag").close();
    afterTag(have || name);
    render();
    toast(have ? have + " is already a tag" : "Created the tag " + name);
  }

  // Renames a tag everywhere on this page and in the database; to "" deletes it.
  function changeTag(old, name) {
    function swap(list, pre) {
      return list.map(function (t) { return t === pre + old ? (name ? pre + name : "") : t; }).filter(Boolean);
    }
    tags = swap(tags, "");
    items.concat(secs).forEach(function (o) { o.tags = swap(o.tags, ""); });
    prefs.tags = swap(prefs.tags, "");
    prefs.folded = swap(prefs.folded, "tag:");
    if (tagging === old) tagging = name;
    save(function () {
      return name ? K.db.rpc("rename_packing_tag", { old_name: old, new_name: name })
        : K.db.rpc("delete_packing_tag", { old_name: old });
    });
    changeView();
    toast(name ? "Renamed " + old + " to " + name : "Deleted the tag " + old);
  }
  function tagUses(t) { return items.filter(function (i) { return hasMark(i, t); }).length; }

  // A list of names with up and down arrows, for tags and for sections.
  function drawOrder(host, names, note, onTap, onMove) {
    var focus = document.activeElement && document.activeElement.id;
    host.textContent = "";
    names.forEach(function (name, n) {
      var line = el("div"), b = el("button", "name", name);
      b.type = "button"; b.id = host.id + "-" + n;
      b.appendChild(el("small", "", note(name)));
      b.addEventListener("click", function () { onTap(name); });
      line.appendChild(b);
      [[-1, "up", "M6 15l6-6 6 6"], [1, "down", "M6 9l6 6 6-6"]].forEach(function (a) {
        var to = n + a[0], m = iconBtn(a[2], "Move " + name + " " + a[1], function () {
          var next = names.slice();
          next.splice(to, 0, next.splice(n, 1)[0]);
          onMove(next);
          // Stay on the arrow that was pressed, now on its new line.
          var btn = $(host.id + "-" + to + a[1]);
          (btn.disabled ? $(host.id + "-" + to) : btn).focus();
        });
        m.id = host.id + "-" + n + a[1];
        m.disabled = to < 0 || to >= names.length;
        line.appendChild(m);
      });
      host.appendChild(line);
    });
    if (focus && host.contains($(focus))) $(focus).focus({ preventScroll: true });
  }
  function drawTagList() {
    drawOrder($("p-taglist"), tags, function (t) {
      return plural(tagUses(t), "item");
    }, function (t) { askTag(null, t); }, function (next) {
      tags = next;
      var rows = next.map(function (t, n) { return { name: t, position: n + 1 }; });
      save(function () { return K.db.from("packing_tags").upsert(rows, { onConflict: "user_id,name" }); });
      render();
    });
  }
  function drawSecList() {
    drawOrder($("p-seclist"), sections(), function (s) { return plural(inSection(s).length, "item"); }, openSection, function (next) {
      var rows = next.map(function (s, n) { return { name: s, position: n + 1 }; });
      rows.forEach(function (r) {
        var have = secs.find(function (s) { return s.name === r.name; });
        if (have) have.position = r.position; else secs.push(Object.assign(sec(r.name), r));
      });
      secs.sort(function (a, b) { return a.name < b.name ? -1 : 1; });
      save(function () { return K.db.from("packing_sections").upsert(rows, { onConflict: "user_id,name" }); });
      // An A-Z order would hide the change, so go back to your own order.
      prefs.sort = { section: "list", both: "item" }[prefs.sort] || prefs.sort;
      changeView();
    });
  }
  function askDeleteTag() {
    var t = oldTag, n = tagUses(t);
    $("p-newtag").close();
    confirmBox("Delete the tag " + t + "?", (n ? "It comes off " + plural(n, "item") + ". The items stay on the list. " : "No items use it. ") +
      "This can't be undone.", "Delete tag", function () {
      changeTag(t, "");
      if (!tags.length) $("p-tagedits").close();
    });
  }

  function startTagging() {
    var pick = prefs.tags.length === 1 && prefs.tags[0] !== NO_TAG ? prefs.tags[0] : $("p-tagpick").value;
    tagOptions(pick === NEW ? "" : pick);
    tagging = $("p-tagpick").value;
    prefs.tags = []; // or untagged items couldn't be reached
    changeView();
  }
  function tagEntry(e, on) {
    e.copies.forEach(function (c) {
      var i = items.find(function (x) { return x.id === c.id; });
      if (!i || hasMark(i, tagging) === on) return;
      var next = withTag(i.tags, tagging, on);
      i.tags = next;
      save(function () { return K.db.from("packing_items").update({ tags: next }).eq("id", i.id); });
    });
    render();
  }

  function showAll() {
    prefs.show = "all"; prefs.section = ""; prefs.tags = []; query = ""; $("p-search").value = "";
    changeView();
  }
  function changeView() { release(); savePrefs(); render(); }

  function newSection() { $("p-newsec-wrap").hidden = $("p-new-section").value !== NEW; }

  function openAdd(section, withTags) {
    if (withTags) pickTags($("p-new-tags"), withTags);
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
    var rows = [], also = "", set = pickedTags($("p-new-tags"));
    $("p-new").value.split("\n").forEach(function (line) {
      // Pasted notes may carry bullets and boxes: "* [x] Name".
      var m = line.trim().match(/^(?:[*\u2022-]\s+)?(?:\[([ xX-]?)\]\s*)?(.*)$/);
      var name = m[2].trim().slice(0, 200);
      if (!name) return;
      var twin = items.concat(rows).find(function (i) { return key(i.name) === key(name); });
      if (twin) also = twin.section;
      rows.push({ id: crypto.randomUUID(), section: section, name: name, done: /x/i.test(m[1] || ""),
        na: m[1] === "-", tags: set, position: ++pos });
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
    pickTags($("p-edit-tags"), item.tags);
    fromSection();
    $("p-edit").showModal();
  }
  // Says what the item gets from its section, since those aren't on its buttons.
  function fromSection() {
    var got = sec($("p-edit-section").value).tags;
    $("p-edit-from").hidden = !got.length;
    $("p-edit-from").textContent = "Already tagged through its section: " + got.join(", ") + ".";
  }
  function onEdit(ev) {
    ev.preventDefault();
    var name = $("p-edit-name").value.trim(), section = $("p-edit-section").value;
    if (!name) return;
    var id = editing.id, change = { name: name, section: section, tags: pickedTags($("p-edit-tags")) };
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

  // Our own dialog, because browsers can offer to silence confirm().
  var onYes = null;
  function confirmBox(title, text, yes, run) {
    $("p-clear-title").textContent = title;
    $("p-clear-text").textContent = text;
    $("p-clear-yes").textContent = yes;
    onYes = run;
    $("p-clear").showModal();
  }

  /* A section is just a name on its items, so renaming one updates them all. */
  var editSec = "";
  function openSection(name) {
    editSec = name;
    $("p-secedit-name").value = name;
    pickTags($("p-sec-tags"), sec(name).tags);
    $("p-secedit").showModal();
  }
  function inSection(s) { return items.filter(function (i) { return i.section === s; }); }
  function onSection(ev) {
    ev.preventDefault();
    var old = editSec, name = $("p-secedit-name").value.trim().replace(/\s+/g, " ");
    if (!name) { $("p-secedit-name").focus(); return; }
    $("p-secedit").close();
    var set = pickedTags($("p-sec-tags")), was = sec(old);
    function setTags(s) {
      if (JSON.stringify(was.tags) !== JSON.stringify(set)) { setSec(s, { tags: set }); render(); }
    }
    if (name === old) { setTags(old); return; }
    var twin = sections().find(function (s) { return s !== old && s.toLowerCase() === name.toLowerCase(); });
    if (!twin) { renameSection(old, name); setTags(name); return; }
    confirmBox("Combine with " + twin + "?", "There's already a section called " + twin + ". This moves " +
      plural(inSection(old).length, "item") + " from " + old + " into it, and " + twin + "'s tags apply to them.", "Combine", function () { renameSection(old, twin); });
  }
  function renameSection(old, name) {
    var adding = $("p-new-section").value === old;
    inSection(old).forEach(function (i) { i.section = name; });
    var there = secs.some(function (s) { return s.name === name; });
    if (there) secs = secs.filter(function (s) { return s.name !== old; });
    else secs.forEach(function (s) { if (s.name === old) s.name = name; });
    save(function () { return K.db.rpc("rename_packing_section", { old_name: old, new_name: name }); });
    if (prefs.section === old) prefs.section = name;
    var f = prefs.folded.indexOf(old);
    if (f >= 0) prefs.folded.splice(f, 1);
    changeView();
    if (adding) $("p-new-section").value = name;
    toast("Renamed " + old + " to " + name);
  }
  function askDeleteSection() {
    var old = editSec;
    $("p-secedit").close();
    confirmBox("Delete " + old + "?", "This deletes the section and its " + plural(inSection(old).length, "item") +
      ", for everyone using this list. You can undo it right after.", "Delete section", function () {
      var gone = inSection(old).map(function (i) { return Object.assign({}, i); });
      if (!gone.length) return;
      var had = secs.find(function (s) { return s.name === old; });
      remove(gone);
      if (had) {
        secs = secs.filter(function (s) { return s !== had; });
        save(function () { return K.db.from("packing_sections").delete().eq("name", old); });
      }
      changeView();
      toast("Deleted " + old, function () { insert(gone); if (had) setSec(old, had); });
    });
  }

  /* Clear all always asks first. What was cleared is kept on this device for
     a day, so it can be undone after the message is gone. */
  var CLEARED = "packing.cleared", clearedHere = null;
  function lastClear() {
    var c = clearedHere;
    try { c = JSON.parse(localStorage.getItem(CLEARED) || "null") || c; } catch (e) { /* this visit only */ }
    return c && Date.now() - c.at < 24 * 3600 * 1000 ? c : null;
  }
  function plural(n, word) { return n + " " + word + (n === 1 ? "" : "s"); }

  function askClear() {
    var na = items.filter(function (i) { return i.na; }).length;
    var done = items.filter(function (i) { return i.done && !i.na; }).length;
    var parts = [];
    if (done) parts.push(plural(done, "packed item"));
    if (na) parts.push(plural(na, "N/A item"));
    confirmBox("Clear all checks?", "This unchecks " + parts.join(" and ") +
      " in every section, for everyone using this list. You can undo it on this device for 24 hours.",
      "Clear all", clearAll);
  }
  function clearAll() {
    var was = items.filter(function (i) { return i.done || i.na; });
    if (!was.length) return;
    clearedHere = { at: Date.now(), states: snapshot(was) };
    try { localStorage.setItem(CLEARED, JSON.stringify(clearedHere)); } catch (e) { /* this visit only */ }
    release();
    setAll(was, "todo");
    render();
    toast("Cleared " + plural(was.length, "item"), undoClear);
  }
  function undoClear() {
    var c = lastClear();
    if (!c) return;
    clearedHere = null;
    try { localStorage.removeItem(CLEARED); } catch (e) { /* nothing stored */ }
    release();
    setStates(c.states);
    render();
    toast("Checks are back");
  }

  // Copies what's on screen, in the same "[x] item" form it can be pasted back in.
  function onCopy() {
    var out = [];
    document.querySelectorAll("#p-list .pack-group").forEach(function (g) {
      var nm = g.querySelector(".nm");
      if (nm) out.push((out.length ? "\n" : "") + nm.textContent);
      g.querySelectorAll(".pack-row").forEach(function (r) {
        out.push("* [" + { todo: " ", done: "x", na: "-" }[r.dataset.state] + "] " + r.querySelector("label > span").firstChild.data);
      });
    });
    navigator.clipboard.writeText(out.join("\n")).then(
      function () { toast("Copied the list"); },
      function () { K.showError("Couldn't copy the list."); });
  }

  /* ---- start ---- */

  K.ready.then(function () {
    function pref(id, name) {
      $(id).addEventListener("change", function () { prefs[name] = $(id).value; changeView(); });
    }
    pref("p-sort", "sort"); pref("p-place", "place"); pref("p-section", "section");
    $("p-dupes").addEventListener("click", function () { prefs.dupes = !prefs.dupes; changeView(); });
    document.querySelectorAll("#packing [data-show]").forEach(function (b) {
      b.addEventListener("click", function () { prefs.show = b.dataset.show; changeView(); });
    });
    $("p-search").addEventListener("input", function () { query = $("p-search").value.trim(); release(); render(); });
    $("p-showall").addEventListener("click", showAll);
    $("p-reset").addEventListener("click", askClear);
    $("p-clear-no").addEventListener("click", function () { $("p-clear").close(); });
    $("p-clear-yes").addEventListener("click", function () { $("p-clear").close(); onYes(); });
    $("p-unclear").addEventListener("click", undoClear);
    $("p-tagstart").addEventListener("click", startTagging);
    $("p-secs").addEventListener("click", function () { drawSecList(); $("p-secedits").showModal(); });
    $("p-secedits-done").addEventListener("click", function () { $("p-secedits").close(); });
    $("p-edit-section").addEventListener("change", fromSection);
    $("p-tagpick").addEventListener("change", function () {
      if ($("p-tagpick").value !== NEW) { tagging = $("p-tagpick").value; render(); return; }
      $("p-tagpick").value = tagging; // stays on this one if they cancel
      askTag(function (name) { tagging = name; });
    });
    $("p-tagnew").addEventListener("click", function () { askTag(function () {}); });
    $("p-secedit-form").addEventListener("submit", onSection);
    $("p-secedit-cancel").addEventListener("click", function () { $("p-secedit").close(); });
    $("p-secedit-delete").addEventListener("click", askDeleteSection);
    $("p-tagedit").addEventListener("click", function () { drawTagList(); $("p-tagedits").showModal(); });
    $("p-tagedits-done").addEventListener("click", function () { $("p-tagedits").close(); });
    $("p-newtag-name").addEventListener("input", function () { $("p-newtag-name").setCustomValidity(""); });
    $("p-newtag-delete").addEventListener("click", askDeleteTag);
    $("p-newtag-form").addEventListener("submit", onNewTag);
    $("p-newtag-cancel").addEventListener("click", function () { $("p-newtag").close(); });
    $("p-tagdone").addEventListener("click", function () { tagging = ""; render(); });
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
