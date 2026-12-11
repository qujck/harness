// The SQL pane (components/sql): a box for a statement, the database it runs on, and its rows under it as a table to
// sort, filter and copy. Nothing runs until Run is pressed (or Ctrl+Enter). A statement an agent shows (agent-sql)
// waits above the box until it is taken or put aside; the agent attached to the pane has its own put in the box at once. S.sql, from component.py, has the databases and those statements.
// Each pane's element is made once and moved back whenever a redraw rebuilds round it, so its rows, scroll and typing
// stay; a pane's statement and database are kept in this browser, its rows only while the page is open.
PANE_TYPES.sql = "SQL";
(PANE_GROUPS.find(([g]) => g === "Tools") || PANE_GROUPS[0])[1].push(["sql", "Run a query on a database and read its rows as a table"]);
PANE_ICON.sql = `<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"><ellipse cx="8" cy="3.8" rx="5" ry="1.9"/><path d="M3 3.8v8.4c0 1 2.2 1.9 5 1.9s5-.9 5-1.9V3.8M3 8c0 1 2.2 1.9 5 1.9S13 9 13 8"/></svg>`;

const SQL_CHUNK = 300, SQL_RECENT = 30, SQL_SECONDS = 30;
// A live server is used only once the owner has said so: the pane asks when one is chosen, and again
// after SQL_SURE with nothing done in the pane. Until then nothing runs on it.
const SQL_SURE = 5 * 60000;
const sqlAsks = p => !!sqlDb(p.conn)?.live && !p.busy && !(p.sure === p.conn && Date.now() - p.used < SQL_SURE);
const sqlPanes = {};   // pane id -> {el, conn, sql, limit, got, sort, dir, find, rows, shown, busy, top, left}
const sqlRead = (key, or) => { try { return JSON.parse(localStorage.getItem(key)) ?? or; } catch (e) { return or; } };
const sqlKeep = (key, v) => { try { localStorage.setItem(key, JSON.stringify(v)); } catch (e) {} };
// The rows a pane shows, kept for this browser tab alone, so a page read again still has them: gone with the tab, and never
// sent anywhere. A result too big for the browser to keep is kept as far as it fits, and says so.
const sqlHoldSoon = p => { clearTimeout(p.holding); p.holding = setTimeout(() => sqlHold(p), 300); };   // once the page has drawn: a big result takes a moment
function sqlHold(p) {
  const key = "sqlgot:" + p.id; if (!p.got) return sessionStorage.removeItem(key);
  for (let n = p.got.rows.length; ; n = Math.floor(n / 2)) {
    const got = n === p.got.rows.length ? p.got : {...p.got, rows: p.got.rows.slice(0, n), cut: p.got.cut || p.got.rows.length};
    try { return sessionStorage.setItem(key, JSON.stringify({got, sort: p.sort, dir: p.dir, find: p.find})); } catch (e) { if (n < 2) return sessionStorage.removeItem(key); }
  }
}
const sqlHeld = id => { try { return JSON.parse(sessionStorage.getItem("sqlgot:" + id)) || {}; } catch (e) { return {}; } };
const sqlDb = id => (S?.sql?.on || []).find(c => c.id === id);
const sqlPost = (path, body) => fetch("/api/sql/" + path, {method: "POST", headers: {"Content-Type": "application/json", "X-Team-Say": "1"}, body: JSON.stringify(body)});

