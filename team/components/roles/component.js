// The Roles pane (team/role-optionals.py): the optional rules each role may have switched on, a tab for every role and one for the rules every
// role shares. Each rule shows what switching it on does, its whole text as the agent reads it (or, minimised, one row:
// its line and id), and its switch, which takes effect at once. A rule is on, off, or not chosen yet (one new
// in its optionals file after an update): a rule not chosen shows Off and On side by side in amber, and each role's tab
// and the pane's own tab in the pane bar count those not chosen. A rule whose copy in the local file differs from its optionals file is marked stale; a strip
// over the tabs names every live agent that has not read a change since, with a send button, the message box's paper plane, that tells each, once.
// The data is S.roles, from component.py, read with the page's state.
// how many rules are not chosen yet, over every role
const rolesUnchosen = () => (S?.roles?.roles || []).reduce((n, r) => n + (r.unchosen || 0), 0);
Object.defineProperty(PANE_TYPES, "roles", {get: () => rolesUnchosen() ? `Roles (${rolesUnchosen()})` : "Roles", enumerable: true});
(PANE_GROUPS.find(([g]) => g === "Work") || PANE_GROUPS[0])[1].push(["roles", "The optional rules each role can have switched on"]);
PANE_ICON.roles = `<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"><rect x="2" y="3" width="12" height="3.5" rx="1.75"/><circle cx="12.25" cy="4.75" r="1"/><rect x="2" y="9.5" width="12" height="3.5" rx="1.75"/><circle cx="3.75" cy="11.25" r="1"/></svg>`;

