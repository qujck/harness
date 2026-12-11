// The Pipelines pane: the CI runs the team is waiting for, the longest-waiting first, then those that finished lately.
// The data is S.pipelines, from component.py; a run opens its own page at its provider.
const plAll = () => S?.pipelines?.runs || [];
const plActive = () => plAll().filter(r => ["running", "queued", "waiting"].includes(r.state)).sort((a, b) => a.started - b.started);
Object.defineProperty(PANE_TYPES, "pipelines", {get: () => plActive().length ? `Pipelines (${plActive().length})` : "Pipelines", enumerable: true});
(PANE_GROUPS.find(([g]) => g === "Work") || PANE_GROUPS[0])[1].push(["pipelines", "The CI runs the team is waiting for"]);
PANE_ICON.pipelines = `<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"><circle cx="3" cy="8" r="1.6"/><circle cx="13" cy="4" r="1.6"/><circle cx="13" cy="12" r="1.6"/><path d="M4.6 8H7c2 0 2-4 4.4-4M7 8c2 0 2 4 4.4 4"/></svg>`;
PH_TABS.push(["pipelines", "Pipelines"]);
PH_TAB_TIP.pipelines = "The CI runs the team is waiting for";
PH_ICON.pipelines ??= PANE_ICON.pipelines.replace('stroke-width="1.4"', 'stroke-width="1.3" aria-hidden="true"');

const plTime = s => { s = Math.max(0, Math.round(s)); const m = Math.floor(s / 60), h = Math.floor(m / 60);
  return h ? `${h}h ${m % 60}m` : m ? `${m}m ${s % 60}s` : `${s}s`; };
const plAgo = t => ago(Math.max(0, Math.round(Date.now() / 1000 - t)));
// whose run it is: the commit's author, else a title's closing "— Name", when that is one of the team
const plWho = r => { const all = [...(S.agents || []), ...(S.bench || [])], named = /\s—\s(\w+)$/.exec(r.title)?.[1];
  return [r.by, named].map(n => n && all.find(a => a.name.toLowerCase() === n.toLowerCase())).find(Boolean); };
const plTitle = (r, who) => who ? r.title.replace(new RegExp(`\\s—\\s${who.name}$`, "i"), "") : r.title;
const plPlace = r => r.place.split("/").pop();
// what an active run is doing: its running jobs, each with its step; with none yet, what it waits for
function plDoing(r) {
  if (r.state === "waiting") return "Waiting for approval";
  const on = (r.jobs || []).filter(j => j.state === "running");
  if (on.length) return on.map(j => j.name + (j.step ? ": " + j.step : "")).join(" · ");
  return r.state === "queued" || (r.jobs || []).some(j => j.state === "queued") ? "Waiting for a runner" : "Running";
}
const plMark = {passed: "✓", failed: "✕", cancelled: "–"}, plWord = {passed: "passed", failed: "failed", cancelled: "cancelled"};
function plRow(r) {
  const who = plWho(r), live = !plMark[r.state], now = Date.now() / 1000;
  const on = (r.jobs || []).filter(j => j.state === "running" && j.steps), done = on.reduce((n, j) => n + j.done, 0), steps = on.reduce((n, j) => n + j.steps, 0);
  const name = `<span class="plttl">${esc(plTitle(r, who) || r.name)}</span>`;
  const title = /^https:\/\//.test(r.url) ? `<a class="pllink" href="${esc(r.url)}" target="_blank" rel="noopener" title="${esc(r.title)}: open it at ${esc(r.provider)}">${name}</a>` : name;
  const over = live && r.longest && now - r.started > r.longest;
  const time = live ? `<b class="pltime${over ? " over" : ""}"${r.usual ? ` title="Usually ${plTime(r.usual)}, lately ${plTime(r.longest)} at most"` : ""}>${plTime(now - r.started)}</b>`
    : `<span class="pltime">${plWord[r.state]} ${plAgo(r.ended)} ago</span>`;
  const sub = live ? `<div class="plsub"><span class="pldoing">${esc(plDoing(r))}</span>${r.usual ? `<span class="plusual">usually ${plTime(r.usual)}</span>` : ""}</div>` +
    (steps ? `<div class="plbar" title="${done} of ${steps} steps done"><i style="width:${Math.round(100 * done / steps)}%"></i></div>` : "") : "";
  return `<div class="plrow pl-${esc(r.state)}"><span class="plmark">${who ? face(who, `title="${esc(shown(who.name))}"`) : `<em>${plMark[r.state] || "●"}</em>`}</span>
    <div class="plmid"><div class="pltop">${title}${!live && who ? `<em class="plend">${plMark[r.state]}</em>` : ""}${time}</div>
    <div class="plsub plfrom">${esc(plPlace(r))}${r.pr ? ` · PR ${esc(String(r.pr))}` : ""}${r.name && r.name !== r.title ? ` · ${esc(r.name)}` : ""}</div>${sub}</div></div>`;
}
function plBody() {
  const d = S?.pipelines || {}, on = plActive(), past = plAll().filter(r => plMark[r.state]).sort((a, b) => b.ended - a.ended).slice(0, 8);
  const bad = (d.errors || []).map(e => `<div class="plerr">${esc(e.place)} could not be read: ${esc(e.text)}</div>`).join("");
  if (!d.at) return `<div class="blank">Reading the pipelines…</div>`;
  return bad + (on.length ? on.map(plRow).join("") : `<div class="blank">No pipeline is running</div>`) +
    (past.length ? `<h4 class="plh">Just finished</h4>${past.map(plRow).join("")}` : "");
}
const plHtml = (big = false) => `<div class="teamlog pipelines" data-name="~pipelines"><div class="thead"><span>Pipelines</span><span class="plsum">${plActive().length ? plActive().length + " active" : ""}</span>${maxButton(big)}</div><div class="daylog plbody">${plBody()}</div></div>`;
COMPONENT_PANES.pipelines = {...COMPONENT_PANES.pipelines, html: big => plHtml(big), phone: {html: () => `<div class="ph-pane">${plHtml()}</div>`}};
