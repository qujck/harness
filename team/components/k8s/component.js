// The K8s pane (components/k8s): the clusters' pods or deployments as a table, those not as they should be first. A
// click on one opens its menu: its log, its events, the versions a deployment has run, what to copy; what is read opens
// in a box under the table. Four of its items change a cluster: restart, roll back and scale a deployment, and delete a
// pod. Each first shows a warning naming the cluster, and is done only from there. The clusters are read again every
// K8_EVERY while a pane is on the screen. Each pane's element is made once and moved back whenever a redraw rebuilds
// round it, so its scroll and its log stay; what it shows and filters by is kept in this browser.
PANE_TYPES.k8s = "K8s";
(PANE_GROUPS.find(([g]) => g === "Tools") || PANE_GROUPS[0])[1].push(["k8s", "The clusters' pods and deployments, the failing ones first, with their logs and events"]);
PANE_ICON.k8s = `<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"><path d="M8 1.8l5.4 3v6.4L8 14.2l-5.4-3V4.8zM2.6 4.8L8 8l5.4-3.2M8 8v6.2"/></svg>`;

const K8_EVERY = 15000, K8_LOG_EVERY = 5000, K8_RESTARTED = 3600;   // the last in seconds: a restart this recent is marked
// namespaces of the cluster's own workings, left out unless System is on or something in them is failing
const K8_SYSTEM = ["kube-system", "kube-public", "kube-node-lease", "cert-manager", "traefik", "prometheus", "monitoring", "alloy", "keda", "argocd"];
const k8Panes = {};   // pane id -> {el, kind, cluster, find, system, sort, dir, open: {what, cluster, ns, name, container}, previous, live, lines}
var k8Got = null, k8Err = "", k8At = 0, k8Out = false;
const k8Post = (path, body = {}) => fetch("/api/k8s/" + path, {method: "POST", headers: {"Content-Type": "application/json", "X-Team-Say": "1"}, body: JSON.stringify(body)});
const k8Ago = t => { const s = Math.max(0, Date.now() / 1000 - t); return s < 60 ? `${Math.floor(s)}s` : s < 3600 ? `${Math.floor(s / 60)}m` : s < 86400 ? `${Math.floor(s / 3600)}h` : `${Math.floor(s / 86400)}d`; };
const k8Clock = (t, more) => new Date(t * 1000).toLocaleTimeString("en-GB", {hour: "2-digit", minute: "2-digit", ...more});
// an image's version: its tag, a commit's cut to eight
const k8Tag = image => { const tag = String(image).split("@")[0].split("/").pop().split(":")[1] || "latest"; return /^[0-9a-f]{40}$/.test(tag) ? tag.slice(0, 8) : tag; };
const K8_MEASURED = [["image", "Version"], ["cpu", "CPU", 1], ["mem", "Memory", 1]];
const K8_KINDS = {
  pods: {name: "Pods", one: "pod", cols: [["name", "Pod"], ["ns", "Namespace"], ["status", "Status"], ["ready", "Ready"], ["restarts", "Restarts", 1], ["started", "Age", 1], ...K8_MEASURED, ["node", "Node"]]},
  deployments: {name: "Deployments", one: "deployment", cols: [["name", "Deployment"], ["ns", "Namespace"], ["status", "Status"], ["ready", "Ready"], ["rolled", "Last rollout", 1], ["started", "Age", 1], ...K8_MEASURED]},
};
const K8_READS = {log: "Log", events: "Events", versions: "Versions"};
// a log's levels, lowest first, and the choices of the least a line must be to be shown
const K8_LEVELS = [["", "All levels"], ["debug", "Debug and up"], ["info", "Info and up"], ["warn", "Warnings and up"], ["error", "Errors only"]];
const K8_RANK = {trace: 0, debug: 0, verbose: 0, info: 1, notice: 1, warn: 2, warning: 2, error: 3, err: 3, fail: 3, trce: 0, dbug: 0, severe: 3, fatal: 3, crit: 3, critical: 3, alert: 3, emerg: 3, emergency: 3, panic: 3};
const K8_PINO = n => n >= 50 ? 3 : n >= 40 ? 2 : n >= 30 ? 1 : 0;
// a line's level, from a level field (level=warn, "level":"error", "level":50) or a capitalised word (ERROR, [WARN],
// production.INFO:), a word before a colon at the start (.NET's info:, warn:, fail:) or a Kubernetes-style first letter; -1 where the line names none
// a log without its trace ids: .NET's scope of them ("=> SpanId:…, TraceId:…, ParentId:…") whole, and otherwise a
// span, trace or parent id in any of its spellings (trace_id, "spanId": …, parent.id=…)
const K8_NET_IDS = /\s=>\s(?:(?:Span|Trace|Parent)Id:[0-9a-f]+(?:,\s|(?=\s|$)))+/g;
const K8_IDS = /"?\b(?:span|trace|parent)[_.]?id"?\s*[:=]\s*"?[0-9a-f-]{8,}"?,?[ \t]*/gi;
// a JSON line whose last field was an id is left without the comma before it
const k8NoIds = text => text.split("\n").map(l => { const o = l.replace(K8_NET_IDS, "").replace(K8_IDS, ""); return o === l ? l : o.replace(/,(\s*[}\]])/g, "$1"); }).join("\n");
function k8LineLevel(line) {
  const f = line.match(/\b(?:level|lvl|severity|loglevel)["']?\s*[:=]\s*["']?([A-Za-z]+|\d{2})\b/i);
  if (f) return /^\d/.test(f[1]) ? K8_PINO(+f[1]) : K8_RANK[f[1].toLowerCase()] ?? -1;
  const k = line.match(/^([IWEF])\d{4} /); if (k) return {I: 1, W: 2, E: 3, F: 3}[k[1]];   // Kubernetes' own: E1214 12:00:00…
  const n = line.match(/^(?:\S+\s+){0,2}?(trce|dbug|info|warn|fail|crit|trace|debug|notice|warning|error|fatal|critical):\s/i);   // .NET's: 10:30:00 warn: …
  if (n) return K8_RANK[n[1].toLowerCase()];
  const w = line.match(/\b(TRACE|DEBUG|INFO|NOTICE|WARN|WARNING|ERROR|ERR|SEVERE|FATAL|CRIT|CRITICAL|ALERT|EMERG|EMERGENCY|PANIC)\b/);
  return w ? K8_RANK[w[1].toLowerCase()] : -1;
}

function k8New(id) {
  const el = document.createElement("div"); el.className = "k8in";
  el.innerHTML = `<div class="k8bar"><span class="seg k8kind">${Object.entries(K8_KINDS).map(([k, v]) => `<b data-kind="${k}">${v.name}</b>`).join("")}</span><span class="seg k8cluster" title="The cluster shown"></span>
      <button class="chip k8system" title="The cluster's own namespaces too: ${K8_SYSTEM.join(", ")}">System</button>
      <input class="k8find" type="search" placeholder="Filter by name, namespace or version" spellcheck="false" aria-label="Filter the list"><span class="k8sum"></span></div>
    <div class="k8said" role="status" hidden></div><div class="k8err" hidden></div><div class="k8rows" tabindex="0"></div>
    <div class="k8split" role="separator" aria-orientation="horizontal" aria-label="The list's height" tabindex="0" title="Drag to share the panel between the list and what is open under it; double-click to put it back"></div>
    <section class="pgsect k8box k8log" hidden><div class="k8hd"><b class="k8what"></b><span class="k8which"></span><span class="k8set"></span><span class="k8logonly"><button class="k8pick k8container" title="The container"></button>
      <button class="chip k8live" title="Follow the log: read it again every ${K8_LOG_EVERY / 1000} seconds, new lines added at the bottom">Tail</button></span><input class="k8logfind" type="search" placeholder="Lines with…" spellcheck="false" aria-label="Show only lines with">
      <button class="k8icon k8more" title="Lines, level, wrapping and ids" aria-label="Lines, level, wrapping and ids">${MENU_ICON.more}</button><button class="k8icon k8again" title="Read it again" aria-label="Read it again">${MENU_ICON.refresh}</button><button class="k8icon k8x" title="Close" aria-label="Close">${MENU_ICON.close}</button></div><pre class="k8text" tabindex="0"></pre></section>`;
  let kept = {}; try { kept = JSON.parse(localStorage.getItem("k8s:" + id)) || {}; } catch (e) {}
  const p = k8Panes[id] = {el, kind: "pods", cluster: "", find: "", system: false, sort: null, dir: 1, ...kept, open: null, lines: 200, previous: false, live: false, text: "", top: 0}, $1 = s => el.querySelector(s);
  const save = () => { try { localStorage.setItem("k8s:" + id, JSON.stringify({kind: p.kind, cluster: p.cluster, system: p.system, high: p.high, level: p.level, wrap: p.wrap, ids: p.ids})); } catch (e) {} };
  p.show = (kind, find) => { Object.assign(p, {kind, find, sort: null, top: 0}); $1(".k8find").value = find; save(); k8Table(p); };
  $1(".k8kind").onclick = e => { const b = e.target.closest("[data-kind]"); if (b && b.dataset.kind !== p.kind) p.show(b.dataset.kind, p.find); };
  $1(".k8cluster").onclick = e => { const b = e.target.closest("[data-cluster]"); if (b) { p.cluster = b.dataset.cluster; save(); k8Table(p); } };
  $1(".k8find").oninput = e => { p.find = e.target.value; k8Table(p); };
  $1(".k8system").onclick = () => { p.system = !p.system; save(); k8Table(p); };
  const box = $1(".k8rows");
  box.onscroll = () => { if (box.isConnected) p.top = box.scrollTop; };
  box.onclick = e => {
    const th = e.target.closest("th[data-c]"), tr = e.target.closest("tr[data-it]");
    if (th) { const c = th.dataset.c; if (p.sort !== c) Object.assign(p, {sort: c, dir: 1}); else if (p.dir === 1) p.dir = -1; else p.sort = null; return k8Table(p); }
    if (!tr || String(getSelection())) return;
    const [cluster, ns, name] = tr.dataset.it.split("/"), x = k8Got?.of[cluster]?.[p.kind]?.find(x => x.ns === ns && x.name === name);
    if (x) { e.stopPropagation(); k8Menu(p, e.target.closest("td"), {...x, cluster}); }
  };
  $1(".k8container").onclick = e => {
    const key = "k8c:" + id; if (menuOn(key)) return menuOff(true);
    menuAt(e.currentTarget, key, `<div class="hd"><div>Container</div></div>` + p.containers.map(c => `<div class="mi" data-pick="${esc(c)}">${esc(c)}${MENU_ICON.check.replace("<svg", `<svg class="tick${c === p.open.container ? "" : " off"}"`)}</div>`).join(""), false);
    menu.querySelectorAll(".mi[data-pick]").forEach(mi => mi.onclick = ev => { ev.stopPropagation(); menuOff(true); if (p.open) { p.open.container = mi.dataset.pick; k8Read(p); } });
  };
  $1(".k8live").onclick = () => { p.live = !p.live; k8Read(p, true); };
  $1(".k8logfind").oninput = () => k8Text(p);
  // the ⋯ menu, as a Combined pane's: a row for each setting with its choice beside it, a row opening its own list
  const key = "k8m:" + id; let page = "";
  const menuHtml = () => {
    const tick = on => MENU_ICON.check.replace("<svg", `<svg class="tick${on ? "" : " off"}"`), log = p.open?.what === "log";
    const item = (k, label, on, tip = "") => `<div class="mi" data-k8m="${k}"${tip ? ` title="${esc(tip)}"` : ""}>${esc(label)}${tick(on)}</div>`;
    const pages = [["lines", "Lines", p.lines.toLocaleString("en-GB"), () => [200, 1000, 5000].map(n => item("lines:" + n, n.toLocaleString("en-GB") + " last lines", p.lines === n)).join("")],
      ["level", "Level", K8_LEVELS.find(([k]) => k === (p.level || ""))[1], () => K8_LEVELS.map(([k, v]) => item("level:" + k, v, k === (p.level || ""))).join("")]];
    const pg = pages.find(([k]) => k === page);
    if (pg) return `<div class="thset"><div class="hd thback" data-k8page="">${PH_ICON.chev}<div>${pg[1]}</div></div>${pg[3]()}</div>`;
    return `<div class="thset">` + (log ? pages.map(([k, l, v]) => `<div class="mi" data-k8page="${k}">${l}<span class="thv">${esc(v)}</span>${PH_ICON.chev}</div>`).join("") +
      item("previous:", "Before restart", p.previous, "The log of the run before its last restart") + `<div class="sep"></div>` : "") +
      item("wrap:", "Wrap long lines", !!p.wrap) + item("ids:", "Hide trace ids", !!p.ids, "Leave out SpanId, TraceId and ParentId (and trace_id, span_id) wherever they are on a line") + `</div>`;
  };
  $1(".k8more").onclick = e => { if (menuOn(key)) return menuOff(true); page = ""; menuAt(e.currentTarget, key, menuHtml()); };
  document.addEventListener("click", e => {
    const pg = e.target.closest?.("#menu [data-k8page]"), it = e.target.closest?.("#menu [data-k8m]");
    if ((!pg && !it) || menu.dataset.key !== key) return;
    e.stopImmediatePropagation(); e.preventDefault();
    if (pg) { page = pg.dataset.k8page; return menuAt(null, key, menuHtml(), false, true); }
    const [what, v] = it.dataset.k8m.split(":");
    if (what === "lines") { p.lines = +v; k8Read(p); }
    else if (what === "previous") { p.previous = !p.previous; k8Read(p); }
    else if (what === "level") { p.level = v; save(); k8Text(p, true); }
    else { p[what] = !p[what]; save(); k8Text(p); }
    page = ""; menuAt(null, key, menuHtml(), false, true);
  }, true);
  $1(".k8again").onclick = () => k8Read(p, true);
  // the line between the list and the log or events open under it, dragged or moved with the arrow keys: the list's
  // height is the owner's from then on, kept with the pane's other choices
  const rows = $1(".k8rows"), split = $1(".k8split"), high = n => {
    const room = el.clientHeight - (rows.offsetTop - el.offsetTop) - 140;
    p.high = n == null ? 0 : Math.round(Math.max(90, Math.min(n, room))); el.style.setProperty("--k8h", p.high ? p.high + "px" : ""); };
  split.onpointerdown = e => {
    if (e.button) return; e.preventDefault(); split.setPointerCapture(e.pointerId); split.classList.add("on");
    const from = e.clientY, was = rows.offsetHeight;
    split.onpointermove = m => high(was + m.clientY - from);
    split.onpointerup = split.onpointercancel = () => { split.onpointermove = split.onpointerup = split.onpointercancel = null; split.classList.remove("on"); save(); };
  };
  split.ondblclick = () => { high(null); save(); };
  split.onkeydown = e => { const by = {ArrowUp: -20, ArrowDown: 20}[e.key]; if (by) { e.preventDefault(); e.stopPropagation(); high(rows.offsetHeight + by); save(); } };
  if (p.high) el.style.setProperty("--k8h", p.high + "px");
  $1(".k8x").onclick = () => { p.open = null; p.live = false; $1(".k8log").hidden = true; k8Table(p); };
  return p;
}
// a pod's or a deployment's menu: what can be read of it, the way to its others, and what to copy
function k8Menu(p, at, x) {
  const pod = p.kind === "pods", key = `k8:${x.cluster}/${x.ns}/${x.name}`, where = k8Got.clusters.find(c => c.id === x.cluster) || {name: x.cluster};
  if (menuOn(key)) return menuOff(true);
  const read = (what, more = {}) => () => {
    Object.assign(p, {open: {what, cluster: x.cluster, ns: x.ns, name: x.name, kind: K8_KINDS[p.kind].one, container: x.containers?.[0]}, containers: x.containers || [], previous: false, live: false, text: "", ...more});
    p.el.querySelector(".k8logfind").value = ""; k8Table(p); k8Read(p);
  };
  const copy = text => () => navigator.clipboard.writeText(text).catch(() => alert("It could not be copied"));
  const kubectl = where.context ? `kubectl --context ${where.context} -n ${x.ns} describe ${K8_KINDS[p.kind].one} ${x.name}` : "";
  const acts = [
    pod && ["Log", MENU_ICON.lines, read("log")], pod && x.restarts > 0 && ["Log before its last restart", MENU_ICON.lines, read("log", {previous: true})],
    ["Events", MENU_ICON.bell, read("events")], !pod && ["Versions it has run", MENU_ICON.calendar, read("versions")],
    !pod && ["Its pods", PANE_ICON.k8s, () => p.show("pods", x.ns + "/" + x.name)], pod && x.deployment && ["Its deployment", PANE_ICON.k8s, () => p.show("deployments", x.ns + "/" + x.deployment)], null,
    ["Copy its name", MENU_ICON.copy, copy(x.name)], ["Copy its image", MENU_ICON.copy, copy(x.image)], kubectl && ["Copy the describe command", MENU_ICON.code, copy(kubectl)], null,
    ...Object.entries(K8_ACTS).filter(([, a]) => a.on === p.kind).map(([k, a]) => [a.item + "…", a.icon(), () => k8Warn(p, at, x, k), "warn"])].filter(a => a !== false && a !== "" && a !== undefined);
  menuAt(at, key, `<div class="hd"><b>${esc(x.name)}</b><div>${esc(where.name)} · ${esc(x.ns)} · ${esc(x.status)}</div></div>` +
    acts.map((a, i) => a ? `<div class="mi${a[3] ? " " + a[3] : ""}" data-k8="${i}">${a[1]}${esc(a[0])}</div>` : `<div class="sep"></div>`).join(""), false);
  menu.querySelectorAll("[data-k8]").forEach(mi => mi.onclick = e => { e.stopPropagation(); menuOff(true); acts[+mi.dataset.k8][2](); });
}
// What can be changed: its menu item, what its warning asks and says, and the button that does it. extra: a choice made in
// the warning (the version, the number of pods), which the button waits for.
const K8_ACTS = {
  restart: {on: "deployments", item: "Restart", icon: () => MENU_ICON.refresh, ask: x => `Restart ${x.name}?`, go: () => "Restart",
    say: x => [`Its ${x.want} pod${x.want === 1 ? " is" : "s are"} replaced by new ones of the same version, as its rollout settings say.`]},
  rollback: {on: "deployments", item: "Roll back", icon: () => MENU_ICON.reply, ask: x => `Roll ${x.name} back?`, go: () => "Roll back", extra: "revision",
    say: x => ["It goes back to the version picked, with that version's settings. The next release puts the newest version back.", x.argo && "Argo CD keeps this one as its repository says, so it may undo this."]},
  scale: {on: "deployments", item: "Scale", icon: () => MENU_ICON.grid, ask: x => `Change how many pods ${x.name} has?`, go: () => "Scale", extra: "replicas",
    say: x => [`It has ${x.want} now. 0 turns it off.`, x.scaled && "An autoscaler sets this one's pods, so it may change the number again.", x.argo && "Argo CD keeps this one as its repository says, so it may undo this."]},
  delete: {on: "pods", item: "Delete pod", icon: () => MENU_ICON.close, ask: x => `Delete ${x.name}?`, go: () => "Delete pod",
    say: x => [x.owned ? "What it is doing stops, and the cluster starts another in its place." : "Nothing starts another in its place: it is gone for good."]},
};
// the warning before a change, in the menu's place: what is done, to what and on which cluster, then Cancel and the button
function k8Warn(p, at, x, what) {
  const a = K8_ACTS[what], where = k8Got.clusters.find(c => c.id === x.cluster)?.name || x.cluster, key = `k8warn:${what}:${x.cluster}/${x.ns}/${x.name}`;
  const open = at.isConnected ? at : [...p.el.querySelectorAll("tr[data-it]")].find(r => r.dataset.it === `${x.cluster}/${x.ns}/${x.name}`)?.cells[0] || p.el;
  menuAt(open, key, `<div class="k8warn" role="alertdialog" aria-label="${esc(a.ask(x))}"><div class="k8where">${esc(where)}</div><b>${esc(a.ask(x))}</b><span>${esc(x.ns)}</span>` +
    a.say(x).filter(Boolean).map(t => `<p>${esc(t)}</p>`).join("") + (K8_SYSTEM.includes(x.ns) ? `<p>This is part of the cluster's own workings.</p>` : "") +
    (a.extra === "replicas" ? `<label>Pods <input type="number" min="0" max="50" step="1" value="${x.want}"></label>` : a.extra === "revision" ? `<div class="k8vers">Reading its versions…</div>` : "") +
    `<div class="k8go"><button class="k8no">Cancel</button><button class="k8yes"></button></div></div>`, false);
  const box = menu.querySelector(".k8warn"), yes = box.querySelector(".k8yes"), num = box.querySelector("input"); let pick = null;
  const ready = () => {
    if (num) { pick = /^\d+$/.test(num.value) && +num.value <= 50 && +num.value !== x.want ? +num.value : null; yes.textContent = pick === null ? "Scale" : `${pick ? `Scale to ${pick}` : "Turn it off"} on ${where}`; }
    else yes.textContent = `${a.go()}${pick !== null ? ` to ${k8Tag(pick.image)}` : ""} on ${where}`;
    yes.disabled = !!a.extra && pick === null;
  };
  ready(); if (num) { num.oninput = ready; num.onkeydown = e => { if (e.key !== "Escape") e.stopPropagation(); }; }
  box.onclick = e => e.stopPropagation();
  box.querySelector(".k8no").onclick = () => menuOff(true);
  box.querySelector(".k8no").focus({preventScroll: true});
  yes.onclick = () => { if (yes.disabled) return; yes.disabled = true; menuOff(true); k8Act(p, x, what, a.extra ? {[a.extra]: pick?.revision ?? pick} : {}, where); };
  if (a.extra === "revision") k8Post("versions", {cluster: x.cluster, ns: x.ns, name: x.name}).then(r => r.json()).catch(() => ({error: "its versions could not be read"})).then(got => {
    const vers = box.querySelector(".k8vers"), old = (got.list || []).filter(v => !v.now); if (!vers.isConnected) return;
    vers.innerHTML = old.length ? old.map((v, i) => `<label><input type="radio" name="k8ver" value="${i}"> <code title="${esc(v.image)}">${esc(k8Tag(v.image))}</code> <i>revision ${v.revision}</i></label>`).join("") : esc(got.error || "It has no earlier version kept");
    vers.onchange = e => { pick = old[+e.target.value]; ready(); };
  });
}
// a change the owner confirmed, done; how it went is said over the table, and the clusters are read again at once
async function k8Act(p, x, what, extra, where) {
  const said = p.el.querySelector(".k8said"), words = `${K8_ACTS[what].item}: ${x.name} on ${where}`, show = (cls, text) => { said.hidden = false; said.className = "k8said " + cls; said.textContent = text; };
  show("", `${words}. Asking the cluster…`); clearTimeout(p.saidOff);
  let got;
  try { const r = await k8Post("act", {do: what, cluster: x.cluster, ns: x.ns, name: x.name, ...extra}); got = r.ok ? await r.json() : {error: (await r.text()).trim()}; }
  catch (e) { got = {error: "the team page's server did not answer: it may have been done, so look before doing it again"}; }
  show(got.error ? "bad" : "good", got.error ? `Not done. ${words}: ${got.error}` : `Done. ${words}: ${got.text}`);
  if (!got.error) p.saidOff = setTimeout(() => { said.hidden = true; }, 30000);
  for (let i = 0; i < 4; i++) { k8At = 0; await k8Load(); await new Promise(ok => setTimeout(ok, 4000)); }
}
// what is open under a pane's table, read; again: the same read again, its text left in place meanwhile
async function k8Read(p, again) {
  const o = p.open, $1 = s => p.el.querySelector(s), pre = $1(".k8text"), my = p.asked = (p.asked || 0) + 1; if (!o) return;
  $1(".k8log").hidden = false; $1(".k8what").textContent = K8_READS[o.what]; $1(".k8which").textContent = $1(".k8which").title = o.name;
  $1(".k8logonly").hidden = o.what !== "log"; $1(".k8container").hidden = p.containers.length < 2; $1(".k8container").innerHTML = esc(o.container || "") + MENU_ICON.down;
  $1(".k8live").classList.toggle("on", p.live);
  if (!again) { pre.textContent = "Reading…"; pre.classList.remove("bad"); }
  const ask = {cluster: o.cluster, ns: o.ns, ...(o.what === "log" ? {pod: o.name, container: o.container, previous: p.previous, lines: p.lines} : {name: o.name, kind: o.kind})};
  let got;
  try { const r = await k8Post(o.what, ask); got = r.ok ? await r.json() : {error: (await r.text()).trim()}; } catch (e) { got = {error: "the team page's server did not answer"}; }
  if (my !== p.asked || p.open !== o) return;
  pre.classList.toggle("bad", !!got.error); p.text = got.error || got.text || "";
  k8Text(p, !again); p.readAt = Date.now();
}
function k8Text(p, first) {
  const pre = p.el.querySelector(".k8text"), find = p.el.querySelector(".k8logfind").value.trim().toLowerCase(), log = p.open?.what === "log";
  if (String(getSelection()) && pre.contains(getSelection().anchorNode) && !first) return;   // words being copied are not redrawn under the mouse
  const least = log && p.level ? K8_RANK[p.level] : null; let at = -1;
  const keep = l => { if (least != null) { const v = k8LineLevel(l); at = v < 0 ? at : v; if (at < least) return false; } return !find || l.toLowerCase().includes(find); };
  let text = p.text.replace(/\x1b\[[0-9;]*m/g, ""); if (find || least != null) text = text.split("\n").filter(keep).join("\n");
  if (p.ids) text = k8NoIds(text);
  pre.classList.toggle("wrap", !!p.wrap);
  // what is set away from its plain state, in a few words beside the name
  p.el.querySelector(".k8set").textContent = [log && p.lines !== 200 && p.lines.toLocaleString("en-GB") + " lines", log && p.previous && "before restart",
    least != null && K8_LEVELS.find(([k]) => k === p.level)[1].toLowerCase(), p.wrap && "wrapped", p.ids && "ids hidden"].filter(Boolean).join(" · ");
  const down = log && (first || pre.scrollHeight - pre.scrollTop - pre.clientHeight < 30);   // a log is read from its end, the rest from their newest, at the top
  pre.textContent = text || (find ? "No line has that" : least != null ? "No line at that level" : "The log is empty");
  if (down) pre.scrollTop = pre.scrollHeight; else if (first) pre.scrollTop = 0;
}
function k8Table(p) {
  const $1 = s => p.el.querySelector(s), box = $1(".k8rows"), err = $1(".k8err"), g = k8Got, {cols, name} = K8_KINDS[p.kind];
  // one cluster at a time: the one picked, else the first the program lists
  const all = g?.clusters || [], at = all.find(c => c.id === p.cluster) || all[0], on = at ? [at] : [], put = (el, html) => { if (el.dataset.html !== html) { el.innerHTML = html; el.dataset.html = html; } };
  put($1(".k8cluster"), all.map(c => `<b data-cluster="${esc(c.id)}"${c === at ? ` class="on"` : ""}>${esc(c.name)}</b>`).join(""));
  $1(".k8kind").querySelectorAll("b").forEach(b => b.classList.toggle("on", b.dataset.kind === p.kind)); $1(".k8system").classList.toggle("on", p.system);
  const bad = at && g?.of[at.id]?.error ? g.of[at.id] : null;
  const why = [k8Err, bad && bad.error + (bad.from ? ` (shown as it was at ${k8Clock(bad.from)})` : "")].filter(Boolean).join("\n");
  err.hidden = !why; err.textContent = why;
  if (!g) { box.innerHTML = why ? "" : `<div class="blank">Reading the clusters…</div>`; return; }
  // "namespace/deployment" is that deployment and its pods alone, as their menus ask for; anything else is looked for in what is shown
  const find = p.find.trim().toLowerCase(), one = find.match(/^([^/\s]+)\/([^/\s]+)$/), every = on.flatMap(c => (g.of[c.id]?.[p.kind] || []).map(x => ({...x, cluster: c.id})));
  const match = x => !find || (one ? x.ns === one[1] && (x.deployment ?? x.name) === one[2] : [x.name, x.ns, x.image, x.status, x.node || ""].some(v => v.toLowerCase().includes(find)));
  const rows = every.filter(x => (p.system || x.bad || x.moving || find || !K8_SYSTEM.includes(x.ns)) && match(x));
  const by = p.sort, val = x => by === "started" || by === "rolled" ? -(x[by] || 0) : by === "image" ? k8Tag(x.image) : x[by];
  rows.sort((a, b) => by ? p.dir * (typeof val(a) === "string" ? val(a).localeCompare(val(b), "en-GB", {numeric: true}) : (val(a) ?? -1) - (val(b) ?? -1)) : b.bad - a.bad || b.moving - a.moving || (a.ns + a.name).localeCompare(b.ns + b.name));
  const failing = every.filter(x => x.bad).length;
  put($1(".k8sum"), `${rows.length} of ${every.length} · ${failing ? `<b>${failing} failing</b>` : "none failing"} · ${k8Clock(g.at, {second: "2-digit"})}`);
  const now = Date.now() / 1000, o = p.open, cell = (v, cls = "", tip = "") => `<td class="${cls}"${tip ? ` title="${esc(tip)}"` : ""}>${esc(v)}</td>`;
  const show = {
    name: x => cell(x.name, "k8name", x.name), ns: x => cell(x.ns, "k8mute"), ready: x => cell(x.ready), node: x => cell(x.node.replace(/^pool-/, ""), "k8node", x.node), image: x => cell(k8Tag(x.image), "k8tag", x.image),
    status: x => { const lately = x.restarted && now - x.restarted < K8_RESTARTED, how = x.bad ? "bad" : lately || x.moving ? "warn" : ["Completed", "Scaled to 0", "Paused"].includes(x.status) ? "done" : "";
      return `<td><span class="k8st ${how}"${lately ? ` title="Restarted in the last hour"` : ""}>${esc(x.status)}</span></td>`; },
    restarts: x => cell(x.restarts ? `${x.restarts}${x.restarted ? ` (${k8Ago(x.restarted)} ago)` : ""}` : "0", "num"), started: x => cell(x.started ? k8Ago(x.started) : "", "num"), rolled: x => cell(x.rolled ? `${k8Ago(x.rolled)} ago` : "", "num"),
    cpu: x => cell(x.cpu == null ? "" : x.cpu + "m", "num"), mem: x => cell(x.mem == null ? "" : x.mem >= 1024 ? (x.mem / 1024).toFixed(1) + " GB" : x.mem + " MB", "num")};
  const head = `<table><thead><tr>${cols.map(([k, l, num]) => `<th data-c="${k}" class="${num ? "num" : ""}">${l}${by === k ? (p.dir > 0 ? " ▲" : " ▼") : ""}</th>`).join("")}</tr></thead><tbody>`;
  const line = x => `<tr data-it="${esc(`${x.cluster}/${x.ns}/${x.name}`)}"${o && o.kind === K8_KINDS[p.kind].one && o.cluster === x.cluster && o.ns === x.ns && o.name === x.name ? ` class="on"` : ""}>${cols.map(([k]) => show[k](x)).join("")}</tr>`;
  // the cluster's box, as the Work queue has one for each of its lists
  const html = on.map(c => { const its = rows.filter(x => x.cluster === c.id), ill = every.filter(x => x.cluster === c.id && x.bad).length;
    return `<section class="pgsect k8box"><div class="k8hd"><b>${esc(c.name)}</b><em>${its.length}</em>${ill ? `<span class="k8st bad">${ill} failing</span>` : ""}</div>` +
      (its.length ? `<div class="k8table">${head}${its.map(line).join("")}</tbody></table></div>` : `<div class="k8none">${g.of[c.id]?.[p.kind] ? `No ${name.toLowerCase()} match` : "Not read"}</div>`) + `</section>`; }).join("");
  if (String(getSelection()) && box.contains(getSelection().anchorNode)) return;
  const {top} = p, left = [...box.querySelectorAll(".k8table")].map(t => t.scrollLeft);
  box.innerHTML = html; box.scrollTop = top; box.querySelectorAll(".k8table").forEach((t, i) => { t.scrollLeft = left[i] || 0; });
}
async function k8Load() {
  if (k8Out || Date.now() - k8At < K8_EVERY) return;
  k8Out = true;
  try { const r = await k8Post("list"); if (r.ok) { k8Got = await r.json(); k8Err = ""; } else k8Err = (await r.text()).trim() || `the page answered ${r.status}`; }
  catch (e) { k8Err = "the team page's server did not answer"; }
  k8Out = false; k8At = Date.now();
  if (!menuOn(menu.dataset.key) || !/^k8(warn)?:/.test(menu.dataset.key)) k8Shown().forEach(k8Table);   // not while one's menu is open over it
}
const k8Shown = () => Object.values(k8Panes).filter(p => p.el.isConnected);
function k8Mount() {
  document.querySelectorAll("#main .k8host").forEach(h => {
    const p = k8Panes[h.dataset.k8s] || k8New(h.dataset.k8s); if (p.el.parentNode === h) return;
    h.replaceChildren(p.el); k8Table(p);
  });
  if (k8Shown().length) k8Load();
}
setInterval(() => {
  if (document.hidden) return;
  const on = k8Shown(); if (on.length) k8Load();
  on.forEach(p => { if (p.open?.what === "log" && p.live && Date.now() - (p.readAt || 0) > K8_LOG_EVERY) { p.readAt = Date.now(); k8Read(p, true); } });
}, 1000);
document.addEventListener("keydown", e => { if (e.target.closest?.(".k8host") && e.key !== "Escape" && !(e.target.matches(".k8split") && e.key.startsWith("Arrow"))) e.stopPropagation(); }, true);
COMPONENT_PANES.k8s = {
  html: (big, n) => { const id = n.kid || "main"; return `<div class="teamlog pgcanvas k8pane" data-name="~k8s:${esc(id)}"><div class="thead"><span>K8s</span>${maxButton(big)}</div><div class="k8host" data-kept data-key="k8s:${esc(id)}" data-k8s="${esc(id)}"></div></div>`; },
  picked: n => { if (n.show === "k8s") n.kid ||= Math.random().toString(36).slice(2, 10); },
  tick: () => requestAnimationFrame(k8Mount),
};
