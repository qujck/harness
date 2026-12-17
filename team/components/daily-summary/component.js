// The Pulse pane (components/daily-summary): the team's last 7 whole days as team/team-summary.py last read them. Four key
// figures across the top (merged, waiting now, hotfixes, cost per merged PR); Flow, where work waits, with a pip per
// waiting item and a bar for each step's median, and under it developer and tester tokens per merged PR (mean, median,
// the figure 9 in 10 are at or under, the share not put to a ticket, and the three dearest); Cost, a bar split by role in
// the roles' colours; Quality, the rates as
// tiles, the fail lines as a square per line, and the hotfix pull requests grouped by repository. A figure whose 7
// before can be read gains a change chip (green better, red worse); one note stands for those that cannot. A wait over
// a day is the only amber. Under 560px wide the same markup stacks, for the phone. A tripped fail line is red until
// process improvement clears it (team/team-summary.py clear ROW "why").
// The data is S.dailysummary, from component.py; the phone Dashboard gets a "Pulse: N tripped" tile.
PANE_TYPES.dailysummary = "Pulse";
(PANE_GROUPS.find(([g]) => g === "Metrics") || PANE_GROUPS[0])[1].push(["dailysummary", "The team's flow, quality, cost and fail lines, read once a day"]);
PANE_ICON.dailysummary = `<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"><rect x="2" y="2.5" width="12" height="11" rx="1.5"/><path d="M4.5 10.5l2.2-2.4 1.8 1.6 3-3.5"/></svg>`;
PH_TABS.push(["dailysummary", "Pulse"]);
PH_TAB_TIP.dailysummary = "The team's flow, quality, cost and fail lines, read once a day";
PH_ICON.dailysummary ??= PANE_ICON.dailysummary.replace('stroke-width="1.4"', 'stroke-width="1.3" aria-hidden="true"');