const rolesTab = () => localStorage.getItem("roles:tab") || "shared";
// A rule not chosen shows its whole text; a chosen one is one row, its line and id. rolesFlip holds the rules opened
// or closed against that by their chevron, until the tab changes or the rule is switched.
const rolesFlip = new Set();
// A rule's text as the card shows it: the lines an editor wrapped joined into one, so a paragraph runs the card's whole
// width, and no blank line under a heading. A list item, a heading, a table row, a code block and a rule's closing
// "Replaces:" line keep their own lines.
function rolesText(text) {
  const out = []; let code = false;
  for (const line of String(text).split("\n")) {
    const fence = /^\s*```/.test(line), prev = out.length ? out[out.length - 1] : "";
    if (fence) code = !code;
    const joins = !code && !fence && line.trim() && prev.trim() && !/^\s*```/.test(prev) && !/^#/.test(prev) && !/^\s*\|/.test(prev)
      && !/^\s*([-*]\s|\d+\.\s|#|\||Replaces:)/.test(line);
    if (joins) out[out.length - 1] = prev.replace(/\s+$/, "") + " " + line.trim();
    else out.push(line);
  }
  return out.join("\n").replace(/^(#{1,6} [^\n]*)\n\n+/gm, "$1\n");
}
let rolesBusy = "", rolesSaid = "";
// a count of rules not chosen, as the page draws its other counts (.unseen): in the role's colour, matched by the
// role's name; the page's unread blue where there is no role (Shared)
const rlCount = (n, name = "") => { const c = roleList().find(r => String(r.name).toLowerCase() === String(name).toLowerCase())?.colour;
  return `<span class="unseen rlcount" style="--c:${c ? esc(c) : "#2f81f7"}">${n}</span>`; };
function rolesHtml(big) {
  const d = S?.roles, all = d?.roles || [];
  const head = `<div class="thead"><span>Roles</span>${maxButton(big)}</div>`;
  if (!all.length) return `<div class="teamlog pgcanvas roles" data-name="~roles">${head}<div class="blank">${esc(d?.error || "Reading the roles…")}</div></div>`;
  const r = all.find(x => x.role === rolesTab()) || all[0];
  const tabs = `<span class="seg rltabs">${all.map(x => {
    const on = x.optionals.filter(o => o.on).length;
    const un = x.unchosen || 0;
    return `<b data-roletab="${esc(x.role)}" class="${x.role === r.role ? "on" : ""}" title="${x.optionals.length} optional rule${x.optionals.length === 1 ? "" : "s"}, ${on} on${un ? `, ${un} not chosen` : ""}">${esc(x.name)}${on ? ` <i>${on}</i>` : ""}${un ? ` ${rlCount(un, x.name)}` : ""}</b>`;
  }).join("")}</span>`;
  const who = r.role === "shared" ? "every role" : r.name.toLowerCase();
  // everyone with a change unread, over every tab, and one send button that tells them all
  const behind = [...new Set(all.flatMap(x => x.unread || []))];
  const unread = behind.length ? `<div class="rlunread"><span>Not yet read by ${esc(behind.map(shown).join(", "))}.</span>
    <b class="rltell" data-roletell title="Tell them: one message each, naming the files to read again"><svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round" stroke-linecap="round" style="transform:translateX(-2px) rotate(45deg)" aria-hidden="true"><path d="M2.5 11.2 21 3.5l-7.7 18.5-2.6-7.9z"/><path d="M10.7 14.1 21 3.5"/></svg></b></div>` : "";
  const rows = r.optionals.map(o => {
    const k = r.role + ":" + o.id, busy = rolesBusy === k;
    const unset = o.state === "unset", min = unset === rolesFlip.has(k);
    const control = unset
      ? `<span class="rlpick${busy ? " busy" : ""}" title="Not chosen yet: switch it off or on"><b data-roleopt="${esc(o.id)}" data-want="off">Off</b><b data-roleopt="${esc(o.id)}" data-want="on">On</b></span>`
      : `<b class="rlswitch${o.on ? " on" : ""}${busy ? " busy" : ""}" data-roleopt="${esc(o.id)}" data-want="${o.on ? "off" : "on"}" role="switch" aria-checked="${o.on}" title="${o.on ? "On: click to switch it off" : "Off: click to switch it on"}"><i></i></b>`;
    return `<div class="pgsect rlrow${o.on ? " on" : ""}${unset ? " unset" : ""}">
      <div class="rltop">${control}
        <span class="rlline">${esc(o.line)}</span>
        ${unset ? `<span class="rlnew">not chosen</span>` : ""}
        ${o.stale ? `<span class="rlstale" title="The copy in ${esc(r.local)} differs from the optionals file: switching it off and on, or team/role-optionals.py refresh, copies it again">stale</span>` : ""}
        ${o.recommended ? `<span class="rlrec" title="On the recommended list (CLAUDE.recommended.md): team/role-optionals.py recommend switches it on">recommended</span>` : ""}
        <span class="rlid" title="The rule's id, as role-optionals and the local file name it">${esc(o.id)}</span>
        <b class="rlmore" data-rolemore="${esc(k)}" title="${min ? "Show the whole rule" : "Fold the rule to one row"}"><svg viewBox="0 0 12 12" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${min ? "M3 4.5l3 3 3-3" : "M3 7.5l3-3 3 3"}"/></svg></b></div>
      ${min ? "" : `<div class="rltext">${md(rolesText(o.text))}</div>`}</div>`;
  }).join("") || `<div class="blank">No optional rules for ${esc(who)} yet. An agent adds one with <code>team/role-optionals.py add</code>.</div>`;
  const gone = (r.gone || []).map(id => `<div class="pgsect rlrow on"><div class="rltop"><b class="rlswitch on" data-roleopt="${esc(id)}" data-want="off" title="Switch it off"><i></i></b>
    <span class="rlline"><code>${esc(id)}</code> is on, but its optionals file no longer has it</span></div></div>`).join("");
  const foot = `<div class="rlfoot">Switched on, a rule is copied into <code>${esc(r.local)}</code>, which ${r.role === "shared" ? "every agent reads" : "each of the role's agents reads"}; nothing else there changes.${rolesSaid ? ` <span>${esc(rolesSaid)}</span>` : ""}</div>`;
  return `<div class="teamlog pgcanvas roles" data-name="~roles">${head}${unread}<div class="rlbar">${tabs}</div><div class="daylog rlbody">${rows}${gone}${foot}</div></div>`;
}
async function rolesPost(body) {
  const r = await fetch("/api/roles", {method: "POST", headers: {"Content-Type": "application/json", "X-Team-Say": "1"}, body: JSON.stringify(body)}).catch(() => null);
  const text = r ? await r.text() : "the page did not answer";
  if (!r || !r.ok) return {error: text.trim()};
  try { return JSON.parse(text); } catch (e) { return {}; }
}
document.addEventListener("click", async e => {
  const tab = e.target.closest?.("[data-roletab]"), sw = e.target.closest?.("[data-roleopt]"), more = e.target.closest?.("[data-rolemore]"), tell = e.target.closest?.("[data-roletell]");
  if (!tab && !sw && !more && !tell) return;
  e.preventDefault();
  if (tab) { localStorage.setItem("roles:tab", tab.dataset.roletab); rolesSaid = ""; rolesFlip.clear(); return draw(); }
  if (more) {
    const k = more.dataset.rolemore;
    rolesFlip.has(k) ? rolesFlip.delete(k) : rolesFlip.add(k);
    return draw();
  }
  if (rolesBusy) return;
  const role = (S.roles.roles.find(x => x.role === rolesTab()) || S.roles.roles[0]).role;
  if (tell) {
    rolesBusy = "tell"; tell.classList.add("busy");
    const got = await rolesPost({do: "tell"});
    rolesBusy = ""; rolesSaid = got.error ? "Not told: " + got.error : got.told?.length ? "Told " + got.told.map(shown).join(", ") + "." : "Nobody could be told: none is in a pane.";
  } else {
    rolesBusy = role + ":" + sw.dataset.roleopt; rolesFlip.delete(rolesBusy); draw();   // chosen, it folds to its row
    const got = await rolesPost({do: sw.dataset.want === "on" ? "on" : "off", role, id: sw.dataset.roleopt});
    rolesBusy = ""; rolesSaid = got.error ? "Not changed: " + got.error : "";
  }
  draw(); load();
});
COMPONENT_PANES.roles = {...COMPONENT_PANES.roles, html: big => rolesHtml(big),
  dot: () => rolesUnchosen() ? `<i class="rldot" title="${rolesUnchosen()} rules not chosen yet"></i>` : ""};