function sqlNew(id) {
  const el = document.createElement("div");
  el.className = "sqlin";
  el.innerHTML = `<div class="sqltop"><button class="sqlicon sqltell">${SH_TELL}</button><button class="sqlicon sqlattach">${MENU_ICON.owner}</button></div><div class="sqloffers"></div>
    <section class="sqlbox sqlask"><div class="sqlhd"><b>Query</b><span class="sqlnote"></span><button class="sqlpick sqlclear"></button><button class="sqlpick sqlreset" title="Put the panel back as it opens: the box, the rows, the server and database, the row limit and the line between them. A query still running is no longer waited for">Reset</button><button class="sqlpick sqlrecent" title="Statements run lately">Recent${MENU_ICON.down}</button></div>
      <div class="sqltextbox"><div class="sqlback" aria-hidden="true"><div></div></div><textarea class="sqltext" rows="5" spellcheck="false" autocomplete="off" autocapitalize="off" writingsuggestions="false" data-gramm="false" placeholder="select …" aria-label="SQL statement"></textarea></div>
      <div class="sqlsure" role="alertdialog" aria-label="Use this live server?" hidden><span></span><button class="sqlpick sqlno"></button><button class="sqlpick sqlyes"></button></div>
      <div class="sqlft"><button class="sqlpick sqlconn" title="The server it runs on"></button><button class="sqlpick sqldb" title="The database its table names are in"></button><span class="seg sqllimit" title="The most rows to fetch">${[100, 500, 2000, 10000].map(n => `<b data-n="${n}">${n.toLocaleString("en-GB")}</b>`).join("")}</span><i>rows at most</i>
        <button class="sqlrun"></button></div></section>
    <div class="sqlsplit" role="separator" aria-orientation="horizontal" aria-label="The query box's height" tabindex="0" title="Drag to share the panel between the query and its rows; double-click to put it back"></div>
    <div class="sqlerr" hidden></div>
    <section class="sqlbox sqlres" hidden><div class="sqlhd"><b>Rows</b><em class="sqln0"></em><span class="sqlsum"></span><input class="sqlfind" type="search" placeholder="Filter" spellcheck="false" aria-label="Filter the rows">
      <button class="sqlpick sqlcopy" title="Copy the rows shown, to paste into a sheet">Copy</button><button class="sqlpick sqlcsv" title="Save the rows shown as a CSV file">CSV</button></div><div class="sqlrows" tabindex="0"></div></section>`;
  const p = sqlPanes[id] = {id, el, conn: "", dbs: {}, put: {}, sql: "", limit: 500, find: "", ...sqlRead("sql:" + id, {}), ...sqlHeld(id), top: 0, left: 0}, $1 = s => el.querySelector(s);
  $1(".sqltext").value = p.sql;
  const save = () => sqlKeep("sql:" + id, {conn: p.conn, dbs: p.dbs, sql: p.sql, limit: p.limit, put: p.put, high: p.high}); p.save = save;
  $1(".sqltext").oninput = e => { p.sql = e.target.value; save(); sqlButtons(p); sqlSuggest(p); };
  $1(".sqltext").addEventListener("scroll", () => sqlShade(p)); new ResizeObserver(() => sqlShade(p)).observe($1(".sqltext"));
  for (const ev of ["blur", "scroll", "pointerdown"]) $1(".sqltext").addEventListener(ev, sqlSuggestOff);
  $1(".sqlconn").onclick = e => sqlMenu(e.currentTarget, "sqlconn:" + id, "Run on", [...new Set((S?.sql?.on || []).map(c => c.group || ""))].map(g => [g, S.sql.on.filter(c => (c.group || "") === g).map(c => [c.id, c.name, [c.note, c.user && `login: ${c.user}`].filter(Boolean).join(" · "), c.live])]), p.conn,
    to => { p.conn = to; save(); sqlButtons(p); });
  $1(".sqldb").onclick = async e => {
    const btn = e.currentTarget, conn = p.conn, got = await sqlNames(conn); if (p.conn !== conn) return;
    if (got.error) return alert(`Its databases could not be read: ${got.error}`);
    const own = d => /^(information_schema|performance_schema|mysql|sys|system|default)$/i.test(d), all = got.databases.slice().sort((a, b) => a.localeCompare(b, "en-GB", {numeric: true}));
    sqlMenu(btn, "sqldb:" + id, "Database", [["", [["", "None", "Name it in the query: database.table"]]], ["Every one at once", sqlAlike(all.filter(d => !own(d))).map(([d, of]) => [d, `All ${of.length} ${d}`, "One query on each, the rows together"])], ["One", [...all.filter(d => !own(d)).map(d => [d, d])]], ["The server's own", all.filter(own).map(d => [d, d])]].filter(([, r]) => r.length), sqlDbOf(p), to => {
      p.dbs[conn] = to; save(); sqlButtons(p); if (to) sqlNames(conn, to); $1(".sqltext").focus();
    });
  };
  $1(".sqllimit").onclick = e => { const b = e.target.closest("[data-n]"); if (b) { p.limit = +b.dataset.n; save(); sqlButtons(p); } };
  $1(".sqlrecent").onclick = e => sqlMenu(e.currentTarget, "sqlrecent:" + id, "Run lately", [["", sqlRead("sqlrecent", []).map((r, i) => [String(i), r.sql.replace(/\s+/g, " ").slice(0, 160), (sqlDb(r.conn)?.name || r.conn) + (r.db ? ` · ${r.db}` : "")])]], null, at => {
    const r = sqlRead("sqlrecent", [])[+at]; if (!r) return;
    if (sqlDb(r.conn)) { p.conn = r.conn; p.dbs[r.conn] = r.db || ""; }
    sqlAdd(p, r.sql); sqlFill(p);
  });
  $1(".sqlrun").onclick = () => sqlRun(p);
  // the line between the query and its rows, dragged, or moved with the arrow keys: the box's height is the owner's from then on
  const split = $1(".sqlsplit"), high = n => { const ta = $1(".sqltext"), room = $1(".sqlask").parentNode.clientHeight - ($1(".sqlask").offsetHeight - ta.offsetHeight) - 110;
    p.high = n == null ? 0 : Math.round(Math.max(54, Math.min(n, room))); ta.style.height = p.high ? p.high + "px" : ""; sqlShade(p); };
  split.onpointerdown = e => {
    if (e.button) return; e.preventDefault(); split.setPointerCapture(e.pointerId); split.classList.add("on"); sqlSuggestOff();
    const from = e.clientY, was = $1(".sqltext").offsetHeight;
    split.onpointermove = m => high(was + m.clientY - from);
    split.onpointerup = split.onpointercancel = () => { split.onpointermove = split.onpointerup = split.onpointercancel = null; split.classList.remove("on"); save(); };
  };
  split.ondblclick = () => { high(null); save(); };
  split.onkeydown = e => { const by = {ArrowUp: -20, ArrowDown: 20}[e.key]; if (by) { e.preventDefault(); e.stopPropagation(); high($1(".sqltext").offsetHeight + by); save(); } };
  if (p.high) $1(".sqltext").style.height = p.high + "px";
  // empties the box and the rows, or with `all` puts the whole panel back as it opens (an attached agent and the
  // statements run lately stay); for ten seconds Clear is Undo, which puts it all back
  const empty = all => {
    const held = p.cleared && !p.sql.trim() && !p.got ? p.cleared : p, kept = Object.fromEntries(["sql", "got", "sort", "dir", "find"].map(k => [k, held[k]]));   // a reset straight after a clear: both are undone
    clearTimeout(p.clearOff); p.cleared = {...kept, ...(all ? {conn: p.conn, dbs: p.dbs, limit: p.limit, high: p.high, put: p.put} : {})}; p.clearOff = setTimeout(() => { p.cleared = null; sqlButtons(p); }, 10000);
    Object.assign(p, {sql: "", got: null, sort: null, dir: 1, find: "", top: 0, left: 0});
    if (all) Object.assign(p, {conn: "", dbs: {}, limit: 500, high: 0, put: {}, sure: null, safe: null, busy: 0, turn: (p.turn || 0) + 1});
  };
  const shown = () => {
    const ta = $1(".sqltext"), err = $1(".sqlerr"); ta.value = p.sql; ta.style.height = p.high ? p.high + "px" : ""; err.hidden = true; err.textContent = ""; $1(".sqlfind").value = p.find;
    sqlFill(p); save(); sqlSuggestOff(); sqlTable(p); sqlHoldSoon(p); ta.focus();
  };
  $1(".sqlreset").onclick = () => { empty(true); shown(); };
  $1(".sqlclear").onclick = () => {
    const was = p.cleared;
    if (!was) empty(false);
    else { const since = p.sql.trim(); clearTimeout(p.clearOff); p.cleared = null; Object.assign(p, was); p.sql = was.sql + (since ? (was.sql.trim().endsWith(";") || !was.sql.trim() ? "" : ";") + "\n\n" + since : ""); }   // what was typed since goes under it
    shown();
  };
  $1(".sqlattach").onclick = e => sqlAttachMenu(p, e.currentTarget);
  $1(".sqltell").onclick = async e => {
    const b = e.currentTarget, r = await sqlPost("tell", {pane: id}).catch(() => null); if (!r?.ok) return alert(r ? (await r.text()).trim() : "The team page's server did not answer");
    b.classList.add("done"); setTimeout(() => b.classList.remove("done"), 1500);
  };
  $1(".sqlyes").onclick = () => { p.sure = p.conn; p.used = Date.now(); sqlButtons(p); $1(".sqltext").focus(); };
  $1(".sqlno").onclick = () => { p.conn = sqlSafe(p); save(); sqlFill(p); $1(".sqltext").focus(); };
  // anything done in the pane keeps the yes; what is done once it has lapsed does not bring it back
  for (const ev of ["input", "pointerdown", "wheel"]) el.addEventListener(ev, () => { if (!sqlAsks(p)) p.used = Date.now(); }, {capture: true, passive: true});
  $1(".sqlfind").oninput = e => { p.find = e.target.value; sqlTable(p); sqlHoldSoon(p); };
  $1(".sqlcopy").onclick = e => {
    const flat = v => v == null ? "" : /[\t\n"]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v;
    navigator.clipboard.writeText([p.got.columns.map(c => c.name), ...p.rows].map(r => r.map(flat).join("\t")).join("\n"))
      .then(() => { e.target.textContent = "Copied"; }, () => { e.target.textContent = "Not copied"; }).finally(() => setTimeout(() => { e.target.textContent = "Copy"; }, 1500));
  };
  $1(".sqlcsv").onclick = () => {
    // a value a sheet would take for a formula is led by a quote mark; a plain number is not one
    const flat = v => { v = v == null ? "" : /^[=+\-@\t\r]/.test(v) && !/^-?[\d.]+(e[+-]?\d+)?$/i.test(v) ? "'" + v : v; return /[,"\r\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v; };
    const a = Object.assign(document.createElement("a"), {download: `${p.got.conn}-${p.got.at.replace(/\D/g, "").slice(0, 12)}.csv`,
      href: URL.createObjectURL(new Blob(["﻿" + [p.got.columns.map(c => c.name), ...p.rows].map(r => r.map(flat).join(",")).join("\r\n")], {type: "text/csv"}))});
    a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 10000);
  };
  const box = $1(".sqlrows");
  box.onscroll = () => {
    if (!box.isConnected) return;
    p.top = box.scrollTop; p.left = box.scrollLeft;
    if (p.rows && p.shown < p.rows.length && box.scrollTop + box.clientHeight > box.scrollHeight - 600) sqlMore(p);
  };
  box.onclick = e => {
    const th = e.target.closest("th[data-c]"), td = e.target.closest("td");
    if (th) { const c = +th.dataset.c; if (p.sort !== c) Object.assign(p, {sort: c, dir: 1}); else if (p.dir === 1) p.dir = -1; else p.sort = null; sqlHoldSoon(p); return sqlTable(p); }
    if (td && !String(getSelection())) td.classList.toggle("open");   // a long value whole, or cut again
  };
  if (p.got) { $1(".sqlfind").value = p.find || ""; sqlTable(p); }
  el.querySelector(".sqloffers").onclick = e => {
    const b = e.target.closest("[data-sqloffer]"), o = b && S.sql.offers[b.dataset.sqloffer]; if (!o) return;
    if ("aside" in b.dataset) sqlTaken(b.dataset.sqloffer, o); else { sqlPut(p, b.dataset.sqloffer, o); $1(".sqltext").focus(); }
    Object.values(sqlPanes).forEach(sqlFill);
  };
  return p;
}
const sqlTaken = (who, o) => { sqlPost("taken", {agent: who, n: o.n}).catch(() => {}); delete S.sql.offers[who]; };
// A box holds as many statements as are put in it, each ended by a ";". One put there goes under the others, selected, and
// what runs is what is selected, else the statement the caret is in. An agent's has a line over it saying whose it is, for
// which thread, and the server and database it is for, which are picked as it is put there.
const sqlLabel = (who, thread, conn, db) => `-- ${[who, thread, conn + (db ? "/" + db : "")].filter(Boolean).join(" · ")}`;
function sqlAdd(p, text, label = "") {
  const ta = p.el.querySelector(".sqltext"), has = ta.value.trimEnd(), was = ta.value.indexOf(text), focus = document.activeElement;
  if (was >= 0 && !label) ta.setSelectionRange(was, was + text.length);   // it is there already
  else {
    const last = has.split("\n").at(-1), gap = !has ? "" : (has.endsWith(";") ? "" : /--|#/.test(last) ? "\n;" : ";") + "\n\n", before = has + gap + (label ? label + "\n" : "");
    ta.value = p.sql = before + text + (/;\s*$/.test(text) ? "" : ";"); ta.setSelectionRange(before.length, before.length + text.replace(/;\s*$/, "").length);
  }
  if (!focus || focus === document.body || p.el.contains(focus)) ta.focus();   // never taken from a box being typed in elsewhere
  p.save(); sqlSuggestOff(); sqlShow(p);
}
function sqlPut(p, who, o) {
  if (sqlDb(o.connection)) { p.conn = o.connection; if (o.database) p.dbs[p.conn] = o.database; }
  const label = sqlLabel(who, o.thread, o.connection, o.database); p.n = o.n;
  if (!o.update || !sqlSwap(p, who, o.text, label)) sqlAdd(p, o.text, label);
  p.put[who] = o.text.replace(/;\s*$/, "").trim(); p.save(); sqlTaken(who, o);
}
// an agent's last statement in the box changed for its new one, where it stands; false when there is none, or the owner has
// changed it since (the new one then goes under it, so nothing of theirs is lost)
function sqlSwap(p, who, text, label) {
  const ta = p.el.querySelector(".sqltext"), all = ta.value, line = new RegExp(`^\\s*-- ${who.replace(/[^\w ]/g, "\\$&")} · .*\\n`), at = sqlStatements(all).findLast(([a, b]) => line.test(all.slice(a, b)));
  if (!at) return false;
  const was = all.slice(...at), old = was.replace(line, "").trim(), body = text.replace(/;\s*$/, "").trim(); if (p.put[who] && p.put[who] !== old) return false;
  const from = at[0] + /^\s*/.exec(was)[0].length, start = from + label.length + 1;
  ta.value = p.sql = all.slice(0, from) + label + "\n" + body + (all[at[1]] === ";" ? "" : ";") + all.slice(at[1]); ta.setSelectionRange(start, start + body.length);
  sqlSuggestOff(); sqlShow(p);
  return true;
}
// where each statement begins and ends, its ";" left out: strings and comments are passed over
function sqlStatements(text) {
  const out = []; let from = 0, shut = null;
  for (let i = 0; i < text.length; i++) {
    const two = text.slice(i, i + 2);
    if (shut) { if (shut.length === 1 && "'\"`".includes(shut) && text[i] === "\\") i++; else if (text.startsWith(shut, i)) { i += shut.length - 1; shut = null; } }
    else if ("'\"`".includes(text[i])) shut = text[i]; else if (two === "--" || text[i] === "#") shut = "\n"; else if (two === "/*") { shut = "*/"; i++; }
    else if (text[i] === ";") { out.push([from, i]); from = i + 1; }
  }
  out.push([from, text.length]);
  return out.filter(([a, b]) => text.slice(a, b).replace(/--.*|#.*/g, "").trim());
}
// what Run would run: {sql, part: whether it was selected, from: {agent, thread} when an agent put it there}
function sqlToRun(p) {
  const ta = p.el.querySelector(".sqltext"), all = ta.value, {selectionStart: a, selectionEnd: b} = ta, part = all.slice(a, b).trim(), each = part ? [] : sqlStatements(all);
  const at = each.find(([x, y]) => a >= x && a <= y + 1) || each.findLast(([x]) => x <= a) || each[0]; if (!part && !at) return {sql: "", part: false, at: [0, 0]};
  const sql = part || all.slice(...at).trim(), over = part ? all.slice(0, a).trimEnd().split("\n").at(-1) : "", line = (/^\s*-- .*/.exec(sql)?.[0] || over).trim();
  const bits = line.startsWith("-- ") ? line.slice(3).split(" · ") : [], mine = bits.length > 1 && S.agents.some(x => x.name === bits[0]);
  return {sql, part: !!part, from: mine ? {agent: bits[0], thread: bits.length > 2 ? bits[1] : ""} : null, label: mine ? line : "", at: part ? [a, b] : at};
}
// the statement shaded brought into view, the line over it too; a box too short for it grows, as far as its style lets it, unless the owner has set its height
function sqlShow(p) {
  sqlShade(p);
  const ta = p.el.querySelector(".sqltext"), back = p.el.querySelector(".sqlback > div"), mark = back.querySelector("mark"), line = parseFloat(getComputedStyle(ta).lineHeight) || 18;
  const top = mark.getBoundingClientRect().top - back.getBoundingClientRect().top, tall = mark.getBoundingClientRect().height + 2.5 * line;
  if (!p.high && tall > ta.clientHeight) ta.style.height = tall + "px";
  ta.scrollTop = Math.max(0, top - 1.3 * line); sqlShade(p);
}
// What Run would run is shaded behind the box's text, whatever has the keyboard: a copy of the text, unseen, with that part marked
function sqlShade(p) {
  const ta = p.el.querySelector(".sqltext"), back = p.el.querySelector(".sqlback > div"), [from, to] = sqlToRun(p).at, text = ta.value, part = text.slice(from, to);
  const a = from + /^(?:\s+|--.*(?:\n|$))*/.exec(part)[0].length, b = Math.max(a, from + part.trimEnd().length), key = `${a}:${b}:${text}`;
  if (back.dataset.key !== key) { back.dataset.key = key; back.innerHTML = `${esc(text.slice(0, a))}<mark>${esc(text.slice(a, b))}</mark>${esc(text.slice(b))}\n`; }
  back.style.width = ta.clientWidth + "px"; back.style.transform = `translateY(${-ta.scrollTop}px)`;
}
// the caret come into an agent's statement: the server and database its line names are picked, once, so another can still be
function sqlFollow(p) {
  const {label} = sqlToRun(p); if (label === p.label) return;
  p.label = label; if (!label) return;
  const [conn, db] = label.split(" · ").at(-1).split("/"); if (!sqlDb(conn) || conn === p.conn && (db || "") === sqlDbOf(p)) return;
  p.conn = conn; p.dbs[conn] = db || ""; p.save(); sqlFill(p);
}
// a menu of the page's own: groups of [value, label, what it is, whether it is live], the one in use ticked
function sqlMenu(btn, key, title, groups, cur, pick) {
  if (menuOn(key)) return menuOff(true);
  menuAt(btn, key, `<div class="hd"><div>${esc(title)}</div></div><div class="sqlmenu">` + groups.map(([g, rows]) => (g ? `<div class="mg">${esc(g)}</div>` : "") + rows.map(([v, label, note, live]) =>
    `<div class="mi wmi" data-pick="${esc(v)}"><span class="wtxt"><b>${esc(label)}${live ? `<i class="sqllive">live</i>` : ""}</b>${note ? `<span>${esc(note)}</span>` : ""}</span>${v === cur ? MENU_ICON.check.replace("<svg", `<svg class="tick"`) : ""}</div>`).join("")).join("") + `</div>`, false);
  menu.querySelectorAll(".mi[data-pick]").forEach(mi => mi.onclick = e => { e.stopPropagation(); menuOff(true); pick(mi.dataset.pick); });
}
// Attach an agent to the pane, as to a terminal: it can read what is run here from then on, with its rows
const sqlAgent = id => S.agents.find(a => a.name === S?.sql?.attached?.[id]);
function sqlAttachMenu(p, btn) {
  const key = "sqlattach:" + p.id; if (menuOn(key)) return menuOff(true);
  const now = S?.sql?.attached?.[p.id], them = byRole(S.agents.filter(a => a.live)), other = n => Object.entries(S?.sql?.attached || {}).some(([k, v]) => k !== p.id && v === n);
  menuAt(btn, key, `<div class="hd"><div>Attach to this SQL pane</div></div>` + (them.length ? them.map(a => `<div class="mi wmi" data-pick="${esc(a.name)}">${face(a, "")}<span class="wtxt"><b>${esc(shown(a.name))}</b>` +
    `<span>${a.name === now ? "Attached here" : other(a.name) ? "Attached to another SQL pane" : esc(a.roleName || "")}</span></span></div>`).join("") : `<div class="mi off">No agent is running</div>`) +
    `<div class="sep"></div><div class="mi off">It reads the queries run here from now on and their rows, and can show you one to run</div>` + (now ? `<div class="mi" data-pick="">${MENU_ICON.close}Detach ${esc(shown(now))}</div>` : ""), false);
  menu.querySelectorAll("[data-pick]").forEach(mi => mi.onclick = async e => {
    e.stopPropagation(); menuOff(true);
    if (mi.dataset.pick === (now || "")) return;
    const r = await sqlPost("attach", {pane: p.id, agent: mi.dataset.pick}).catch(() => null);
    if (!r?.ok) alert(r ? (await r.text()).trim() : "The team page's server did not answer");
    load();
  });
}
// the parts of a pane that come from the page's state: the databases, the statements run lately and those agents show
function sqlFill(p) {
  const $1 = s => p.el.querySelector(s), on = S?.sql?.on || [], recent = sqlRead("sqlrecent", []);
  const put = (el, html) => { if (el.dataset.html !== html) { el.innerHTML = html; el.dataset.html = html; } };
  if (!sqlDb(p.conn) && on.length) p.conn = on[0].id;
  const mate = S?.sql?.attached?.[p.id], theirs = mate && S.sql.offers[mate];
  if (theirs && theirs.n !== p.n && !p.busy && p.el.isConnected) sqlPut(p, mate, theirs);
  $1(".sqlrecent").hidden = !recent.length;
  const a = sqlAgent(p.id), who = S?.sql?.attached?.[p.id], at = $1(".sqlattach"), tell = $1(".sqltell");
  put(at, a ? face(a, "") : MENU_ICON.owner); at.title = who ? `${shown(who)} is attached: it reads what is run here` : "Attach an agent to this pane"; at.classList.toggle("on", !!who);
  tell.hidden = !who; tell.title = who ? `Tell ${shown(who)} how the last query went` : "";
  put($1(".sqloffers"), Object.entries(S?.sql?.offers || {}).sort((a, b) => a[1].n - b[1].n).map(([who, o]) => `<div class="sqloffer"><b>${esc(shown(who))}</b><span class="sqlwhat" title="${esc(o.text)}">${esc(o.text.replace(/\s+/g, " "))}</span>` +
    `<i>${esc(sqlDb(o.connection)?.name || o.connection)}${o.thread ? ` · ${esc(o.thread)}` : ""}</i><button class="sqlpick" data-sqloffer="${esc(who)}" title="Put it in the box, in place of what is there">Put in box</button>` +
    `<button class="sqlicon" data-sqloffer="${esc(who)}" data-aside title="Put it aside" aria-label="Put it aside">${MENU_ICON.close}</button></div>`).join(""));
  sqlButtons(p);
}
// the database to go back to from a live one: the last one used that is not, else the first that is not
const sqlSafe = p => [p.safe, ...(S?.sql?.on || []).map(c => c.id)].find(id => sqlDb(id) && !sqlDb(id).live) || p.conn;
function sqlButtons(p) {
  const $1 = s => p.el.querySelector(s), c = sqlDb(p.conn), note = $1(".sqlnote"), run = $1(".sqlrun");
  const put = (el, html) => { if (el.dataset.html !== html) { el.innerHTML = html; el.dataset.html = html; } };
  const db = $1(".sqldb"), asks0 = sqlAsks(p); db.hidden = !c; db.disabled = asks0;
  put(db, `${esc(sqlDbOf(p) || "No database")}${MENU_ICON.down}`); db.classList.toggle("none", !sqlDbOf(p));
  if (c && !asks0) { sqlNames(p.conn); if (sqlDbOf(p)) sqlNames(p.conn, sqlDbOf(p)); }   // read ahead, so the first word typed has its suggestions
  put($1(".sqlconn"), `${esc(c?.name || "No database")}${c?.live ? `<i class="sqllive">live</i>` : ""}${MENU_ICON.down}`);
  p.el.querySelectorAll(".sqllimit b").forEach(b => b.classList.toggle("on", +b.dataset.n === p.limit));
  note.textContent = S?.sql?.error || [c?.user && `login: ${c.user}`, c?.note].filter(Boolean).join(" · "); note.title = note.textContent;
  note.classList.toggle("bad", !!S?.sql?.error);
  if (c && !c.live) { p.safe = p.conn; p.sure = null; }
  const asks = sqlAsks(p), back = sqlDb(sqlSafe(p)), sure = $1(".sqlsure");
  if (sure.hidden === asks) sure.hidden = !asks;
  if (asks) {
    const say = `${c.name} is a live production server. Are you sure you want to use it?`;
    if (sure.firstChild.textContent !== say) sure.firstChild.textContent = say;
    $1(".sqlyes").textContent = `Use ${c.name}`; $1(".sqlno").textContent = back && back.id !== c.id ? `Go back to ${back.name}` : ""; $1(".sqlno").hidden = !back || back.id === c.id;
  }
  const clear = $1(".sqlclear"); clear.textContent = p.cleared ? "Undo" : "Clear"; clear.hidden = !p.cleared && !p.sql && !p.got && $1(".sqlerr").hidden; clear.disabled = !!p.busy;
  clear.title = p.cleared ? "Put back what was cleared" : "Empty the box and the rows";
  run.disabled = !!p.busy || !c || !p.sql.trim() || asks;
  put(run, p.busy ? `${Math.floor((Date.now() - p.busy) / 1000)}s` : MENU_ICON.start);
  const says = p.busy ? "Running" : `${sqlToRun(p).part ? "Run what is selected" : "Run the shaded statement"} (Ctrl+Enter)`; if (run.title !== says) { run.title = says; run.setAttribute("aria-label", says); }
  sqlShade(p);
}
async function sqlRun(p) {
  sqlSuggestOff(); sqlFollow(p);   // before it is asked whether the server is the one meant
  if (p.busy || !p.sql.trim() || !sqlDb(p.conn)) return;
  if (sqlAsks(p)) { sqlButtons(p); return p.el.querySelector(".sqlyes").focus(); }
  const {sql, from} = sqlToRun(p), conn = p.conn, db = sqlDbOf(p);
  const turn = p.turn = (p.turn || 0) + 1;
  p.busy = Date.now(); sqlButtons(p);
  const clock = setInterval(() => sqlButtons(p), 1000);
  let got;
  try {
    const r = await sqlPost("run", {connection: conn, database: db, sql, limit: p.limit, timeout: SQL_SECONDS, pane: p.id, ...(from ? {from} : {})});
    got = r.ok ? await r.json() : {error: (await r.text()).trim() || `the page answered ${r.status}`};
  } catch (e) { got = {error: "the team page's server did not answer"}; }
  clearInterval(clock);
  if (p.turn !== turn) return;   // the panel was reset meanwhile
  p.busy = 0; p.used = Date.now();
  sqlKeep("sqlrecent", [{conn, db, sql}, ...sqlRead("sqlrecent", []).filter(r => r.conn !== conn || r.sql !== sql || (r.db || "") !== db)].slice(0, SQL_RECENT));
  const err = p.el.querySelector(".sqlerr");
  const missed = Object.entries(got.failed || {}).map(([d, why]) => `${d} did not answer: ${why}`).join("\n");   // of many databases, some
  err.hidden = !got.error && !missed; err.textContent = got.error || missed;
  Object.assign(p, {got: got.error ? null : {...got, conn, db, at: new Date().toISOString()}, sort: null, dir: 1, find: "", top: 0, left: 0});
  p.el.querySelector(".sqlfind").value = "";
  sqlTable(p); sqlHoldSoon(p); Object.values(sqlPanes).forEach(sqlFill);
}
function sqlTable(p) {
  const g = p.got, box = p.el.querySelector(".sqlrows");
  p.el.querySelector(".sqlres").hidden = !g;
  if (!g) { p.rows = null; box.innerHTML = ""; return; }
  const find = p.find.trim().toLowerCase();
  p.rows = find ? g.rows.filter(r => r.some(v => v != null && v.toLowerCase().includes(find))) : g.rows.slice();
  if (p.sort != null) {
    const c = p.sort, num = g.columns[c].num;   // nulls last either way
    p.rows.sort((a, b) => a[c] == null ? b[c] == null ? 0 : 1 : b[c] == null ? -1 : p.dir * (num ? a[c] - b[c] : a[c].localeCompare(b[c], "en-GB")));
  }
  const n = x => x.toLocaleString("en-GB"), sum = p.el.querySelector(".sqlsum");
  p.el.querySelector(".sqln0").textContent = `${find ? `${n(p.rows.length)} of ` : ""}${n(g.rows.length)}${g.cut ? ` of ${n(g.cut)} kept` : g.more ? "+" : ""}`;
  p.el.querySelector(".sqln0").title = g.cut ? `The page was read again: it kept ${n(g.rows.length)} of the ${n(g.cut)} rows. Run it again for the rest` : g.more ? `There are more: these are the most it was asked to fetch${g.each ? `, ${n(g.each)} from each database` : ""}` : "";
  sum.textContent = sum.title = `${sqlDb(g.conn)?.user ? sqlDb(g.conn).user + "@" : ""}${sqlDb(g.conn)?.name || g.conn}${g.db ? "/" + g.db : ""}${g.databases ? ` · ${g.databases} databases` : ""} · ${g.ms < 1000 ? g.ms + " ms" : (g.ms / 1000).toFixed(1) + " s"} · ${new Date(g.at).toLocaleTimeString("en-GB", {hour: "2-digit", minute: "2-digit"})}`;
  box.innerHTML = `<table><thead><tr><th class="sqln"></th>${g.columns.map((c, i) => `<th data-c="${i}" class="${c.num ? "num" : ""}" title="Sort by ${esc(c.name)}">${esc(c.name)}${p.sort === i ? (p.dir > 0 ? " ▲" : " ▼") : ""}</th>`).join("")}</tr></thead><tbody></tbody></table>`;
  p.shown = 0; sqlMore(p); box.scrollTop = 0;
}
function sqlMore(p) {
  const cols = p.got.columns, next = p.rows.slice(p.shown, p.shown + SQL_CHUNK);
  p.el.querySelector(".sqlrows tbody").insertAdjacentHTML("beforeend", next.map((r, i) => `<tr><td class="sqln">${p.shown + i + 1}</td>${r.map((v, c) => v == null ? `<td class="null">null</td>` : `<td class="${cols[c].num ? "num" : ""}">${esc(v)}</td>`).join("")}</tr>`).join(""));
  p.shown += next.length;
}
// What a server holds, for the database menu and the suggestions: its databases, or one database's tables and columns.
// Read once and kept while the page is open; one that failed is asked for again after a minute.
const sqlKnown = {};   // connection + "\n" + database -> {at, got: what is there once it has come, wait: the asking}
const sqlDbOf = p => p.dbs[p.conn] || "";
function sqlNames(conn, db = "") {
  const k = conn + "\n" + db, had = sqlKnown[k];
  if (had && !(had.got?.error && Date.now() - had.at > 60000)) return had.wait;
  const now = sqlKnown[k] = {at: Date.now(), got: null};
  return now.wait = sqlPost("schema", {connection: conn, database: db}).then(async r => r.ok ? r.json() : {error: (await r.text()).trim()}, () => ({error: "the team page's server did not answer"})).then(got => { now.got = got; sqlSuggest.again?.(); return got; });
}
// databases named alike but for a number, as [the name with a * for the number, those it is]: one query runs on all of them
function sqlAlike(all) {
  const by = {};
  for (const d of all) for (const m of d.matchAll(/\d+/g)) (by[d.slice(0, m.index) + "*" + d.slice(m.index + m[0].length)] ||= []).push(d);
  for (const [k, of] of Object.entries(by)) { const bare = k.replace("*", ""); if (all.includes(bare) && !of.includes(bare)) of.push(bare); }   // cc_dev beside cc2_dev
  return Object.entries(by).filter(([, of]) => of.length > 1).sort((a, b) => b[1].length - a[1].length || a[0].localeCompare(b[0]));
}
const sqlTables = (conn, db) => { if (!db) return {}; sqlNames(conn, db); return sqlKnown[conn + "\n" + db].got?.tables || {}; };

// Suggestions as the statement is typed: tables and databases after FROM or JOIN, a table's columns after its name or
// alias and a dot, else the columns of the tables the statement names, then SQL's own words. Tab or Enter takes the one
// marked, the arrows move, Esc puts them away, Ctrl+Space asks for them.
const SQL_WORDS = "select from where and or not in is null like between exists as on join left right inner outer cross using group by having order asc desc limit offset distinct union all case when then else end with recursive over partition interval show describe explain tables columns databases create table true false regexp".split(" ");
const SQL_NEXT = "where join left right inner cross on using as group order limit having union".split(" ");   // what can follow a table's name
const SQL_CALLS = "count sum avg min max round floor ceil abs coalesce ifnull nullif if concat concat_ws group_concat substring substring_index left right length char_length lower upper trim replace date date_format date_add date_sub datediff timestampdiff now curdate year month day hour unix_timestamp from_unixtime cast convert json_extract json_unquote row_number rank greatest least".split(" ");
const sqlBare = s => String(s || "").replace(/[`"]/g, "");
// the part of the text the caret is in, with strings and comments blanked: {text, at: the caret in it}, or null inside one
function sqlHere(all, caret) {
  let out = "", shut = null, from = 0;
  for (let i = 0; i < all.length; i++) {
    const two = all.slice(i, i + 2), was = shut;
    if (i === caret && shut) return null;
    if (!shut) {
      if (all[i] === "'") shut = "'"; else if (two === "--" || all[i] === "#") shut = "\n"; else if (two === "/*") shut = "*/";
      else if (all[i] === ";") { if (i >= caret) break; from = i + 1; }
      out += shut ? " " : all[i];
    } else {
      out += all[i] === "\n" ? "\n" : " ";
      if (shut === "'" && all[i] === "\\") { out += " "; i++; if (i === caret) return null; } else if (all.startsWith(shut, i) && was) { if (shut === "*/") { out += " "; i++; } shut = null; }
    }
  }
  return shut && caret >= all.length ? null : {text: out.slice(from), at: caret - from};
}
// the tables a statement names: [{db, table, as}]
function sqlNamed(text) {
  const out = [], name = "[`\"\\w$]+(?:\\.[`\"\\w$]+)?", stop = new Set([...SQL_WORDS, "set", "natural", "straight_join", "final", "prewhere", "settings", "format"]);
  for (const m of text.matchAll(new RegExp(`\\b(?:from|join)\\s+((?:${name})(?:\\s+(?:as\\s+)?[\\w$]+)?(?:\\s*,\\s*(?:${name})(?:\\s+(?:as\\s+)?[\\w$]+)?)*)`, "gi")))
    for (const one of m[1].split(",")) {
      const [full, a, b] = one.trim().split(/\s+/), bits = full.split(".").map(sqlBare), as = (/^as$/i.test(a || "") ? b : a) || "";
      out.push({db: bits.length > 1 ? bits[0] : "", table: bits.at(-1), as: stop.has(as.toLowerCase()) ? "" : as});
    }
  return out;
}
function sqlOffers(all, caret, conn, db, asked) {
  const here = sqlHere(all, caret); if (!here) return null;
  const before = here.text.slice(0, here.at), m = before.match(/(?:([`"\w$]+)\.)?([`"\w$]*)$/), of = sqlBare(m[1]), word = sqlBare(m[2]), low = word.toLowerCase();
  if (!word && !m[1] && !asked || !m[1] && /^\d/.test(word)) return null;
  const named = sqlNamed(here.text), lead = before.slice(0, before.length - m[0].length), dbs = sqlKnown[conn + "\n"]?.got?.databases || [], out = [];
  if (!of && /\bas\s+$/i.test(lead)) return null;   // a name of the owner's own
  const naming = !of && /\b(?:from|join)\s+(?:[^\s,()]+(?:\s+(?:as\s+)?[\w$]+)?\s*,\s*)*[^\s,()]+\s+$/i.test(lead);   // after a table, where its alias goes, or the clause that follows
  const columns = t => { const c = sqlTables(conn, t.db || db), key = Object.keys(c).find(k => k.toLowerCase() === t.table.toLowerCase()); return c[key] || []; };
  const table = (d, names) => names.forEach(t => out.push({kind: "table", text: t, note: d}));
  if (of) {
    const t = named.find(t => (t.as || t.table).toLowerCase() === of.toLowerCase()) || named.find(t => t.table.toLowerCase() === of.toLowerCase()), d = dbs.find(x => x.toLowerCase() === of.toLowerCase());
    const cols = t ? columns(t) : [];   // "other." may be a database about to be followed by a table, though it reads as a table so far
    if (cols.length || !d) cols.forEach(([c, type]) => out.push({kind: "column", text: c, note: type})); else table("", Object.keys(sqlTables(conn, d)));
  } else if (/\b(?:from|join|describe|desc|table)\s+$/i.test(lead) || /\bfrom\s+[^()]*,\s*$/i.test(lead) && !/\b(?:where|group|order|on|having|limit)\b[^()]*$/i.test(lead.slice(lead.toLowerCase().lastIndexOf("from")))) {
    table(db, Object.keys(sqlTables(conn, db))); dbs.forEach(d => out.push({kind: "database", text: d, note: "database", tail: "."}));
  } else if (naming) {
    SQL_NEXT.forEach(w => out.push({kind: "word", text: w, note: ""}));
  } else {
    named.forEach(t => { columns(t).forEach(([c, type]) => out.push({kind: "column", text: c, note: `${t.as || t.table} · ${type}`})); const nm = t.as || t.table; if (nm.toLowerCase() !== low) out.push({kind: "table", text: nm, note: t.as ? t.table : "", tail: "."}); });
    SQL_WORDS.forEach(w => out.push({kind: "word", text: w, note: ""})); SQL_CALLS.forEach(w => out.push({kind: "call", text: w, note: "function", tail: "("}));
  }
  const seen = new Set(), rank = o => { const t = o.text.toLowerCase(); return t === low ? 0 : t.startsWith(low) ? 1 : t.includes("_" + low) ? 2 : t.includes(low) ? 3 : 9; };
  const kinds = ["column", "table", "database", "word", "call"];
  const hits = out.filter(o => { const k = o.kind + o.text + (o.kind === "column" ? "" : o.note); return !seen.has(k) && seen.add(k); }).map((o, i) => [rank(o), o, i]).filter(([r, o]) => r < 9 && !(r === 3 && ["word", "call"].includes(o.kind)))
    .sort((a, b) => a[0] - b[0] || kinds.indexOf(a[1].kind) - kinds.indexOf(b[1].kind) || a[2] - b[2]).slice(0, 60).map(([, o]) => o);
  return {hits, word, from: caret - m[2].length, naming, upper: /[A-Z]/.test(word) && word === word.toUpperCase()};
}
// where the caret is on the screen: the box's text up to it, laid out again in a copy of the box
function sqlCaret(ta, at) {
  const css = getComputedStyle(ta), copy = document.createElement("div"), mark = document.createElement("span");
  for (const k of ["fontFamily", "fontSize", "fontWeight", "lineHeight", "letterSpacing", "tabSize", "padding", "border", "boxSizing"]) copy.style[k] = css[k];
  Object.assign(copy.style, {position: "fixed", left: "-9999px", top: "0", visibility: "hidden", whiteSpace: "pre-wrap", overflowWrap: "break-word", width: ta.clientWidth + "px"});
  copy.textContent = ta.value.slice(0, at); mark.textContent = "x"; copy.append(mark); document.body.append(copy);
  const r = ta.getBoundingClientRect(), out = {x: r.left + mark.offsetLeft, y: r.top + mark.offsetTop - ta.scrollTop, h: mark.offsetHeight}; copy.remove();
  return out;
}
const sqlAc = {el: null, p: null, got: null, at: 0};
function sqlSuggestOff() { sqlAc.el?.remove(); sqlAc.el = sqlAc.got = sqlAc.p = null; }
function sqlSuggest(p, asked) {
  const ta = p.el.querySelector(".sqltext"), got = document.activeElement === ta && ta.selectionStart === ta.selectionEnd && !sqlAsks(p) && sqlOffers(ta.value, ta.selectionStart, p.conn, sqlDbOf(p), asked);
  sqlSuggest.again = got ? () => { if (document.activeElement === ta && ta.selectionStart === got.from + ta.value.slice(got.from, ta.selectionStart).length) sqlSuggest(p, asked); } : null;   // names still being read are offered once they have come
  if (!got || !got.hits.length) return sqlSuggestOff();
  if (!asked && got.hits[0].text.toLowerCase() === got.word.toLowerCase() && got.hits.length === 1) return sqlSuggestOff();   // the word is whole
  if (!sqlAc.el) { sqlAc.el = document.createElement("div"); sqlAc.el.className = "sqlac"; document.body.append(sqlAc.el);
    sqlAc.el.onmousedown = e => { e.preventDefault(); const o = e.target.closest("[data-i]"); if (o) { sqlAc.at = +o.dataset.i; sqlTake(); } }; }
  Object.assign(sqlAc, {p, got, at: 0}); sqlAcDraw();
  const c = sqlCaret(ta, got.from), h = sqlAc.el.offsetHeight, w = sqlAc.el.offsetWidth;
  sqlAc.el.style.left = Math.max(6, Math.min(c.x - 8, innerWidth - w - 6)) + "px"; sqlAc.el.style.top = (c.y + c.h + 4 + h <= innerHeight ? c.y + c.h + 4 : c.y - h - 4) + "px";
}
function sqlAcDraw() {
  const {el, got, at} = sqlAc, low = got.word.toLowerCase();
  el.innerHTML = got.hits.map((o, i) => { const j = low ? o.text.toLowerCase().indexOf(low) : -1, t = j < 0 ? esc(o.text) : `${esc(o.text.slice(0, j))}<b>${esc(o.text.slice(j, j + low.length))}</b>${esc(o.text.slice(j + low.length))}`;
    return `<div class="sqlaci ${o.kind}${i === at ? " on" : ""}" data-i="${i}"><i></i><span>${t}</span><em>${esc(o.note || "")}</em></div>`; }).join("");
  el.querySelector(".on")?.scrollIntoView({block: "nearest"});
}
function sqlTake() {
  const {p, got, at} = sqlAc, o = got.hits[at], ta = p.el.querySelector(".sqltext"), own = ["word", "call"].includes(o.kind);
  const text = own ? got.upper ? o.text.toUpperCase() : o.text : /^[A-Za-z_][\w$]*$/.test(o.text) && !SQL_WORDS.includes(o.text.toLowerCase()) ? o.text : "`" + o.text + "`";
  const tail = o.tail && ta.value[ta.selectionStart] !== o.tail ? o.tail : "";
  sqlSuggestOff(); ta.focus(); ta.setSelectionRange(got.from, ta.selectionStart);
  if (!document.execCommand("insertText", false, text + tail)) { ta.setRangeText(text + tail, got.from, ta.selectionEnd, "end"); ta.dispatchEvent(new Event("input")); }   // typed, so Ctrl+Z takes it back
}
// a key while the suggestions are open: true when it was theirs
function sqlAcKey(e) {
  if (!sqlAc.el || e.ctrlKey || e.metaKey || e.altKey) return false;
  const n = sqlAc.got.hits.length, o = sqlAc.got.hits[sqlAc.at];
  if (e.key === "Escape") sqlSuggestOff();
  else if (e.key === "ArrowDown" || e.key === "ArrowUp") { sqlAc.at = (sqlAc.at + (e.key === "ArrowDown" ? 1 : n - 1)) % n; sqlAcDraw(); }
  else if (e.key === "Tab" && !e.shiftKey) sqlTake();
  else if (e.key === "Enter" && !e.shiftKey && !sqlAc.got.naming && o.text.toLowerCase() !== sqlAc.got.word.toLowerCase()) sqlTake();   // a word already whole, or an alias: Enter is a new line
  else { if (["Enter", "ArrowLeft", "ArrowRight", "Home", "End", "PageUp", "PageDown"].includes(e.key)) sqlSuggestOff(); return false; }
  return true;
}
function sqlMount() {
  document.querySelectorAll("#main .sqlhost").forEach(h => {
    const p = sqlPanes[h.dataset.sq] || sqlNew(h.dataset.sq);
    if (p.el.parentNode !== h) { h.replaceChildren(p.el); const box = p.el.querySelector(".sqlrows"), {top, left} = p; box.scrollTop = top; box.scrollLeft = left; }
    sqlFill(p);
  });
}
setInterval(() => Object.values(sqlPanes).forEach(p => { if (p.el.isConnected && !p.busy && sqlAsks(p) === p.el.querySelector(".sqlsure").hidden) sqlButtons(p); }), 1000);
document.addEventListener("selectionchange", () => { const h = document.activeElement?.closest?.(".sqlhost"), p = h && sqlPanes[h.dataset.sq]; if (p && document.activeElement.matches(".sqltext")) { sqlFollow(p); sqlButtons(p); } });
// Keys typed in the pane are its own: none reaches the page's shortcuts.
let sqlLast = null;   // the pane last clicked in: its rows and headings take no keys, so Ctrl+Enter after a click there comes from the page
document.addEventListener("pointerdown", e => { sqlLast = e.target.closest?.(".sqlpane")?.querySelector(".sqlhost") || null; }, true);
document.addEventListener("keydown", e => {
  const host = e.target.closest?.(".sqlhost") || (e.target === document.body && e.key === "Enter" && (e.ctrlKey || e.metaKey) && sqlLast?.isConnected ? sqlLast : null); if (!host) return;
  if (e.target.matches(".sqltext") && sqlAcKey(e)) { e.preventDefault(); return void e.stopImmediatePropagation(); }
  if (e.key === "Escape" || e.target.matches(".sqlsplit") && e.key.startsWith("Arrow")) return;
  if (e.target.matches(".sqltext") && e.ctrlKey && e.code === "Space") { e.preventDefault(); e.stopPropagation(); return sqlSuggest(sqlPanes[host.dataset.sq], true); }
  e.stopPropagation();
  if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) { e.preventDefault(); sqlRun(sqlPanes[host.dataset.sq]); }
}, true);
for (const ev of ["paste", "drop"]) document.addEventListener(ev, e => { if (e.target.closest?.(".sqlhost")) e.stopPropagation(); }, true);
COMPONENT_PANES.sql = {
  html: (big, n) => { const id = n.sq || "main"; return `<div class="teamlog sqlpane" data-name="~sql:${esc(id)}"><div class="thead"><span>SQL</span>${maxButton(big)}</div><div class="sqlhost" data-kept data-key="sql:${esc(id)}" data-sq="${esc(id)}"></div></div>`; },
  picked: n => { if (n.show === "sql") n.sq ||= Math.random().toString(36).slice(2, 10); },
  tick: () => requestAnimationFrame(sqlMount),
  dot: () => Object.keys(S?.sql?.offers || {}).length ? `<i class="sqldot" title="An agent has a statement for you here"></i>` : "",
};