const dsM = v => `${(v / 1e6).toFixed(1)}M`;
// one duration format everywhere: under an hour 3.4m, under a day 1.2h, else 2.1d
const dsDur = min => min == null ? "–" : min < 60 ? `${min.toFixed(1)}m` : min < 1440 ? `${(min / 60).toFixed(1)}h` : `${(min / 1440).toFixed(1)}d`;
const dsNum = v => Number.isInteger(v) ? String(v) : v.toFixed(2);
// a fail line's value in its own unit: tokens in millions, minutes, else a count or a ratio
const dsFmt = (v, measure) => v == null ? "–" : /^tokens_/.test(measure || "") ? dsM(v) : /_min$/.test(measure || "") ? dsDur(v) : dsNum(v);
const dsWhen = t => t ? new Date(t * 1000).toLocaleString("en-GB", {weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit"}) : "";
const dsDay = ms => new Date(ms).toLocaleString("en-GB", {day: "numeric", month: "short", timeZone: "UTC"});
// "9–15 Dec" for the days from a to b (b exclusive), the month named once when both share it
const dsRange = (a, b) => { const x = dsDay(a), y = dsDay(b - 864e5); return x.split(" ")[1] === y.split(" ")[1] ? `${x.split(" ")[0]}–${y}` : `${x} – ${y}`; };
const DS_LATE_MIN = 24 * 60;   // a wait longer than this, in minutes, is the pane's one amber
const DS_I = {
  flow: '<path d="M2 8h9M8 4.5 11.5 8 8 11.5M14 3v10"/>',
  qual: '<path d="M8 1.8 13.5 4v4c0 3-2.3 5.2-5.5 6.2C4.8 13.2 2.5 11 2.5 8V4z"/><path d="m5.5 8 1.8 1.8L10.8 6.3"/>',
  cost: '<ellipse cx="8" cy="4.5" rx="5" ry="2"/><path d="M3 4.5v7c0 1.1 2.2 2 5 2s5-.9 5-2v-7M3 8c0 1.1 2.2 2 5 2s5-.9 5-2"/>',
  merge: '<circle cx="4" cy="3.5" r="1.6"/><circle cx="4" cy="12.5" r="1.6"/><circle cx="12" cy="9" r="1.6"/><path d="M4 5.1v5.8M4 5.5c0 2.5 2 3.5 6.4 3.5"/>',
  wait: '<circle cx="8" cy="8" r="6"/><path d="M8 4.8V8l2.2 1.6"/>',
  fire: '<path d="M8 14.2c2.8 0 4.6-1.9 4.6-4.4 0-3.3-3-4.5-3.3-8-2 1.3-3 3.3-2.6 5.3-1-.4-1.6-1.3-1.7-2.3C3.8 6 3.4 7.4 3.4 9.8c0 2.5 1.8 4.4 4.6 4.4z"/>',
  info: '<circle cx="8" cy="8" r="6.2"/><path d="M8 7.3v4M8 4.9v.1"/>',
  line: '<path d="M2 12.5h12M2 8.5l3-3 3 2.5 5-4.5"/>'};
// Each card's "?": what it counts, where it comes from, how to read it (process improvement's texts, 16 Dec 2026)
const DS_HELP = {
  waiting: ["The changes waiting at this moment for a step to be picked up, across code review, plan review, and findings waiting for the delivery lead to pass them on.",
    "The review queue as it stands now, read again each time the page updates.",
    "A handful is normal during the day. A number that is high first thing in the morning, or the same change waiting day after day, is a hold-up: the steps card says at which step."],
  quality: ["How sound the work is as it passes each check: serious findings per change at code review, the rounds a test plan needs, and hotfixes.",
    "The grades and verdicts recorded on the review queue, and merged hotfix pull requests.",
    "Each part has its own \"?\". Testing is not a step on the review queue (a tester's verdict is a ledger row), so it has no figure here."],
  merged: ["Pull requests merged yesterday, and in the 7 days, with the 7 days before beside it.",
    "The pull requests GitHub lists as merged in the project's repositories (AGENT_SUMMARY_REPOS, else its origin), however they merged.",
    "A week well under the one before means work is arriving more slowly or sitting somewhere; the steps card says where."],
  steps: ["For each step, how many changes are waiting now, how long the oldest has waited, and the usual time it took over the 7 days: a review from asked to its verdict, the lead's from the findings to passing them on.",
    "The review queue's time stamps.",
    "A step with many waiting, or an oldest of hours, is where the team is held up. A usual time that climbs week on week is a step getting slower."],
  devtest: ["What one merged change cost in developer and tester effort over the 7 days, in weighted tokens (output counts five times input; re-read context a tenth). The mean, the middle value, and the value 9 in 10 fall under; the three dearest changes, named; and the share that could not be tied to any merged change.",
    "Each developer's and tester's conversation log, every call given to the ticket that agent held at the time (its last claim, release or work marker move, or its spawn); a pull request's ticket is its branch.",
    "The middle value is a typical change. A mean far above it means a few very large changes. If the untied share passes a quarter, do not trust the rest."],
  findings: ["Findings graded \"breaks\" or \"wrong\" at code review, divided by the pull requests reviewed in the 7 days.",
    "The grades the code reviewer records when closing a review.",
    "It shows how sound the developers' work arrives. A rise after a change to the team is the first sign the change costs quality."],
  plan: ["How many times, on average, a tester's plan went to the test reviewer before it was cleared, over the 7 days.",
    "The review queue's plan requests.",
    "1 is a plan cleared first time; lower is less back and forth."],
  hotfixes: ["Hotfix pull requests merged in the 7 days, each named.",
    "Merged pull requests whose branch starts \"hotfix/\", or labelled repair-main (a fix for a red main).",
    "Each one is a fault that reached production, or an urgent change. More than the week before deserves a look at which changes they repaired."],
  cost: ["All the weighted tokens every agent used in the 7 days, divided by the changes merged; then the same for each role.",
    "The Token usage pane's own figures and the merge count above.",
    "The whole team's cost of landing one change, coordination and checking included. A role whose figure rises while the others hold is where to look."],
  fail: ["One row for each change made to how the team works, and one square for each test that would show the change has failed. The tests and their limits were agreed with the owner when the change was made.",
    "Most are computed from the queue, the merges and the token figures, counting only from the moment of the change. A few can only be marked by a person (for example, a relayed message that was wrong).",
    "All green or hollow means nothing has failed. Hollow means too few cases yet to judge, usual in a change's first days. Red means a test has failed: process improvement tells the owner the same day."]};
const DS_HELP_PARTS = ["What it counts", "Where it comes from", "How to read it"];
const dsQ = k => DS_HELP[k] ? `<button type="button" class="dshelp" data-dsq="${k}" aria-label="What this shows">?</button>` : "";
const dsIc = (k, sz = 13) => `<svg viewBox="0 0 16 16" width="${sz}" height="${sz}" aria-hidden="true">${DS_I[k]}</svg>`;
// a change chip: better green, worse red, under 3% muted; dir +1 when higher is better, -1 when lower is
function dsChip(cur, prev, dir, show = dsNum) {
  if (cur == null || prev == null || !prev) return "";
  const p = (cur - prev) / prev * 100, a = Math.abs(p), cls = a < 3 ? "eq" : p * dir > 0 ? "up" : "dn";
  return `<span class="dschip ${cls}" title="the 7 before: ${esc(show(prev))}">${a < 3 ? "≈" : `${p > 0 ? "▲" : "▼"} ${Math.round(a)}%`}</span>`;
}
const dsHead = (icon, label, right = "", count = "", tip = "", help = "") => `<div class="dssh">${dsIc(icon)}${label}${count !== "" ? ` <span class="n">${count}</span>` : ""}<span class="r"${tip ? ` title="${esc(tip)}"` : ""}>${right}</span>${dsQ(help)}</div>`;
const dsRoleCol = role => ([...(S?.agents || []), ...(S?.bench || [])].find(a => a.roleName === role) || {}).roleColour || "var(--mute)";

function dsTiles(s) {
  const m = s.flow?.merged || {}, steps = (s.flow?.steps || []).filter(st => !st.unreadable), h = s.quality?.hotfixes || {}, team = s.cost?.team || {};
  const waiting = steps.reduce((a, st) => a + (st.waiting || 0), 0);
  const worst = steps.reduce((a, st) => st.oldest != null && (!a || st.oldest > a.oldest) ? st : a, null);
  const late = worst && worst.oldest / 60 > DS_LATE_MIN;
  const repos = new Set((h.list || []).map(x => x.repo)).size;
  const tile = (icon, label, value, unit, sub, chip = "", help = "") => `<div class="pgsect dskp"><div class="l">${dsIc(icon)}${label}${dsQ(help)}</div><div class="v"><span>${value}</span><small>${unit}</small></div><div class="s"><span class="x">${sub}</span>${chip}</div></div>`;
  return `<div class="dskpis">` +
    tile("merge", "Merged", m.value ?? "–", "changes", `${m.yesterday ?? "–"} yesterday`, dsChip(m.value, m.prev, 1), "merged") +
    tile("wait", "Waiting now", waiting, waiting === 1 ? "item" : "items", !worst ? "nothing waiting"
      : `<span class="${late ? "dsatt" : ""}">oldest ${dsDur(worst.oldest / 60)} at ${esc(worst.step)}</span>`, "", "waiting") +
    tile("fire", "Hotfixes merged", h.value ?? "–", h.value === 1 ? "PR" : "PRs", `in ${repos} ${repos === 1 ? "repository" : "repositories"}`, dsChip(h.value, h.prev, -1), "hotfixes") +
    tile("cost", "Cost per merged PR", team.value != null ? dsM(team.value) : "–", "tokens", team.value != null ? "weighted, whole team" : `<span title="${esc(team.unreadable || "")}">${dsIc("info", 11)}not yet readable</span>`, dsChip(team.value, team.prev, -1, dsM), "cost") +
    `</div>`;
}
function dsFlow(s) {
  const steps = s.flow?.steps || [], chips = steps.some(st => st.value != null && st.prev != null);
  const most = Math.max(0, ...steps.map(st => st.value || 0)) || 1;
  const rows = steps.map(st => {
    if (st.unreadable) return `<tr class="idle" title="${esc(st.unreadable)}"><td class="stp">${esc(st.step)}</td><td colspan="${chips ? 4 : 3}"><span class="old none">–</span></td></tr>`;
    const late = st.oldest != null && st.oldest / 60 > DS_LATE_MIN;
    return `<tr class="${st.waiting ? "" : "idle"}${late ? " hot" : ""}"><td class="stp">${esc(st.step)}</td>` +
      `<td><span class="wt"><b>${st.waiting}</b><span class="pips">${"<i></i>".repeat(Math.min(st.waiting, 6))}</span></span></td>` +
      `<td>${st.oldest == null ? `<span class="old none">–</span>` : late ? `<span class="old late" title="waiting more than a day">${dsIc("wait", 11)}${dsDur(st.oldest / 60)}</span>` : `<span class="old">${dsDur(st.oldest / 60)}</span>`}</td>` +
      `<td>${st.value == null ? `<span class="old none" title="${esc(st.unreadable || "")}">–</span>` : `<span class="md"><span class="tr"><i style="width:${(st.value / most * 100).toFixed(1)}%"></i></span><span class="v">${dsDur(st.value)}</span></span>`}</td>` +
      (chips ? `<td>${dsChip(st.value, st.prev, -1, dsDur)}</td>` : "") + `</tr>`;
  }).join("");
  return `<section class="pgsect dscd" aria-label="Flow">${dsHead("flow", "Flow", "waiting now · median over 7 days", "", "", "steps")}` +
    `<table class="dsfw"><colgroup><col style="width:27%"><col class="c2" style="width:${chips ? 19 : 22}%"><col class="c3" style="width:15%"><col>${chips ? `<col style="width:50px">` : ""}</colgroup>` +
    `<thead><tr><th>Step</th><th>Waiting</th><th>Oldest</th><th>Opened to closed</th>${chips ? "<th></th>" : ""}</tr></thead><tbody>${rows}</tbody></table></section>`;
}
function dsCost(s) {
  const c = s.cost || {}, team = c.team || {}, roles = (c.roles || []).filter(r => r.value), head = dsHead("cost", "Cost", "weighted tokens per merged PR", "", c.models?.unreadable ? `each role's share on each model: ${c.models.unreadable}` : "", "cost");
  if (team.value == null) return `<section class="pgsect dscd" aria-label="Cost">${head}<div class="dsnone" title="${esc(team.unreadable || "")}">${esc(team.unreadable || "Nothing to read yet.")}</div></section>`;
  const rest = team.value - roles.reduce((a, r) => a + r.value, 0), gap = rest > team.value * 0.005;
  const pct = v => `${Math.round(v / team.value * 100)}%`;
  const row = (col, name, v, chip, cls = "") => `<div class="dscr${cls}">${col}<span class="nm">${name}</span><span class="v">${dsM(v)}</span><span class="p">${pct(v)}</span><span>${chip}</span></div>`;
  return `<section class="pgsect dscd" aria-label="Cost">${head}` +
    `<div class="dsstack" role="img" aria-label="The team's cost split by role">${roles.map(r => `<i style="flex:${r.value};background:${dsRoleCol(r.role)}" title="${esc(r.role)} ${dsM(r.value)}"></i>`).join("")}${gap ? `<i class="dshatch" style="flex:${rest}" title="not split by role: ${dsM(rest)}"></i>` : ""}</div>` +
    row("<span></span>", "The team", team.value, dsChip(team.value, team.prev, -1, dsM), " tot") +
    roles.map(r => row(`<span class="dot" style="background:${dsRoleCol(r.role)}"></span>`, esc(r.role), r.value, dsChip(r.value, r.prev, -1, dsM))).join("") +
    (gap ? row(`<span class="dot dshatch"></span>`, "Not split by role", rest, "", " rest") : "") + `</section>`;
}
// developer and tester tokens per merged PR: mean, median and the figure 9 in 10 are at or under for each group, the
// share that could not be put to a ticket, and the three dearest PRs, each a link to it
function dsDevTest(s) {
  const d = s.cost?.dev_test;
  if (!d) return "";
  const head = dsHead("cost", "Dev &amp; test per merged PR", `${d.prs} PRs · unattributed: no ticket, no merge, or after it`, "", "", "devtest");
  const why = g => Object.entries(g.why_unattributed || {}).map(([k, v]) => `${k}: ${dsM(v)}`).join("\n");
  const row = (label, g) => !g ? "" : `<tr><td class="g">${label}</td>` + (g.unreadable
    ? `<td colspan="3" class="na" title="${esc(g.unreadable)}">${dsIc("info", 11)}not yet readable</td>`
    : `<td>${g.mean != null ? dsM(g.mean) : "–"}</td><td><b>${dsM(g.median)}</b></td><td>${dsM(g.p90)}</td>`) +
    `<td class="u" title="${esc(`${dsM(g.unattributed)} of ${dsM(g.tokens)} not put to a ticket\n${why(g)}`)}">${g.share != null ? `${Math.round(g.share * 100)}%` : "–"}</td></tr>`;
  const top = (d.top || []).map(t => {
    const tip = `${t.ticket} · ${t.repo} #${t.n}\ndeveloper ${t.developer || "–"}, ${dsM(t.dev)}\ntester ${t.tester || "–"}, ${dsM(t.test)}`;
    const inner = `<span class="k">${esc(t.ticket)}</span><span class="who">${esc(t.developer || "–")} · ${esc(t.tester || "–")}</span><span class="v">${dsM(t.dev)} + ${dsM(t.test)}</span>`;
    return t.href ? `<a class="dstop" href="${esc(t.href)}" target="_blank" rel="noopener" title="${esc(tip)}">${inner}</a>` : `<div class="dstop" title="${esc(tip)}">${inner}</div>`;
  }).join("");
  return `<section class="pgsect dscd dsdt" aria-label="Developer and tester cost per merged PR">${head}<div class="dsdtg">` +
    `<table class="dsdtt"><thead><tr><th></th><th>mean</th><th>median</th><th>9 in 10 ≤</th><th>unattr.</th></tr></thead><tbody>` +
    row("Developers", d.groups?.Developer) + row("Testers", d.groups?.Tester) + row("Both", d.groups?.both) + `</tbody></table>` +
    `<div class="dstops"><div class="h">Dearest · dev + test</div>${top || `<div class="dsnone">–</div>`}</div></div></section>`;
}
function dsRate(label, f, help) {
  if (!f || f.value == null) return `<div class="dsmt na" title="${esc(f?.unreadable || "nothing recorded to read yet")}"><div class="l">${label}${dsQ(help)}</div><div class="v">${dsIc("info", 11)}not yet readable</div></div>`;
  return `<div class="dsmt"><div class="l">${label}${dsQ(help)}</div><div class="v">${f.value.toFixed(2)}${dsChip(f.value, f.prev, -1)}</div></div>`;
}
// one fail line in words, for its square's hover or tap: the line, its value against its threshold, its cases and since
// when it counts, and how it stands
function dsLineText(r) {
  const thr = r.threshold == null ? "" : `${r.trip === "at_least" ? "trips at" : "trips above"} ${dsFmt(r.threshold, r.measure)}${r.week ? " a week" : ""}`;
  const since = r.since ? `Counts from ${dsWhen(Date.parse(r.since) / 1000)}.` : "";
  const state = r.status === "TRIPPED" ? `Tripped since ${dsWhen(r.tripped_at)}${r.marked?.length ? ": " + r.marked.map(m => `${m.by ? m.by + ": " : ""}${m.why}`).join("; ") : ""}.`
    : r.status === "UNREADABLE" ? `Too little to judge yet: ${r.why || ""}.` : `OK${r.cleared ? `, cleared ${dsWhen(r.cleared.at)}: ${r.cleared.why}` : ""}.`;
  const body = r.kind === "hand" ? [r.status === "TRIPPED" ? "Marked by a person when it happens." : "Marked by a person when it happens; nobody has marked it.", since]
    : [r.value == null ? (thr ? `${thr[0].toUpperCase()}${thr.slice(1)}.` : "") : `Today ${dsFmt(r.value, r.measure)}${thr ? `; ${thr}` : ""}.`,
       r.cases != null ? `${r.cases} case${r.cases === 1 ? "" : "s"}${r.min ? `, ${r.min} needed to judge` : ""}.` : r.min ? `${r.min} cases needed to judge.` : "", since];
  return {title: r.line || r.id, parts: [state, ...body].filter(Boolean), change: r.change || ""};
}
// the fail lines, one row per change: a square per line, green OK, red tripped, hollow while it cannot be judged yet;
// a tripped line is named under its change, in red
function dsFail(s) {
  if (s.fail_why) return `<div class="dsfl">${dsHead("line", "Fail lines", "", "", "", "fail")}<div class="dsnone">${esc(s.fail_why)}</div></div>`;
  const rows = s.fail || [], changes = [];
  rows.forEach(r => { let g = changes.find(c => c.name === (r.change || "")); if (!g) changes.push(g = {name: r.change || "", since: r.since, rows: []}); g.rows.push(r); });
  const tip = r => [r.line || r.id, r.kind === "hand" ? "marked by hand" : `now ${dsFmt(r.value, r.measure)}${r.prev != null ? `, the 7 before ${dsFmt(r.prev, r.measure)}` : ""}`,
    r.status === "TRIPPED" ? `TRIPPED since ${dsWhen(r.tripped_at)}${r.marked?.length ? ": " + r.marked.map(m => `${m.by ? m.by + ": " : ""}${m.why}`).join("; ") : ""}`
      : r.status === "UNREADABLE" ? `not readable yet: ${r.why || ""}` : `OK${r.cleared ? `, cleared ${dsWhen(r.cleared.at)}: ${r.cleared.why}` : ""}`].join("\n");
  const sq = r => `<i class="${r.status === "TRIPPED" ? "trip" : r.status === "UNREADABLE" ? "na" : "ok"}" data-dsl="${esc(r.id || "")}" tabindex="0" role="button" aria-label="${esc(tip(r))}"></i>`;
  const tripped = rows.filter(r => r.status === "TRIPPED").length;
  const key = `<div class="dsfkey" title="a by-hand line stays green until someone marks it"><span><i class="na"></i>too few to judge</span><span><i class="ok"></i>OK</span><span><i class="trip"></i>tripped</span></div>`;
  return `<div class="dsfl">${dsHead("line", "Fail lines", tripped ? `<b class="dstrip">${tripped} tripped</b>` : "", rows.length, "", "fail")}${key}` +
    changes.map(g => { const t = g.rows.filter(r => r.status === "TRIPPED");
      return `<div class="dsfc${t.length ? " trip" : ""}" title="${esc(g.name)}${g.since ? ` · since ${esc(dsWhen(Date.parse(g.since) / 1000))}` : ""}"><span class="nm">${esc(g.name)}</span><span class="sqs">${g.rows.map(sq).join("")}</span></div>` +
        t.map(r => `<div class="dsft" title="${esc(tip(r))}">${esc(r.line || r.id)}</div>`).join(""); }).join("") + `</div>`;
}
function dsHotfixes(h) {
  const repos = [];
  (h.list || []).forEach(x => { let g = repos.find(r => r.name === x.repo); if (!g) repos.push(g = {name: x.repo, rows: []}); g.rows.push(x); });
  repos.sort((a, b) => b.rows.length - a.rows.length || a.name.localeCompare(b.name));
  repos.forEach(g => g.rows.sort((a, b) => b.n - a.n));
  const row = x => {
    const rest = String(x.branch || "").replace(/^hotfix\//, ""), isv = /^\d+(\.\d+)+$/.test(rest);
    const km = /^([A-Z][A-Z0-9]+-\d+):\s*/.exec(x.title || ""), key = km ? km[1] : "", title = km ? x.title.slice(km[0].length) : x.title || "";
    const tip = `${x.repo} #${x.n} · ${x.branch || ""}${key ? ` · ${key}` : ""}: ${title}`;
    const inner = `<span class="ver${isv ? "" : " br"}">${isv ? esc(rest) : "branch"}</span><span class="k">${esc(key)}</span><span class="tt">${esc(title)}</span><span class="pr">#${x.n}</span>`;
    return x.href ? `<a class="dshr" href="${esc(x.href)}" target="_blank" rel="noopener" title="${esc(tip)}">${inner}</a>` : `<div class="dshr" title="${esc(tip)}">${inner}</div>`;
  };
  return `<div class="dshot">${dsHead("fire", "Hotfix pull requests", "newest first", h.value ?? "–", "", "hotfixes")}` +
    (repos.length ? repos.map(g => `<div class="dsgrp"><div class="rp">${esc(g.name)}<span>${g.rows.length} ${g.rows.length === 1 ? "hotfix" : "hotfixes"}</span></div><div>${g.rows.map(row).join("")}</div></div>`).join("") : h.unreadable ? "" : `<div class="dsnone">None merged in these days.</div>`) +
    (h.unreadable ? `<div class="dsnone">${esc(h.unreadable)}</div>` : "") + `</div>`;
}
function dsQuality(s) {
  const q = s.quality || {};
  return `<section class="pgsect dscd dsq" aria-label="Quality">${dsHead("qual", "Quality", "over 7 days", "", "", "quality")}<div class="dsqg"><div class="dsqm">` +
    dsRate("Breaks + wrong per pull request, at code review", q.code, "findings") +
    dsRate("Plan-review rounds per ticket", q.plan_rounds, "plan") + dsFail(s) + `</div>${dsHotfixes(q.hotfixes || {})}</div></section>`;
}
// every comparison the pane shows: [current, the 7 before]
function dsPairs(s) {
  const q = s.quality || {}, c = s.cost || {};
  return [s.flow?.merged, ...(s.flow?.steps || []), q.code, q.plan_rounds, q.hotfixes, c.team, ...(c.roles || []).filter(r => r.value)]
    .filter(f => f && f.value != null).map(f => f.prev);
}
function dsHtml(big) {
  const d = S?.dailysummary || {}, s = d.summary;
  const n = s?.tripped || 0, from = s?.days ? Date.parse(s.days.from) : 0, to = s?.days ? Date.parse(s.days.to) : 0;
  const prevs = s ? dsPairs(s) : [], none = prevs.some(p => p == null), any = prevs.some(p => p != null);
  const sum = s ? `read <b>${esc(dsWhen(s.read))}</b>${from ? ` · ${dsRange(from, to)} (UTC)${any ? ` vs ${dsRange(from - 7 * 864e5, from)}` : ""}` : ""}${n ? ` · <b class="dstrip">${n} tripped</b>` : ""}` : "";
  const head = `<div class="thead"><span>Pulse</span><span class="dssum">${sum}</span>${maxButton(big)}</div>`;
  if (!s) return `<div class="teamlog pgcanvas dailysummary" data-name="~dailysummary">${head}<div class="blank">${esc(d.why || "No summary yet.")}</div></div>`;
  const note = none && from ? `<div class="dsnote">${dsIc("info")}<span><b>${any ? "Some changes left out." : "No comparison yet."}</b> The 7 days before (${dsRange(from - 7 * 864e5, from)}) ${any ? "aren't all readable, so the changes that can't be read are left out." : "aren't readable, so changes are left out until they are."}</span></div>` : "";
  return `<div class="teamlog pgcanvas dailysummary" data-name="~dailysummary">${head}<div class="dsbody">${note}${dsTiles(s)}<div class="dsrow2"><div class="dscol">${dsFlow(s)}${dsDevTest(s)}</div>${dsCost(s)}</div>${dsQuality(s)}</div></div>`;
}
COMPONENT_PANES.dailysummary = {...COMPONENT_PANES.dailysummary, html: big => dsHtml(big), phone: {html: () => `<div class="ph-pane">${dsHtml()}</div>`}};

// The "?" and the fail-line squares open one popover, kept on the body so a redraw of the pane leaves it open: hover
// shows it (where there is hover), a click or tap pins it, and a click outside or Escape closes it.
const dsPop = {el: null, pin: false, key: ""};
function dsPopShow(target, html, key, pin) {
  if (!dsPop.el) { dsPop.el = document.createElement("div"); dsPop.el.className = "dsqpop"; dsPop.el.setAttribute("role", "dialog"); document.body.appendChild(dsPop.el); }
  dsPop.el.innerHTML = html; dsPop.key = key; dsPop.pin = pin; dsPop.el.hidden = false;
  const b = target.getBoundingClientRect(), w = Math.min(320, innerWidth - 16);
  dsPop.el.style.width = w + "px";
  dsPop.el.style.left = Math.max(8, Math.min(b.right - w, innerWidth - w - 8)) + "px";
  const h = dsPop.el.offsetHeight, below = b.bottom + 6;
  dsPop.el.style.top = (below + h > innerHeight - 8 && b.top - h - 6 > 8 ? b.top - h - 6 : Math.max(8, Math.min(below, innerHeight - h - 8))) + "px";
}
function dsPopHide() { if (dsPop.el) dsPop.el.hidden = true; dsPop.key = ""; dsPop.pin = false; }
function dsPopFor(t) {
  if (t.dataset.dsq) { const [a, b, c] = DS_HELP[t.dataset.dsq] || []; if (!a) return null;
    return [DS_HELP_PARTS.map((p, i) => `<div class="p"><b>${p}</b>${esc([a, b, c][i])}</div>`).join(""), "q:" + t.dataset.dsq]; }
  const r = (S?.dailysummary?.summary?.fail || []).find(x => x.id === t.dataset.dsl); if (!r) return null;
  const x = dsLineText(r);
  return [`<div class="t">${esc(x.title)}</div>${x.change ? `<div class="c">${esc(x.change)}</div>` : ""}${x.parts.map(p => `<div class="p">${esc(p)}</div>`).join("")}`, "l:" + r.id];
}
const dsPopTarget = e => e.target.closest?.(".dailysummary .dshelp, .dailysummary .dsfc .sqs i[data-dsl]");
document.addEventListener("click", e => {
  const t = dsPopTarget(e);
  if (t) { e.preventDefault(); e.stopPropagation(); const got = dsPopFor(t); if (!got) return;
    if (dsPop.pin && dsPop.key === got[1]) return dsPopHide(); return dsPopShow(t, got[0], got[1], true); }
  if (dsPop.el && !dsPop.el.hidden && !dsPop.el.contains(e.target)) dsPopHide();
}, true);
document.addEventListener("mouseover", e => {
  if (dsPop.pin || !matchMedia("(hover:hover)").matches) return;
  const t = dsPopTarget(e); if (!t) return; const got = dsPopFor(t); if (got) dsPopShow(t, got[0], got[1], false);
});
document.addEventListener("mouseout", e => { if (!dsPop.pin && dsPopTarget(e) && !dsPopTarget({target: e.relatedTarget || document.body})) dsPopHide(); });
document.addEventListener("keydown", e => {
  if (e.key === "Escape" && dsPop.el && !dsPop.el.hidden) return dsPopHide();
  const t = (e.key === "Enter" || e.key === " ") && dsPopTarget(e);
  if (t && t.dataset.dsl) { e.preventDefault(); const got = dsPopFor(t); if (got) dsPopShow(t, got[0], got[1], true); }
});

// The phone Dashboard's tile: "Pulse: N tripped"; a tap opens the Pulse tab, when the toolbar has it.
PH_DASH_OWN.push("dailysummary");
Object.defineProperty(BAR_ITEMS, "dailysummary", {value: "Pulse"});   // its name; not enumerable, so the bar, which cannot draw it, never offers it
ADD_ICON.dailysummary = PANE_ICON.dailysummary;
// asked for by naming the component, so it joins an arranged Dashboard once, at the top; taking it out sticks
try {
  const mine = JSON.parse(localStorage.getItem("phonedash"));
  if (Array.isArray(mine) && !localStorage.getItem("phonedashdailysummary")) {
    localStorage.setItem("phonedashdailysummary", "1");
    if (!mine.some(t => t?.k === "dailysummary")) phDashSave([{k: "dailysummary", w: 1}, ...mine]);
  }
} catch (e) {}
const dsDashOwn = phDashOwn;
phDashOwn = k => k !== "dailysummary" ? dsDashOwn(k) : (s => !s ? `<div class="dval" style="color:var(--mute);font-weight:400;font-size:1em">No summary yet</div>`
  : `<div class="dval"${s.tripped ? ' style="color:var(--red)"' : ""}>${s.tripped} tripped</div>`)(S?.dailysummary?.summary);
document.addEventListener("click", e => {
  if (phDashEdit || !e.target.closest('#phone .ph-dash .dtile[data-k="dailysummary"]') || !phToolbar().includes("dailysummary")) return;
  localStorage.setItem("phonetab", "dailysummary"); $("#phone .ph-body").scrollTop = 0; phoneDraw();
});
