// The Lanes pane: the team's lanes of work side by side, built to show every lane at once in a pane of about 850 by 870.
// Columns share the pane's width (170px at the least, scrolling sideways only past that), highest priority on the left;
// each lane has its colour on its top and bottom edges (wlColour), and the Next and Later fallbacks a dashed outline. Any lane folds to a narrow rail
// with its name on its side by the < in its head and opens again by the > on the rail (a lane with no tickets starts
// folded; a folded lane opens by itself when one of its tickets becomes active). Each lane's head is four short rows: icon, name, a three-bar priority mark, the settings pencil and the <; where its tickets come from (an epic as a key chip marked EPIC, a list, or a
// fallback); its developers (an empty circle for none, one person for one, two for several; "All developers" on a lane
// any free developer takes from, Next, Later and every high lane) with the minimum and
// maximum and its state as a pill; and a progress bar of done and in hand, with the pipeline's stages counted under it. Under that, in time order: Done (merged, not
// yet live: a ticket leaves its lane once it is live in production, and one marked not live says what it waits for) folded to one
// line until opened, Doing as small cards (who has it, the stage it is at as a row of the six stages' drawings, and for how long), and Due
// in a sunken well: the next three tickets as raised cards with two lines of title, then "Then N" and the rest as
// striped one-line rows whose titles lead and keys are quiet. Every due ticket shows its issue type, when it has one, as
// a colour and a shape (bug, story, task; the legend is in the pane's header) and how long it has been in the queue; the
// next ticket is marked, and each blocked one (parked, waiting on the owner, after another ticket) gives
// its reason in amber; Due's "N blocked", under a no-entry sign, shows only those while it is pressed. Doing and Due
// fold to their headings, as Done and Released do. The pane sits on a tinted ground with each real lane raised on it. Under its
// head, a lane scrolls as one, fading at the edge it runs on past, with a button there to jump to its top or bottom. A lane's settings open from its pencil as a small popover, each
// setting saved as it is changed, and close on a click outside it. A row's tools show on hover or keyboard focus and the reasons asked for open as popovers;
// a ticket is dragged by its row or card to a new place or another lane; typing or pasting a ticket's id into the line at
// the top of Due adds it (one a line; words after the id are its title). The page's lock is for arranging its panes, so
// none of this waits on it. On a phone the
// Lanes tab stacks one card per lane: its head, what is in hand, what is next and what is stuck, opening to its Due.
// The data is S.worklanes, from component.py, read with the page's state; every change is one `work-queue.py lane` command.
PANE_TYPES.worklanes = "Lanes";
(PANE_GROUPS.find(([g]) => g === "Work") || PANE_GROUPS[0])[1].push(["worklanes", "The lanes of work, what is done, doing and due in each"]);
PANE_ICON.worklanes = `<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"><rect x="1.5" y="2" width="3.6" height="12" rx="1"/><rect x="6.2" y="2" width="3.6" height="9" rx="1"/><rect x="10.9" y="2" width="3.6" height="6" rx="1"/></svg>`;
PH_TABS.push(["lanes", "Lanes"]);
PH_TAB_TIP.lanes = "Each lane of work: what is in hand, what is next and what is stuck";
PH_ICON.lanes ??= `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="2.5" y="3" width="5.4" height="18" rx="1.5"/><rect x="9.3" y="3" width="5.4" height="13.5" rx="1.5"/><rect x="16.1" y="3" width="5.4" height="9" rx="1.5"/></svg>`;
// the drawings the lanes need that the page's set lacks, in its own line style
for (const [k, d] of Object.entries({
  clock: '<circle cx="8" cy="8" r="6"/><path d="M8 4.5V8l2.3 1.5"/>',
  link: '<path d="M6.5 9.5l3-3M5 7.5L3.8 8.7a2.3 2.3 0 003.3 3.3L8.3 11M11 8.5l1.2-1.2a2.3 2.3 0 00-3.3-3.3L7.7 5"/>',
  sparkle: '<path d="M8 2v3M8 11v3M2 8h3M11 8h3M4 4l1.8 1.8M10.2 10.2L12 12M12 4l-1.8 1.8M5.8 10.2L4 12"/>',
  list: '<path d="M5.5 4h8M5.5 8h8M5.5 12h8"/><circle cx="2.6" cy="4" r=".6"/><circle cx="2.6" cy="8" r=".6"/><circle cx="2.6" cy="12" r=".6"/>',
  up: '<path d="M4 10l4-4 4 4"/>',
  grip: '<circle cx="6" cy="4" r=".9"/><circle cx="10" cy="4" r=".9"/><circle cx="6" cy="8" r=".9"/><circle cx="10" cy="8" r=".9"/><circle cx="6" cy="12" r=".9"/><circle cx="10" cy="12" r=".9"/>',
  ring: '<circle cx="8" cy="8" r="5.5"/>',
  nextarrow: '<path d="M5 3.5l6 4.5-6 4.5z" fill="currentColor" stroke="none"/>',
  car: '<path d="M2.5 10.5V8.3l1.5-3.2a1 1 0 0 1 .9-.6h6.2a1 1 0 0 1 .9.6l1.5 3.2v2.2M2.5 8.3h11M2.5 10.5h1.3M6.2 10.5h3.6M12.2 10.5h1.3"/><circle cx="5" cy="10.8" r="1.2"/><circle cx="11" cy="10.8" r="1.2"/>',
})) MENU_ICON[k] ??= `<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round">${d}</svg>`;

const wlFold = new Set();     // lanes whose Done is open
const wlRelFold = new Set();  // lanes whose Released is open
const wlBlkOnly = new Set();  // lanes whose Due shows only its blocked tickets
const wlShut = new Set();     // "lane\tDoing" or "lane\tDue": that section folded to its heading
const wlStage = new Map();    // lane -> the pipeline stage its Doing is narrowed to
// lanes folded to a narrow rail ("shut") or held open ("open"), by the < in a lane's head and the > on its rail, kept in
// this browser; a lane with no choice made is a rail while it has no tickets
const wlRails = (() => { try { return JSON.parse(localStorage.getItem("wlRails") || "{}") || {}; } catch { return {}; } })();
const wlIsRail = (l, p) => wlRails[l.name] === "shut" || (wlRails[l.name] !== "open" && !p.items.length);
// a lane folded by hand opens by itself when one of its tickets becomes active: the tickets each folded lane last showed
// in Doing are kept with it, and a ticket in Doing that is not among them clears the fold
const wlRailSeen = (() => { try { return JSON.parse(localStorage.getItem("wlRailSeen") || "{}") || {}; } catch { return {}; } })();
const wlRailSave = () => { try { localStorage.setItem("wlRails", JSON.stringify(wlRails)); localStorage.setItem("wlRailSeen", JSON.stringify(wlRailSeen)); } catch {} };
function wlRailWake(l, p) {
  if (wlRails[l.name] !== "shut") return;
  const seen = wlRailSeen[l.name], now = p.doing.map(i => i.key);
  if (seen && now.some(k => !seen.includes(k))) { delete wlRails[l.name]; delete wlRailSeen[l.name]; }
  else if (String(seen) !== String(now)) wlRailSeen[l.name] = now;
  else return;
  wlRailSave();
}
const WL_CHEV = Object.fromEntries(Object.entries({left: "M10 3.5 5.5 8l4.5 4.5", right: "M6 3.5 10.5 8 6 12.5"}).map(([k, d]) =>
  [k, `<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="${d}"/></svg>`]));
const wlPhOpen = new Set();   // lanes opened on the phone
const wlAdding = {};          // lane -> the ticket keys being added to it, shown while the queue takes them
let wlDropAsk = "";          // the lane whose Remove is being confirmed in its settings
let wlPop = null;             // the popover open: {kind: "edit"|"new"|"hold"|"wait-owner", lane, key}
const wlDraft = {};           // what has been typed in the popover and the add lines, by field, kept across redraws
let wlBusy = false, wlDone = null, wlSaid = "", wlDrag = null;   // wlDone: the change being made, as a promise
const wlLanes = () => S?.worklanes?.lanes || [];
const wlAgo = t => { if (!t) return ""; const m = Math.max(0, Math.round((Date.now() / 1000 - t) / 60));
  return m < 60 ? `${m}m` : m < 1440 ? `${Math.floor(m / 60)}h` : `${Math.floor(m / 1440)}d`; };
const wlDay = t => t ? new Date(t * 1000).toLocaleDateString("en-GB", {day: "numeric", month: "short"}) : "";
const wlUrl = (d, k) => d.site ? `${d.site}/browse/${encodeURIComponent(k)}` : "";
// a ticket's key, plain: a click on its card opens the Work pane's ticket card
// A ticket is named by its ledger number when the ledger was read (AGENT_TICKET_LOOKUP_CMD), its queue key on hover.
const wlRef = k => { for (const l of wlLanes()) { const i = [...l.items || [], ...l.released || []].find(x => x.key === k); if (i) return i.ref || ""; } return ""; };
const wlName = k => { const r = wlRef(k); return r ? "#" + r : k; };
const wlKey = (d, k) => `<span class="wlkey" title="${esc(k)}">${esc(wlName(k))}</span>`;
// A lane's icon: one of the page's own subject icons, or one of these drawn for lanes in the same style (16 by 16, a
// 1.4 stroke): communication, IT, people and the like. The page's control icons (close, arrows, play, ...) are not offered.
const WL_ICON = Object.fromEntries(Object.entries({
  mail: '<rect x="1.5" y="3.5" width="13" height="9" rx="1.5"/><path d="M2 4.5 8 9l6-4.5"/>',
  ticket: '<path d="M1.5 4h13v2.4a1.6 1.6 0 0 0 0 3.2V12h-13V9.6a1.6 1.6 0 0 0 0-3.2z"/><path d="M10.5 4.5v1.2M10.5 7.4v1.2M10.5 10.3v1.2"/>',
  inbox: '<path d="M1.5 9.5 3.5 3h9l2 6.5v3.5h-13zM1.5 9.5h4l1 1.5h3l1-1.5h4"/>',
  send: '<path d="M14 2 7 9M14 2l-4.5 12L7 9 2 6.5z"/>',
  phone: '<rect x="4.5" y="1.5" width="7" height="13" rx="1.5"/><path d="M7 12h2"/>',
  megaphone: '<path d="M2.5 6.5v3h2l5 3v-9l-5 3zM12 6a2.5 2.5 0 0 1 0 4M5 9.5l1 4h1.5"/>',
  broadcast: '<circle cx="8" cy="8" r="1.3"/><path d="M5.2 5.2a4 4 0 0 0 0 5.6M10.8 5.2a4 4 0 0 1 0 5.6M3 3a7 7 0 0 0 0 10M13 3a7 7 0 0 1 0 10"/>',
  server: '<rect x="2" y="2" width="12" height="5" rx="1"/><rect x="2" y="9" width="12" height="5" rx="1"/><path d="M4.5 4.5h.01M4.5 11.5h.01M8 4.5h3.5M8 11.5h3.5"/>',
  database: '<ellipse cx="8" cy="3.5" rx="5" ry="2"/><path d="M3 3.5v9c0 1.1 2.2 2 5 2s5-.9 5-2v-9M3 8c0 1.1 2.2 2 5 2s5-.9 5-2"/>',
  cloud: '<path d="M4.5 12.5h7a3 3 0 0 0 .3-6 4 4 0 0 0-7.6-1A3.3 3.3 0 0 0 4.5 12.5z"/>',
  laptop: '<rect x="3" y="3" width="10" height="7" rx="1"/><path d="M1.5 12.5h13"/>',
  terminal: '<rect x="1.5" y="2.5" width="13" height="11" rx="1.5"/><path d="M4.5 6l2 2-2 2M8 10.5h3.5"/>',
  cpu: '<rect x="4" y="4" width="8" height="8" rx="1"/><rect x="6.5" y="6.5" width="3" height="3"/><path d="M6 1.5V4M10 1.5V4M6 12v2.5M10 12v2.5M1.5 6H4M1.5 10H4M12 6h2.5M12 10h2.5"/>',
  wifi: '<path d="M1.5 6a9.5 9.5 0 0 1 13 0M3.8 8.6a6.2 6.2 0 0 1 8.4 0M6 11.2a3 3 0 0 1 4 0"/><circle cx="8" cy="13.3" r=".6"/>',
  globe: '<circle cx="8" cy="8" r="6.5"/><path d="M1.5 8h13M8 1.5c1.8 1.8 2.7 4 2.7 6.5S9.8 12.7 8 14.5C6.2 12.7 5.3 10.5 5.3 8S6.2 3.3 8 1.5z"/>',
  shield: '<path d="M8 1.5 13 3.5v4c0 3.2-2.1 5.6-5 7-2.9-1.4-5-3.8-5-7v-4z"/>',
  lock: '<rect x="3" y="7" width="10" height="7" rx="1.5"/><path d="M5.5 7V5a2.5 2.5 0 0 1 5 0v2"/>',
  wrench: '<path d="M10 2a3.5 3.5 0 0 0-3.2 4.8L2 11.6 4.4 14l4.8-4.8A3.5 3.5 0 0 0 14 6l-2 2-2-.5-.5-2 2-2A3.5 3.5 0 0 0 10 2z"/>',
  gear: '<circle cx="8" cy="8" r="2.2"/><path d="M8 1.5v2M8 12.5v2M1.5 8h2M12.5 8h2M3.4 3.4l1.4 1.4M11.2 11.2l1.4 1.4M3.4 12.6l1.4-1.4M11.2 4.8l1.4-1.4"/>',
  adduser: '<circle cx="6.5" cy="5.5" r="2.7"/><path d="M1.5 14a5 5 0 0 1 10 0M12.5 4v4M10.5 6h4"/>',
  badge: '<rect x="1.5" y="3" width="13" height="10" rx="1.5"/><circle cx="5.5" cy="7.3" r="1.5"/><path d="M3.3 11a2.3 2.3 0 0 1 4.4 0M9.5 6.5h3M9.5 9h3"/>',
  heart: '<path d="M8 13.5S2 10 2 6a3 3 0 0 1 6-1 3 3 0 0 1 6 1c0 4-6 7.5-6 7.5z"/>',
  building: '<rect x="3" y="1.5" width="10" height="13" rx="1"/><path d="M6 4.5h1M9 4.5h1M6 7.5h1M9 7.5h1M6 10.5h1M9 10.5h1M7 14.5v-2h2v2"/>',
  school: '<path d="M1 6l7-3.5L15 6 8 9.5zM4 7.5v3.5c1 1 2.5 1.5 4 1.5s3-.5 4-1.5V7.5M14 6.5v4"/>',
  book: '<path d="M2 3a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v11a1.5 1.5 0 0 0-1.5-1.5H2zM14 3a1 1 0 0 0-1-1H9a1 1 0 0 0-1 1v11a1.5 1.5 0 0 1 1.5-1.5H14z"/>',
  pound: '<path d="M11 3.5A2.8 2.8 0 0 0 6 5.3v7.2M4 12.5h8.5M4 8.5h5"/>',
  box: '<path d="M2 5 8 2l6 3v6l-6 3-6-3zM2 5l6 3 6-3M8 8v6"/>',
  idea: '<path d="M6 12.5h4M6.5 14.5h3M5.5 10.5c-1.5-1-2.5-2.6-2.5-4.3a5 5 0 0 1 10 0c0 1.7-1 3.3-2.5 4.3z"/>',
  target: '<circle cx="8" cy="8" r="6.5"/><circle cx="8" cy="8" r="3.5"/><circle cx="8" cy="8" r=".8"/>',
}).map(([k, d]) => [k, `<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round">${d}</svg>`]));
const WL_PAGE_ICONS = ["star", "flag", "bell", "calendar", "chart", "code", "bug", "team", "owner", "said", "auto", "present"];
const WL_ICONS = [...WL_PAGE_ICONS.filter(k => MENU_ICON[k]), ...Object.keys(WL_ICON)];
const wlIconSvg = k => WL_ICON[k] || MENU_ICON[k];
const wlIcon = l => wlIconSvg(l.icon) ? `<i class="wlico">${wlIconSvg(l.icon)}</i>` : `<i class="wlini">${esc((l.name || "?")[0])}</i>`;
const WL_NOENTRY = '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"><circle cx="8" cy="8" r="6.3"/><path d="M4.8 8h6.4"/></svg>';
const wlFb = l => !!(l.standin || l.fallback);
// A lane's colour, chosen in its settings (the queue gives each a default; "none" is cleared): its top and bottom edges,
// and a ticket of it shows it on its left and right edges wherever else the page shows the ticket (wlTicketColour)
// in its line (solid unless set: dashed, dotted or double, so a lane's edge is told from an agent's solid line)
const WL_COLOURS = {amber: "var(--amber)", teal: "#14b8a6", violet: "#8b5cf6", rose: "#f43f5e", blue: "#3b82f6",
  green: "var(--green)", orange: "#f97316", slate: "#64748b"};
const WL_LINES = ["solid", "dashed", "dotted", "double"];
const wlColour = l => WL_COLOURS[l?.colour] || "";
const wlLine = l => WL_LINES.includes(l?.line) ? l.line : "solid";
const wlLineVars = s => `--ls:${s};--lw:${s === "double" ? 5 : 3}px`;   // a double line needs the room for its two
const wlColourStyle = l => wlColour(l) ? ` data-lc style="--wlprio:${wlColour(l)};${wlLineVars(wlLine(l))}"` : "";
// whether an item is the ticket a thread or a Work row names: by its id, or its number in the ledger ("#12")
const wlIs = (i, key) => i.key === key || !!i.ref && "#" + String(i.ref).replace(/^#/, "") === key;
window.wlTicketOpen = key => wlLanes().some(l => (l.items || []).some(i => wlIs(i, key) && i.state !== "done"));   // a thread is not closed while it is
window.wlTicketDoing = key => wlLanes().some(l => (l.items || []).some(i => wlIs(i, key) && i.state === "doing"));   // a ticket being worked on: its thread is listed whoever spoke in it
const wlLaneOf = key => wlLanes().find(x => [...x.items || [], ...x.released || []].some(i => wlIs(i, key)));   // released ones keep their lane's colour
window.wlTicketColour = key => { const l = wlLaneOf(key); return l ? wlColour(l) : ""; };
window.wlTicketLine = key => wlLineVars(wlLine(wlLaneOf(key)));
const wlEditable = l => !l.standin;
const wlSettable = l => !l.standin;   // its settings (the pencil), Next and Later's too: open whether the page is locked or not
const wlRole = r => (r || "delivery-lead").replace(/-/g, " ");   // a role as its document is named, in words
const wlBtn = (wl, label, icon, extra = "") => `<button type="button" class="wlib" data-wl="${wl}" aria-label="${esc(label)}" title="${esc(label)}"${extra}>${icon}</button>`;
const wlPrio = p => `<span class="wlprio wlpr-${esc(p)}" title="${esc(p)} priority" aria-label="${esc(p)} priority" role="img"><i></i><i></i><i></i></span>`;
// A ticket's Jira issue type, drawn as a shape so it reads without its colour: bug, story (a bookmark), task (a tick).
const WL_TYPE = {
  bug: '<svg viewBox="0 0 12 12"><rect x="1" y="1" width="10" height="10" rx="2.5" fill="currentColor"/><circle cx="6" cy="6" r="2" fill="var(--card1)"/></svg>',
  story: '<svg viewBox="0 0 12 12"><path d="M2.5 1h7v10L6 8.4 2.5 11z" fill="currentColor"/></svg>',
  task: '<svg viewBox="0 0 12 12"><rect x="1" y="1" width="10" height="10" rx="2.5" fill="currentColor"/><path d="M3.6 6.2l1.7 1.7 3.2-3.6" fill="none" stroke="var(--card1)" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  other: '<svg viewBox="0 0 12 12"><rect x="1.5" y="1.5" width="9" height="9" rx="1.5" fill="none" stroke="currentColor" stroke-width="1.4"/></svg>',
};
const wlTy = it => { const t = (it.type || "").toLowerCase(); return t ? (WL_TYPE[t] && t !== "other" ? t : "other") : ""; };
const wlPc = it => { const t = wlTy(it); return `--pc:var(--wlty-${t || "none"})`; };
const wlGlyph = it => wlTy(it) ? `<i class="wltg" title="${esc(it.type)}">${WL_TYPE[wlTy(it)]}</i>` : "";
// how long a ticket has been in the queue: days under two weeks, weeks after, stale past four
function wlQAge(it) {
  if (!it.added) return "";
  const days = Math.max(0, Math.floor((Date.now() / 1000 - it.added) / 86400));
  return `<span class="wlqa${days > 28 ? " wlstale" : ""}" title="In the queue ${days} day${days === 1 ? "" : "s"}">${days < 14 ? days + "d" : Math.round(days / 7) + "w"}</span>`;
}
const wlLegend = () => `<span class="wllegend">${["Bug", "Story", "Task"].map(t => `<span style="--pc:var(--wlty-${t.toLowerCase()})"><i class="wltg">${WL_TYPE[t.toLowerCase()]}</i>${t}</span>`).join("")}</span>`;
// A Doing card's place among the pipeline's six stages, as the lane's strip counts them; a ticket the pipeline does not
// show yet is placed by its open step in the review queue
const WL_STAGES = [["progress", "In progress"], ["pr", "PR raised"], ["reviewed", "Reviewed"], ["tested", "Tested"], ["lead", "For your approval"], ["owner", "Ready to merge"]];
const WL_STEPS = {"building": 0, "code review": 1, "test review": 2, "testing": 2, "the lead": 3, "the owner's Approve": 4};
// each stage's slot in the colour of the role it waits on: the developer, the code reviewer, the tester, the lead, the
// owner, and the developer again for the merge
const WL_STEP_ROLE = ["dev", "review", "tester", "lead", "", "dev"];
const wlRoleColour = r => r ? stageInk(r, S?.agents?.find(a => a.role === r && a.colour)?.colour || "var(--wldev)") : "var(--ownerbg)";
// A lane's tickets in flight, from the Work pane's pipeline: {key: its ticket there}
const wlPipe = p => { const keys = new Set(p.items.map(i => i.key));
  return Object.fromEntries(((typeof ppData === "function" && ppData()?.tickets) || []).filter(t => keys.has(t.id || t.ref)).map(t => [t.id || t.ref, t])); };
// The Work pane's strip of stages for one lane: each stage's drawing and how many of the lane's tickets are at it, in
// the colour of the role it waits on as on the cards, the owner's own stage amber when any wait there; a click narrows Doing to that stage, and again shows every stage
function wlStrip(l, pipe) {
  const stages = (typeof ppData === "function" && ppData()?.stages) || [], at = wlStage.get(l.name), ts = Object.values(pipe);
  if (!stages.length) return "";
  return `<div class="wlstg">${stages.map((s, k) => { const n = ts.filter(t => t.stage === s.key).length;
    return `<button type="button" class="wlsc${n ? "" : " z"}${s.queue && n ? " you" : ""}${at === s.key ? " on" : ""}" style="--sc:${esc(wlRoleColour(WL_STEP_ROLE[k] ?? "dev"))}" data-wl="stage" data-lane="${esc(l.name)}" data-stage="${esc(s.key)}" title="${esc(`${s.name}: ${n}${s.note ? ` · ${s.note}` : ""}${at === s.key ? " · click to show every stage" : n ? " · click to show only these" : ""}`)}">${STAGE_ICON[s.key] || ""}<b>${n}</b></button>`; }).join("")}</div>`;
}
const WL_STEP_WORD = {"the lead": "with the lead", "the owner's Approve": "your Approve"};

// A ticket that cannot start: its icon and the reason, or null.
function wlBlock(it) {
  const s = it.state || "";
  if (s.startsWith("held: ")) return {icon: MENU_ICON.car, why: "Parked: " + s.slice(6)};
  if (s.startsWith("waiting on the owner")) return {icon: MENU_ICON.clock, why: "Waits on you" + (s.includes(":") ? ": " + s.split(":").slice(1).join(":").trim() : "")};
  if (s.startsWith("after ")) return {icon: MENU_ICON.link, why: "After " + wlName(s.slice(6))};
  if (s === "not in the ledger") return {icon: MENU_ICON.close, why: "Not in the ledger: raise it, or take it out of the lane"};
  return null;
}
function wlParts(l) {
  const items = l.items || [];
  const done = items.filter(i => i.state === "done").sort((a, b) => (b.done_at || 0) - (a.done_at || 0));
  const doing = items.filter(i => i.state === "doing"), due = items.filter(i => i.state !== "done" && i.state !== "doing");
  return {items, done, doing, due, next: due.find(i => i.state === "ready"), people: l.agents || []};   // those assigned to the lane, not whoever happens to hold one of its tickets
}
function wlPill(l) {
  if (wlFb(l)) return `<span class="wlpill">fallback</span>`;
  if (l.state === "flowing") return `<span class="wlpill wlgo"><i></i>Flowing</span>`;
  if (l.state === "below its minimum") return `<span class="wlpill wlwarn"><i></i>Below min</span>`;
  if (l.state === "idle") return `<span class="wlpill" title="Developers on it and a ticket ready, but nothing in it started">Idle</span>`;
  if (l.state === "starved") return `<span class="wlpill wlwarn"><i></i>Starved</span>`;
  if (l.state === "finished") return `<span class="wlpill">Finished</span>`;
  return "";
}
// the lane's staffing limits as a range of developers: "1" (min and max the same), "1+" (a minimum), "≤2" (a maximum),
// "1–3" (both); null with neither
function wlLim(l) {
  const lo = l.min, hi = l.max, dev = n => `${n} developer${n === 1 ? "" : "s"}`;
  if (lo == null && hi == null) return null;
  if (lo != null && hi != null) return lo === hi ? {txt: `${lo}`, why: `Exactly ${dev(lo)}`} : {txt: `${lo}–${hi}`, why: `At least ${lo}, at most ${dev(hi)}`};
  return lo != null ? {txt: `${lo}+`, why: `At least ${dev(lo)}`} : {txt: `≤${hi}`, why: `At most ${dev(hi)}`};
}
function wlHead(d, l, p, cls = "wllh", strip = "") {
  const ed = wlSettable(l), lim = wlLim(l);
  const who = l.anyone || p.people.length > 1 ? MENU_ICON.team : p.people.length ? MENU_ICON.owner : MENU_ICON.ring;
  const names = p.people.map(shown).join(", "), all = l.anyone ? "All developers" : "";
  const src = wlFb(l) ? `<span class="wlsrc">${MENU_ICON.list}fallback · today's ${esc(l.name)} list</span>` : `<span class="wlsrc">${MENU_ICON.list}list</span>`;
  const tot = l.total || p.items.length, dn = l.done ?? p.done.length, dg = p.doing.length;   // done counts those released
  return `<div class="${cls}">
    <div class="wlr1"${cls === "wllh" && ed && !wlFb(l) ? ` draggable="true" data-lanedrag="${esc(l.name)}" title="Drag to move ${esc(l.name)} among the ${esc(l.priority)} priority lanes"` : ""}>${wlIcon(l)}<span class="wlnm" title="${esc(l.name)}">${esc(l.name)}</span>${wlPrio(l.priority)}${ed ? wlBtn("edit", `${l.name} settings`, MENU_ICON.pencil, ` data-lane="${esc(l.name)}"`) : ""}${wlBtn("rail", `Fold ${l.name} to its rail`, WL_CHEV.left, ` data-lane="${esc(l.name)}"`)}</div>
    <div class="wlr2">${src}</div>
    <div class="wlr3"><span class="wlwho" title="${esc((all ? `Any free developer takes its tickets${names ? `; assigned: ${names}` : ""}` : names || "Nobody on this lane") + " · lead: " + wlRole(l.lead))}">${who}${all || names ? `<span class="wlnames">${esc([all, names].filter(Boolean).join(" · "))}</span>` : `<span class="wlnobody">nobody</span>`}${lim ? `<span class="wllim${l.state === "below its minimum" ? " wlshort" : ""}" title="${esc(lim.why)}">${esc(lim.txt)}</span>` : ""}</span>${wlPill(l)}</div>
    <div class="wlprog" title="${dn} done, ${dg} in hand, of ${tot}"><span class="wltr"><i class="wld" style="width:${tot ? dn / tot * 100 : 0}%"></i><i class="wlg" style="width:${tot ? dg / tot * 100 : 0}%"></i></span>${dn}/${tot}</div>${strip}
  </div>`;
}
// a developer as the page draws people: their portrait, else their initial, ringed in their role's colour
function wlAv(name) {
  if (!name) return `<span class="wlav wlnone" title="Nobody holds this ticket">?</span>`;
  const a = S?.agents?.find(x => x.name === name) || S?.bench?.find(x => x.name === name) || {};
  return `<span class="wlav" style="--c:${esc(a.colour || "var(--wldev)")}" title="${esc(shown(name))}">${a.portrait ? `<img src="${esc(a.portrait)}" alt="" loading="lazy">` : esc(shown(name)[0] || "?")}</span>`;
}
// the Now view's face for an agent on no ticket: the page's rounded square, as in Pipelines, and a benched one's greyed
// with its role colour kept, as Combined shows it; the round face where the agent is not known
const wlNowFace = (name, off = false) => { const a = name && (S?.agents?.find(x => x.name === name) || S?.bench?.find(x => x.name === name)); return a ? face(a, "", off ? " benched" : "") : wlAv(name); };
// a ticket's stages (the Work pane's pipeline, else the lanes' own), and the one it is at
function wlStageAt(it, stage) {
  const stages = (typeof ppData === "function" && ppData()?.stages?.length) ? ppData().stages.map(s => [s.key, s.name]) : WL_STAGES;
  const si = stages.findIndex(([k]) => k === stage);
  return {stages, si, at: si >= 0 ? si : WL_STEPS[it.step || "building"] ?? 0};
}
// its stage strip: an icon to each stage, those done and the one it is at lit
function wlStages(it, stage) {
  const {stages, at} = wlStageAt(it, stage);
  return `<span class="wlsd" role="img" aria-label="Stage ${at + 1} of ${stages.length}">${stages.map(([k, name], n) => `<i class="${n < at ? "on" : n === at ? "at" : ""}" style="--sc:${esc(wlRoleColour(WL_STEP_ROLE[n] ?? "dev"))}" title="${esc(name)}: ${n < at ? "done" : n === at ? "now" : "to come"}">${stageIcon(k, n)}</i>`).join("")}</span>`;
}
function wlCard(d, it, you, stage, lane = "") {
  const {stages, si} = wlStageAt(it, stage), age = wlAgo(it.step_since || it.since);
  const word = si >= 0 ? stages[si][1].toLowerCase() : WL_STEP_WORD[it.step] || it.step || "building";
  return `<div class="wldc${you ? " wlyou" : ""}" tabindex="0" data-key="${esc(it.key)}"${lane ? ` draggable="true" data-lane="${esc(lane)}"` : ""}${you ? ` title="Waiting for your Approve"` : ""}>
    <div class="wltop">${wlKey(d, it.key)}<span class="wlttl" title="${esc(it.title)}">${esc(it.title)}</span></div>
    <div class="wlstep"${it.who ? ` data-menu-name="${esc(it.who)}"` : ""}>${wlAv(it.who)}<span class="wlsn">${it.who ? `<b>${esc(shown(it.who))}</b>` : `<b class="wlun">unassigned</b>`} · ${esc(word)}</span>${age ? `<span class="wlage">${age}</span>` : ""}</div>
    ${wlStages(it, stage)}
  </div>`;
}
// A due row's key is quiet, so its title leads; a key such as ABC-123 shows its project prefix quieter still.
function wlDueKey(d, key) {
  if (wlRef(key)) return `<span class="wldkey" title="${esc(key)}" aria-label="${esc(wlName(key))}">${esc(wlName(key))}</span>`;
  const m = key.match(/^([A-Za-z][A-Za-z0-9]*)-(\d+)$/), body = m ? `<span class="wlpfx">${esc(m[1])}-</span>${esc(m[2])}` : esc(key);
  return `<span class="wldkey" title="${esc(key)}" aria-label="${esc(key)}">${body}</span>`;
}
function wlTools(l, it) {
  const k = esc(it.key);
  return `<span class="wltools">${`<span class="wlib wlgrip" draggable="true" data-key="${k}" data-lane="${esc(l.name)}" aria-hidden="true" title="Drag to reorder, or to another lane">${MENU_ICON.grip}</span>`}${
    wlBtn("up", `Move ${it.key} up`, MENU_ICON.up, ` data-key="${k}"`)}${wlBtn("down", `Move ${it.key} down`, MENU_ICON.down, ` data-key="${k}"`)}${
    it.hold ? wlBtn("release", `Unpark ${it.key}`, MENU_ICON.car, ` data-key="${k}" data-on="1"`) : wlBtn("hold", `Park ${it.key}, with a reason`, MENU_ICON.car, ` data-key="${k}" data-lane="${esc(l.name)}"`)}${
    it.wait ? wlBtn("unwait", `${it.key}: sorted`, MENU_ICON.clock, ` data-key="${k}" data-on="1"`) : wlBtn("wait-owner", `${it.key} waits on you, for what`, MENU_ICON.clock, ` data-key="${k}" data-lane="${esc(l.name)}"`)}${
    wlBtn("remove", `Take ${it.key} out of this lane`, WL_BIN, ` data-key="${k}"`)}</span>`;
}
// a due ticket as one line: the lead slot (the type, the next arrow or why it is blocked), the quiet key, the title, its age
function wlRow(d, l, p, it, tools) {
  const b = wlBlock(it), nx = p.next?.key === it.key;
  return `<div class="wldr${nx ? " wlnx" : ""}${b ? " wlblk" : ""}" style="${wlPc(it)}" tabindex="0"${tools ? ` draggable="true"` : ""} data-key="${esc(it.key)}" data-lane="${esc(l.name)}">
    <span class="wlno">${b ? b.icon : nx ? MENU_ICON.nextarrow : wlGlyph(it)}</span>${wlDueKey(d, it.key)}<span class="wlttl" title="${esc(it.title)}">${esc(it.title)}${nx ? `<span class="wltag">NEXT</span>` : ""}</span>${wlQAge(it)}
    ${b ? `<span class="wlwhy" title="${esc(b.why)}">${esc(b.why)}</span>` : ""}${tools ? wlTools(l, it) : ""}</div>`;
}
// a due ticket as a small raised card: its type, full key and type's name on top, then two lines of title
function wlDCard(d, l, p, it, tools) {
  const b = wlBlock(it), nx = p.next?.key === it.key, key = `<span class="wlck" title="${esc(it.key)}">${esc(wlName(it.key))}</span>`;
  return `<div class="wldcard wldr${nx ? " wlnx" : ""}${b ? " wlblk" : ""}" style="${wlPc(it)}" tabindex="0"${tools ? ` draggable="true"` : ""} data-key="${esc(it.key)}" data-lane="${esc(l.name)}">
    <div class="wlmeta">${b ? `<span class="wlbi">${b.icon}</span>` : wlGlyph(it)}${key}${it.type ? `<span class="wlty">${esc(it.type)}</span>` : ""}${nx ? `<span class="wltag">NEXT</span>` : ""}${wlQAge(it)}</div>
    <div class="wlt2" title="${esc(it.title)}">${esc(it.title)}</div>
    ${b ? `<div class="wlwhy" title="${esc(b.why)}">${esc(b.why)}</div>` : ""}${tools ? wlTools(l, it) : ""}</div>`;
}
const wlDueRows = (d, l, p, tools) => p.due.map(it => wlRow(d, l, p, it, tools)).join("");
// the desktop's Due: the next three as cards, then the queue as rows
function wlDueList(d, l, p, tools) {
  const up = p.due.slice(0, 3), rest = p.due.slice(3);
  return (up.length ? `<div class="wlupn">${up.map(it => wlDCard(d, l, p, it, tools)).join("")}</div>` : "")
    + (rest.length ? `<div class="wlqh">Then <span class="wlc">${rest.length}</span></div><div class="wlq">${rest.map(it => wlRow(d, l, p, it, tools)).join("")}</div>` : "");
}
// a section's heading: its name and count, anything on its right, and, given its lane, a chevron that folds it
const wlSec = (name, n, right = "", lane = "") => {
  const shut = lane && wlShut.has(lane + "\t" + name);
  return lane ? `<div class="wlsh wlsf" role="button" tabindex="0" data-wl="secfold" data-lane="${esc(lane)}" data-sec="${name}" aria-expanded="${!shut}">${name} <span class="wlc">${n}</span><span class="wlsp"></span>${right}<span class="wlchev">${MENU_ICON.down}</span></div>`
    : `<div class="wlsh">${name} <span class="wlc">${n}</span>${right}</div>`;
};
function wlCol(d, l) {
  const p = wlParts(l), ed = wlEditable(l), name = esc(l.name);
  wlRailWake(l, p);
  if (wlIsRail(l, p))
    return `<button type="button" class="wlcol wlrail wlp-${esc(l.priority)}"${wlColourStyle(l)} data-wl="rail" data-lane="${name}"${wlSettable(l) && !wlFb(l) ? ` draggable="true" data-lanedrag="${name}"` : ""} title="${name}: ${p.items.length ? `${p.doing.length} doing, ${p.due.length} due` : "empty"}, ${esc(l.priority)} priority. Click to open${wlSettable(l) && !wlFb(l) ? ", or drag to move it" : ""}">
      <span class="wlrch">${WL_CHEV.right}</span>${wlIcon(l)}${wlPrio(l.priority)}<span class="wlvn">${name}</span><span class="wlvs">${p.items.length ? `${p.due.length} due` : "empty"}</span></button>`;
  const last = p.done[0], open = wlFold.has(l.name);
  const done = p.done.length ? `<div class="wldone${open ? " on" : ""}" role="button" tabindex="0" data-wl="fold" data-lane="${name}" aria-expanded="${open}" title="Merged, not yet live in production (each leaves its lane once it is). Latest: ${esc(last.key)} ${esc(last.title)}">${MENU_ICON.check}<b>Done ${p.done.length}</b><span>· last ${wlDay(last.done_at)}</span><span class="wlchev">${MENU_ICON.down}</span></div>`
    + (open ? `<div class="wldonelist">${p.done.map(i => `<div class="wldn" tabindex="0" data-key="${esc(i.key)}">${wlKey(d, i.key)}<span class="wlttl" title="${esc(i.title)}">${esc(i.title)}</span><span class="wlday">${wlDay(i.done_at)}</span>${i.fix ? `<span class="wlfix" title="${esc(i.fix)}">${esc(i.fix)}</span>` : ""}${i.not_live ? `<span class="wlfix" title="Live only when said: work-queue lane live ${esc(i.key)}">Not live until: ${esc(i.not_live)}</span>` : ""}</div>`).join("")}</div>` : "") : "";
  const pipe = wlPipe(p), only = wlStage.get(l.name), queue = ((typeof ppData === "function" && ppData()?.stages) || []).find(s => s.queue)?.key;
  const yours = i => !!queue && pipe[i.key]?.stage === queue, shownDoing = p.doing.filter(i => !only || pipe[i.key]?.stage === only), you = p.doing.filter(yours).length;
  // Released: those live in production, folded to one line naming the day of the last release; opened, the last
  // release's tickets (those that went live that day) first, then the earlier ones by day
  const rel = l.released || [], ro = wlRelFold.has(l.name), rday = t => new Date((t || 0) * 1000).toDateString();
  const released = rel.length ? `<div class="wldone wlrel${ro ? " on" : ""}" role="button" tabindex="0" data-wl="relfold" data-lane="${name}" aria-expanded="${ro}" title="Live in production, so out of the lane. Last release: ${esc(rel.filter(i => rday(i.released) === rday(rel[0].released)).map(i => i.key).join(", "))}">${MENU_ICON.star}<b>Released ${rel.length}</b><span>· last ${wlDay(rel[0].released)}</span><span class="wlchev">${MENU_ICON.down}</span></div>`
    + (ro ? `<div class="wldonelist">${rel.map((i, n) => (n === 0 || rday(i.released) !== rday(rel[n - 1].released) ? `<div class="wlrelday">${n === 0 ? "Last release" : "Earlier"} · ${wlDay(i.released)}</div>` : "")
      + `<div class="wldn" tabindex="0" data-key="${esc(i.key)}">${wlKey(d, i.key)}<span class="wlttl" title="${esc(i.title)}">${esc(i.title)}</span><span class="wlday">${wlDay(i.released)}</span><span class="wlfix" title="${esc(i.live || "")}">${esc(i.fix || i.live || "")}</span></div>`).join("")}</div>` : "") : "";
  const doing = p.doing.length ? `<div class="wlsec">${wlSec("Doing", shownDoing.length, you ? `<span class="wlyoun">${you} needs you</span>` : "", l.name)}</div>${wlShut.has(l.name + "\tDoing") ? "" : `<div class="wldoing">${shownDoing.map(i => wlCard(d, i, yours(i), pipe[i.key]?.stage, wlEditable(l) ? l.name : "")).join("")}</div>`}` : "";
  const blocked = p.due.filter(wlBlock).length, bOnly = !!blocked && wlBlkOnly.has(l.name);
  const add = ed ? `<div class="wladd">${MENU_ICON.plus}<input class="wladdin" data-lane="${name}" data-draft="add:${name}" value="${esc(wlDraft["add:" + l.name] || "")}" placeholder="Paste a ticket link or key" aria-label="A ticket to add to ${name}"></div>${wlAdding[l.name] ? `<div class="wladding" role="status">Adding ${esc(wlAdding[l.name].join(", "))}…</div>` : ""}` : "";
  const dueShut = p.due.length && wlShut.has(l.name + "\tDue");
  const due = `<div class="wldue${dueShut ? " wlshut" : ""}" data-lane="${name}">${p.due.length ? `<div class="wlsec">${wlSec("Due", p.due.length, blocked ? `<span class="wlblkn${bOnly ? " on" : ""}" role="button" tabindex="0" data-wl="blkonly" data-lane="${name}" aria-pressed="${bOnly}" title="${bOnly ? "Show every due ticket" : "Show only the blocked ones"}">${WL_NOENTRY}${blocked}<span class="wlbw"> blocked</span></span>` : "", l.name)}</div>` : ""}${add}
      <div class="wldl">${wlDueList(d, l, bOnly ? {...p, due: p.due.filter(wlBlock)} : p, ed)}</div></div>`;
  return `<div class="wlcol wlp-${esc(l.priority)}${wlFb(l) ? " wlfb" : ""}"${wlColourStyle(l)} data-lane="${name}">${wlHead(d, l, p, "wllh", wlStrip(l, pipe))}<div class="wlscr"><div class="wlbody" data-key="lane:${name}">${released}${done}${doing}${due}</div>` +
    `${wlBtn("jump", `To the top of ${l.name}`, MENU_ICON.up, ` data-to="top" data-lane="${name}"`).replace('class="', 'class="wljump wlup ')}` +
    `${wlBtn("jump", `To the bottom of ${l.name}`, MENU_ICON.down, ` data-to="bottom" data-lane="${name}"`).replace('class="', 'class="wljump wldn2 ')}</div></div>`;
}
// a field in a popover, its value kept as it is typed
const wlField = (f, v, attrs = "") => `<input class="wlin" data-draft="${f}" value="${esc(wlDraft[f] ?? v ?? "")}"${attrs}>`;
// Agents as the page's own pick menus list them (a face, the name, a tick on the one chosen): the lead, any role or
// anyone on the roster; a developer to add, any developer not on the lane yet
const wlPeople = () => byRole([...(S?.agents || []), ...(S?.bench || [])].filter((a, i, all) => all.findIndex(x => x.name === a.name) === i));
// the roles one agent holds alone (the delivery lead, the head of operations, each reviewer, ...), as a lead's choices:
// [value as its document is named, words], in the team's order
const wlSoleRoles = () => { const all = wlPeople().filter(a => a.roleName), n = r => all.filter(a => a.roleName === r).length;
  return [...new Set(all.map(a => a.roleName))].filter(r => n(r) === 1).map(r => [r.toLowerCase().replace(/\s+/g, "-"), r]); };
const wlFace = name => { const a = ppAgent(name); return a ? face(a, "") : ""; };
const wlLeadWords = v => /^[A-Z]/.test(v || "") ? shown(v) : wlRole(v).replace(/^./, c => c.toUpperCase());
const wlPickBtn = (wl, lane, v, title) => `<button type="button" class="wlpickbtn" data-wl="${wl}" data-lane="${lane}" title="${esc(title)}">${/^[A-Z]/.test(v || "") ? wlFace(v) : ""}${esc(wlLeadWords(v))} ▾</button>`;
function wlMenu(anchor, key, title, groups, cur, pick) {
  if (menuOn(key)) return menuOff(true);
  const row = ([v, label, a]) => `<div class="mi" data-pick="${esc(v)}">${a ? face(a, "") : ""}${esc(label)}${MENU_ICON.check.replace("<svg", `<svg class="tick${v === cur ? "" : " off"}"`)}</div>`;
  const body = groups.filter(([, rows]) => rows.length).map(([g, rows]) => (g ? `<div class="mg">${esc(g)}</div>` : "") + rows.map(row).join("")).join("");
  menuAt(anchor, key, `<div class="hd"><div>${esc(title)}</div></div>` + body, false);
  menu.querySelectorAll(".mi[data-pick]").forEach(mi => mi.onclick = e => { e.stopPropagation(); menuOff(true); pick(mi.dataset.pick); });
}
function wlForm(l) {
  const n = esc(l.name), fixed = l.fixed || l.fallback, icons = WL_ICONS, sel = l.icon ?? "";
  return `<div class="wlpop wlform" role="dialog" aria-label="${n} settings" data-lane="${n}">
    ${fixed ? "" : `<div class="wlnmrow"><label>Name ${wlField("e:name", l.name)}</label>${wlBtn("dropask", `Remove the ${l.name} lane`, WL_BIN, ` data-lane="${n}"`)}</div>`}
    <div class="wlfl">Icon</div><div class="wlicons" role="radiogroup" aria-label="Icon">${["", ...icons].map(k => `<button type="button" role="radio" aria-checked="${k === sel}" class="${k === sel ? "on" : ""}" data-wl="icon" data-icon="${k}" title="${k || "its initial"}" aria-label="${k || "its initial"}">${k ? wlIconSvg(k) : `<i class="wlini">${esc((l.name || "?")[0])}</i>`}</button>`).join("")}</div>
    <div class="wlfl">Colour</div><div class="wlswatch" role="radiogroup" aria-label="Colour">${["none", ...Object.keys(WL_COLOURS)].map(c => { const on = (l.colour || "none") === c;
      return `<button type="button" role="radio" aria-checked="${on}" class="${on ? "on" : ""}${c === "none" ? " wlnoc" : ""}" data-wl="colour" data-c="${c}" title="${c === "none" ? "No colour" : c}" aria-label="${c === "none" ? "No colour" : c}"${c === "none" ? "" : ` style="--sw:${WL_COLOURS[c]}"`}></button>`; }).join("")}</div>
    <div class="wlfl">Line</div><div class="wlseg wllines" role="radiogroup" aria-label="Line">${WL_LINES.map(s => { const on = wlLine(l) === s;
      return `<button type="button" role="radio" aria-checked="${on}" class="${on ? "on" : ""}" data-wl="line" data-l="${s}" title="${s}" aria-label="${s}" style="${wlLineVars(s)};--sw:${wlColour(l) || "var(--text2)"}"><i></i></button>`; }).join("")}</div>
    <div class="wlrow2"><label>Priority <span class="wlseg" role="radiogroup" aria-label="Priority">${["high", "medium", "low"].map(p => { const on = l.priority === p;
      return `<button type="button" role="radio" aria-checked="${on}" class="${on ? "on" : ""}" data-wl="prio" data-p="${p}">${p}</button>`; }).join("")}</span></label></div>
    <div class="wlrow2"><label>Min ${wlField("e:min", l.min ?? "", ' type="number" min="0" inputmode="numeric"')}</label><label>Max ${wlField("e:max", l.max ?? "", ' type="number" min="0" inputmode="numeric"')}</label></div>
    <div class="wlfl">Lead</div>${wlPickBtn("leadmenu", n, l.lead ?? "delivery-lead", "Who this lane's messages go to")}
    ${l.fallback ? "" : `<div class="wlfl">Developers</div><button type="button" class="wlpickbtn wldevs" data-wl="devmenu" data-menu="wldev:${n}" data-lane="${n}" title="Who is on ${n}: tick or untick developers">` +
      `${(l.agents || []).map(wlFace).join("")}<span>${esc((l.agents || []).map(shown).join(", ") || "Nobody")}</span> ▾</button>`}
    ${wlDropHtml(l, n)}</div>`;
}
// Any lane but Ops, Next and Later can be removed, asked once as stopping an agent is: its open tickets go to Next, and
// the done ones keep their place in Done and the stand-up.
const WL_BIN = `<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"><path d="M2.5 4.5h11M6.5 4.5V3a1 1 0 0 1 1-1h1a1 1 0 0 1 1 1v1.5M4 4.5l.7 8.6a1 1 0 0 0 1 .9h4.6a1 1 0 0 0 1-.9l.7-8.6M6.8 7v4.5M9.2 7v4.5"/></svg>`;
// the bin by a lane's name asks before it goes (wlDropAsk), the question and its two buttons at the foot of its settings
function wlDropHtml(l, n) {
  if (l.fixed || l.fallback) return "";
  const open = (l.items || []).filter(i => i.state !== "done").length;
  return wlDropAsk !== l.name ? "" : `<div class="wldropq">Remove the ${n} lane? ${open ? `Its ${open} open ticket${open === 1 ? " goes" : "s go"} to the end of Next. ` : ""}Done tickets stay in Done and the stand-up; the lane and its settings go.</div>` +
      `<div class="wlacts"><button type="button" class="wlbtn wlwarn" data-wl="drop" data-lane="${n}">${MENU_ICON.close}Remove ${n}</button><button type="button" class="wlbtn" data-wl="dropno">Cancel</button></div>`;
}
function wlAsk() {
  const q = wlPop, words = q.kind === "new" ? "The new lane's name" : q.kind === "hold" ? `Why is ${q.key} parked?` : `What does ${q.key} wait on you for?`;
  return `<div class="wlpop wlask${q.kind === "new" ? " wlnew" : ""}" role="dialog" aria-label="${esc(words)}"${q.lane ? ` data-lane="${esc(q.lane)}"` : ""}>
    <label>${esc(words)} ${wlField("a:text", "", ' autofocus')}</label>
    <div class="wlacts"><button type="button" class="wlbtn wlprim" data-wl="ask">${q.kind === "new" ? "Make the lane" : q.kind === "hold" ? "Park it" : "Mark it"}</button><button type="button" class="wlbtn" data-wl="close">Close</button></div></div>`;
}
function wlSum(lanes) {
  const n = lanes.length, sum = k => lanes.reduce((a, l) => a + wlParts(l)[k].length, 0);
  return `<b>${n}</b> lane${n === 1 ? "" : "s"} · <b>${sum("doing")}</b> doing · <b>${sum("due")}</b> due`;
}
// The pane seen by lane (its columns) or by agent (owner, 2026-12-07: "right now I can't see what everyone is working on
// in an agent organised view"): a row for each ticket anyone is on, a column for each agent on one, and in each cell how
// that agent has it: on it, waiting (it holds it), or stopped (it worked on it and its part is done; red when the ticket
// is finished but still set as the one it is on). Each row ends with where its ticket is now, as By day's cards do. Kept in this browser.
let wlView = ["agent", "day", "now"].includes(localStorage.getItem("wlview")) ? localStorage.getItem("wlview") : "lane";
const WL_SYM = {on: `<svg viewBox="0 0 16 16"><path d="M5 3.2v9.6L13 8z" fill="currentColor"/></svg>`,
  wait: `<svg viewBox="0 0 16 16"><rect x="4" y="3.5" width="2.6" height="9" rx=".6" fill="currentColor"/><rect x="9.4" y="3.5" width="2.6" height="9" rx=".6" fill="currentColor"/></svg>`,
  past: `<svg viewBox="0 0 16 16"><rect x="4" y="4" width="8" height="8" rx="1.2" fill="currentColor"/></svg>`};
WL_SYM.stale = WL_SYM.past;
const WL_HOW = {on: "on it", wait: "waiting: holds it", past: "worked on it, its part done", stale: "done, but still set as the ticket it is on"};
// The three views as icons beside the title: rows for By lane, two people for By agent, a calendar for By day
const WL_ROWS = `<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round"><path d="M2.5 4h11M2.5 8h11M2.5 12h11"/></svg>`;
const wlViewSeg = () => `<span class="seg wlviews" role="radiogroup" aria-label="View">${[["lane", "By lane", WL_ROWS], ["agent", "By agent", MENU_ICON.team], ["day", "By day", MENU_ICON.calendar], ["now", "Now: who is on what", WL_ICON.ticket]].map(([v, t, i]) =>
  `<b role="radio" aria-checked="${wlView === v}" class="${wlView === v ? "on" : ""}" data-wl="view" data-v="${v}" title="${t}" aria-label="${t}">${i}</b>`).join("")}</span>`;
// By agent's key: the four symbols in one small button, each naming itself on hover; a click opens their words
let wlKeyOpen = false;
const wlAKey = () => { const syms = ["on", "wait", "past", "stale"];
  return `<div class="wlakey${wlKeyOpen ? " open" : ""}"><button type="button" class="wlakb" data-wl="akey" aria-expanded="${wlKeyOpen}" title="${wlKeyOpen ? "Hide" : "Show"} what the symbols mean">${syms.map(v => `<span class="wlsym ${v}">${WL_SYM[v]}</span>`).join("")}<span>Key</span></button>` +
    (wlKeyOpen ? syms.map(v => `<span><span class="wlsym ${v}">${WL_SYM[v]}</span>${WL_HOW[v]}</span>`).join("") : "") + `</div>`; };
function wlByAgent(lanes) {
  const skip = a => ["pa", "process"].includes(a.role) || (typeof ppIsOwner === "function" && ppIsOwner(a.name));
  const live = S.agents.filter(a => !skip(a)), all = new Map([...S.agents, ...S.bench || []].filter(a => !skip(a)).map(a => [a.name, a]));
  const info = new Map(), at = new Map();   // each ticket the lanes know: its lane, its item, finished or not; and its place
  const midnight = new Date().setHours(0, 0, 0, 0) / 1000;
  lanes.forEach((l, i) => {
    (l.items || []).forEach((it, j) => { info.set(it.key, {l, it, fin: it.state === "done"}); at.set(it.key, [i, j]); });
    (l.released || []).forEach((it, j) => { if (!info.has(it.key)) { info.set(it.key, {l, it, fin: true, gone: true}); at.set(it.key, [i, 1e4 + j]); } }); });
  const marks = new Map(), rank = {past: 1, wait: 2, on: 3, stale: 3};
  const mark = (k, n, kind) => { if (!k || !all.has(n)) return; const m = marks.get(k) || new Map();
    if ((rank[m.get(n)] || 0) < rank[kind]) m.set(n, kind); marks.set(k, m); };
  all.forEach(a => a.ticket && mark(a.ticket, a.name, info.get(a.ticket)?.fin ? "stale" : "on"));
  info.forEach(({it, fin}, k) => !fin && it.who && mark(k, it.who, "wait"));
  (typeof workQueue !== "undefined" && workQueue?.now || []).forEach(i => mark(i.key, i.who, "wait"));
  const people = (typeof ppData === "function" && ppData()?.people) || {};
  marks.forEach((m, k) => (people[k] || []).forEach(x => mark(k, x.name, "past")));   // who else worked on a ticket in view
  info.forEach(({gone}, k) => { if (!gone) (people[k] || []).forEach(x => mark(k, x.name, "past")); });
  wlDaysLoad();   // and every ticket worked on today, finished or not, with whoever worked on it (By day's events)
  const worked = new Set();
  (WL_DAYS.events || []).forEach(e => { if (e.at >= midnight && e.key) { worked.add(e.key); mark(e.key, e.who, "past"); } });
  const keys = [...marks.keys()].filter(k => [...marks.get(k).values()].some(v => v !== "past") || !info.get(k)?.gone || worked.has(k))
    .sort((x, y) => { const [a1, b1] = at.get(x) || [1e4, 0], [a2, b2] = at.get(y) || [1e4, 0]; return a1 - a2 || b1 - b2 || x.localeCompare(y); });
  const order = typeof ROLE_ORDER !== "undefined" ? ROLE_ORDER : [];
  const cols = [...all.values()].filter(a => keys.some(k => marks.get(k).has(a.name)))
    .sort((x, y) => (order.indexOf(x.role) + 1 || 99) - (order.indexOf(y.role) + 1 || 99) || x.name.localeCompare(y.name));
  const free = live.filter(a => !cols.includes(a));
  if (!keys.length) return `<div class="blank">Nobody is on a ticket now</div>`;
  const title = k => info.get(k)?.it.title || (typeof workQueue !== "undefined" && workQueue?.now?.find(i => i.key === k)?.title) || "";
  let last = null;
  const rows = keys.map(k => { const l = info.get(k)?.l, name = l ? l.name : "No lane", c = l ? wlColour(l) : "";
    const head = name !== last ? `<div class="wlah">${esc(name)}</div>` : ""; last = name;
    return head + `<div class="wlar" data-key="${esc(k)}" tabindex="0"${c ? ` style="--lc:${c};${wlLineVars(wlLine(l))}"` : ""}><b>${esc(k)}</b><span title="${esc(title(k))}">${esc(title(k))}</span><span class="wldst">${wlDayStage(lanes, k)}</span></div>` +
      cols.map(a => { const v = marks.get(k).get(a.name), how = v === "stale" && info.get(k)?.gone ? "released, but still set as the ticket it is on" : WL_HOW[v];
        return `<div class="wlac">${v ? `<span class="wlsym ${v}" title="${esc(`${shown(a.name)}: ${how}`)}">${WL_SYM[v]}</span>` : ""}</div>`; }).join(""); }).join("");
  return `<div class="wlagent">${wlAKey()}` +
    `<div class="wlagrid" style="grid-template-columns:minmax(220px,1fr) repeat(${cols.length},28px)"><div></div>` +
    cols.map(a => `<div class="wlaf" style="--pc:${a.colour}" title="${esc(`${shown(a.name)}, ${a.roleName || a.role}`)}">${face(a, "")}</div>`).join("") + rows + `</div>` +
    (free.length ? `<div class="wlafree">Nothing in hand: ${free.map(a => `<span style="--pc:${a.colour}">${face(a, "")}${esc(shown(a.name))}</span>`).join("")}</div>` : "") + `</div>`;
}
// Now (owner, 2026-12-17): each ticket in a Doing as a tile that says it all, with no hover copy: its type, key and stage
// strip, its title in up to two lines, a row to each live agent on it saying what it is doing (working and for how long, or
// a quote of what it said last), then every step open on it with what it waits on. A step's time is amber past its usual
// time (d.norms); red is only for the lead's step past the slowest one in ten of the last week. Tiles are as tall as they
// need. An agent is on the ticket its session names and on every other one it has claimed (a grouped ticket's siblings),
// where its row says which it is on now. Tickets nobody is on are striped rows. A click, Enter or Space opens the Work card; a rest on a face gives that
// agent's menu. The review queue has code review, test review and findings waiting on the lead: testing and merging are not steps on it.
const WL_NOW_DOING = {"code review": "in code review", "test review": "plan in review"};
const WL_NOW_WAITS = {"code review": "code review", "test review": "plan review", "the lead": "the lead to pass findings on"};
const WL_NOW_ROUND = {"code review": ["code", "review round"], "test review": ["test", "plan round"]};
const WL_NOW_NO = '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"><circle cx="8" cy="8" r="6"/><path d="M3.8 12.2l8.4-8.4"/></svg>';
const wlSecs = s => { const m = Math.max(0, Math.round(s / 60)); return m < 60 ? `${m}m` : m < 1440 ? `${Math.floor(m / 60)}h ${m % 60}m` : `${Math.floor(m / 1440)}d`; };
// a step line: its icon, its pull request (where its ticket has more than one) and words, its time on the right, and
// all of it whole in its title, for a line cut short
const wlNowLine = ([cls, icon, words, pr, time, title]) => `<div class="wlnln ${cls}" title="${esc(`${pr ? pr + ": " : ""}${words}${time ? ` · ${time}` : ""}${title ? ` (${title})` : ""}`)}">${icon}<span>${
  pr ? `<span class="wlnpr">${esc(pr)}: </span>` : ""}${esc(words)}</span>${time ? `<span class="wlntm">${esc(time)}</span>` : ""}</div>`;
// a pull request as a step line names it: its repo's own name (a GitHub one without its owner) and number
const wlNowPr = o => o.repo ? `${o.repo.split("/").pop()}${o.pr ? ` #${o.pr}` : ""}` : "";
// what an agent on a ticket is doing: working and for how long (a spinner's line, "Percolating… 1h 31m · 69.5k tokens",
// says only that), else a quote of what it said last, else its state
function wlNowDoing(a, it) {
  if (a.ticket && !wlIs(it, a.ticket)) return `<span class="wlnact">on ${esc(wlName(a.ticket))} now</span>`;   // one of several it holds
  const st = typeof stOf === "function" ? stOf(a) : a.status, last = typeof phLast === "function" ? phLast(a)?.text || "" : "";
  const spin = /…\s+\d/.test(last), took = spin && last.match(/…\s+((?:\d+h\s*)?\d+m|\d+s)/);
  if (st === "busy" || spin) return `<span class="wlnact busy">working${took ? ` · ${esc(took[1])}` : ""}</span>`;
  if (last) return `<span class="wlnact" title="${esc(last.slice(0, 300))}"><q>${esc(last.slice(0, 300))}</q></span>`;
  return `<span class="wlnact">${esc(st === "shell" ? "in shell" : st || "")}</span>`;
}
function wlByNow(d, lanes) {
  const now = Date.now() / 1000, order = typeof ROLE_ORDER !== "undefined" ? ROLE_ORDER : [];
  const queue = ((typeof ppData === "function" && ppData()?.stages) || []).find(s => s.queue)?.key;
  const live = S.agents.filter(a => a.live), rk = a => order.indexOf(a.role) + 1 || 99;
  const cards = [], carded = new Set();
  lanes.forEach(l => { const p = wlParts(l), pipe = wlPipe(p); p.doing.forEach(it => {
    const key = it.key, on = live.filter(a => wlIs(it, a.ticket) || a.name === it.who).sort((x, y) => rk(x) - rk(y) || x.name.localeCompare(y.name));
    const names = new Set(on.map(a => a.name)), you = on.filter(a => a.status === "waiting" && (!a.ticket || wlIs(it, a.ticket)));
    on.forEach(a => carded.add(a.name));
    const opens = d.open?.[key] || [];
    const hot = o => { if (o.taken) return 3; const n = d.norms?.[o.step], t = now - o.since; return n && t > n[1] ? 1 : n && t > n[0] ? 2 : 3; };
    const tone = o => o.taken ? "green" : hot(o) === 1 && o.step === "the lead" ? "red" : hot(o) < 3 ? "amber" : "";
    const blocks = d.blocks?.[key] || [], many = new Set([...opens, ...blocks].map(wlNowPr).filter(Boolean)).size > 1;
    const bar = opens.some(o => tone(o) === "red") ? "red" : you.length || blocks.length || opens.some(o => tone(o) === "amber") ? "amber" : "";
    const heat = you.length ? 0 : bar === "red" ? 1 : bar ? 2 : 3;
    const lines = you.map(a => ["wlnyou", MENU_ICON.bell, `${shown(a.name)} waiting on you`, "", a.since ? wlSecs(now - a.since) : ""]);
    opens.forEach(o => { const norm = d.norms?.[o.step], rd = WL_NOW_ROUND[o.step], n = rd && d.rounds?.[`${key}|${o.url}`]?.[rd[0]];
      const words = o.taken ? (names.has(o.by) && on.length < 2 ? o.step : `${WL_NOW_DOING[o.step] || o.step}${o.by ? ` by ${shown(o.by)}` : ""}`)
        : o.held ? `held by the lead, at ${WL_NOW_WAITS[o.step] || o.step}` : `waiting on ${WL_NOW_WAITS[o.step] || o.step}`;
      lines.push([`wlns ${tone(o)}`, o.taken ? WL_SYM.on : o.held ? WL_SYM.wait : MENU_ICON.clock, `${words}${n > 1 ? ` · ${rd[1]} ${n}` : ""}`,
        many ? wlNowPr(o) : "", wlSecs(now - o.since),
        norm && !o.taken ? `usually ${wlSecs(norm[0])}, slowest one in ten ${wlSecs(norm[1])}` : ""]); });
    // what holds it up (owner, 2026-12-17): a pull request of it whose last step found faults, with nothing open on it,
    // back with whoever must answer them
    blocks.forEach(b => lines.push(["wlnblk", WL_NOW_NO, `back with ${b.back ? shown(b.back) : "its developer"}: ${b.step} found ${
      Object.entries(b.grades).map(([g, n]) => `${n} ${g}`).join(", ") || "faults"}`, many ? wlNowPr(b) : "", `${wlSecs(now - b.since)} ago`]));
    const steps = lines.map(wlNowLine).join(""), strip = wlStages(it, pipe[key]?.stage);
    const yours = !!queue && pipe[key]?.stage === queue;
    // its lane's colour and line on its left and right edges, as the threads show it; its delay is in its lines' text
    const lc = wlColour(l) && (typeof laneColours !== "function" || laneColours()) ? ` data-lc` : "";
    const open = `${lc} style="${wlPc(it)}${lc ? `;--lc:${wlColour(l)};${wlLineVars(wlLine(l))}` : ""}" data-key="${esc(key)}" tabindex="0" role="button" aria-label="${esc(wlName(key))}, open details"`;
    const html = on.length
      ? `<div class="wlnt"${open}><div class="wlntop">${wlGlyph(it)}${wlKey(d, key)}${strip}</div>
        <div class="wlnttl" title="${esc(it.title)}">${esc(it.title)}</div>
        ${on.map(a => `<div class="wlnwho"><span class="wlstep" data-menu-name="${esc(a.name)}" role="img" aria-label="${esc(shown(a.name))}">${wlNowFace(a.name)}</span>${wlNowDoing(a, it)}</div>`).join("")}
        ${steps ? `<div class="wlnsteps">${steps}</div>` : ""}</div>`
      : `<div class="wlnr"${open}><span class="wlnty">${wlGlyph(it)}</span><span class="wlnk" title="${esc(key)}">${esc(wlName(key))}</span>
        <span class="wlnttl" title="${esc(it.title)}">${esc(it.title)}</span><span class="wlnone" title="Nobody is on it">?</span>${strip}${steps}</div>`;
    cards.push({heat, key, nobody: !on.length, blocked: blocks.length > 0, yours: yours || you.length > 0, html});
  }); });
  // the live agents on no ticket (owner, 2026-12-17), by their icon alone, in the page's role order, then the benched
  // greyed: a rest on one gives its menu
  const skip = a => a.role === "pa" || (typeof ppIsOwner === "function" && ppIsOwner(a.name));
  const free = S.agents.filter(a => a.live && !skip(a) && !carded.has(a.name)).sort((x, y) => rk(x) - rk(y) || x.name.localeCompare(y.name));
  const bench = (S.bench || []).filter(a => !skip(a)).sort((x, y) => rk(x) - rk(y) || x.name.localeCompare(y.name));
  const chip = (a, off = false) => `<span class="wlstep" data-menu-name="${esc(a.name)}" role="img" aria-label="${esc(shown(a.name))}${off ? " (benched)" : ""}">${wlNowFace(a.name, off)}</span>`;
  const freeRow = free.length || bench.length ? `<div class="wlnfree" aria-label="Not on a ticket"><span class="wlnlbl">Free</span>${free.map(a => chip(a)).join("")}${bench.map(a => chip(a, true)).join("")}</div>` : "";
  if (!cards.length) return `<div class="wlnow">${freeRow}<div class="blank">Nothing is in a Doing</div></div>`;
  cards.sort((x, y) => x.heat - y.heat || x.key.localeCompare(y.key, undefined, {numeric: true}));
  // split by whether an agent is on it (owner, 2026-12-17); each header says how many are blocked, and wait on the owner
  const count = (cs, k, word) => { const n = cs.filter(c => c[k]).length; return n ? `${n} ${word}` : ""; };
  const sec = (name, cs, box) => cs.length ? `<section class="wlnsec"><div class="wlqh">${name}<span class="wlc">${cs.length}</span>${
    [count(cs, "yours", "needs you"), count(cs, "blocked", "sent back")].filter(Boolean).map(t => `<span class="wlnhr">${t}</span>`).join("")}</div>${box(cs.map(c => c.html).join(""))}</section>` : "";
  return `<div class="wlnow">${freeRow}${sec("Assigned", cards.filter(c => !c.nobody), h => `<div class="wlngrid">${h}</div>`)}${
    sec("Unassigned", cards.filter(c => c.nobody), h => `<div class="wlnrows">${h}</div>`)}</div>`;
}
// By day (owner, 2026-12-08: "this will become my standup view - so needs to show the time too"): each of the last
// week's days, newest first, and in each the tickets something happened to, the latest first, with what happened at
// what time and who did it, from /api/worklanes/days (the component's day_events). Read again each minute it is shown.
const WL_DAYS = {at: 0, busy: false, events: null, error: ""};
const wlDayOpen = new Set();   // the By day cards opened by their chevron ("day\tKEY"); the rest are folded to their ticket's row, as the Roles pane's chosen rules are
const WL_EV = {started: "Started", pr: "Pull request", review: "Code review", plan: "Test plan", tested: "Testing",
  lead: "Lead", approved: "Approve", merged: "Merged", released: "Released"};
async function wlDaysLoad() {
  if (WL_DAYS.busy || Date.now() - WL_DAYS.at < 60e3) return;
  WL_DAYS.busy = true;
  try {
    const r = await fetch("/api/worklanes/days?days=7");
    if (!r.ok) throw new Error(await r.text());
    WL_DAYS.events = (await r.json()).events || []; WL_DAYS.error = "";
  } catch (e) { WL_DAYS.error = String(e.message || e).trim() || "the days did not load"; }
  WL_DAYS.at = Date.now(); WL_DAYS.busy = false;
  if (wlView === "day" || wlView === "agent") wlRedraw();
}
// the page drawn again: the phone's, when the phone is what is shown
const wlRedraw = () => typeof phoneOn === "function" && phoneOn() ? phoneDraw() : draw();
// Where a ticket is now, for its By day card: Released or Done when finished, else the lane cards' stage drawings, the
// stage it is at lit (the Work pane's pipeline, else its lane's step) and those to come left out, or nothing for a
// ticket in neither.
function wlDayStage(lanes, k) {
  const l = wlLaneOf(k), it = l && [...l.items || [], ...l.released || []].find(x => x.key === k);
  if (l && (l.released || []).some(x => x.key === k)) return `<em class="wlarst rel" title="Live in production">${MENU_ICON.star}Released</em>`;
  if (it?.state === "done" || (!it && typeof workQueue !== "undefined" && workQueue?.done?.some(x => x.key === k))) return `<em class="wlarst" title="Merged">Done</em>`;
  const t = ((typeof ppData === "function" && ppData()?.tickets) || []).find(x => (x.id || x.ref) === k);
  if (!t && it?.state !== "doing") return "";
  const stages = (typeof ppData === "function" && ppData()?.stages?.length) ? ppData().stages.map(s => [s.key, s.name]) : WL_STAGES;
  const si = t ? stages.findIndex(([x]) => x === t.stage) : -1, at = si >= 0 ? si : WL_STEPS[it?.step || "building"] ?? 0;
  return `<span class="wlsd" role="img" aria-label="Stage ${at + 1} of ${stages.length}: ${esc(stages[at]?.[1] || "")}">${stages.slice(0, at + 1).map(([x, name], n) => `<i class="${n < at ? "on" : "at"}" style="--sc:${esc(wlRoleColour(WL_STEP_ROLE[n] ?? "dev"))}" title="${esc(name)}: ${n < at ? "done" : "now"}">${stageIcon(x, n)}</i>`).join("")}</span>`;
}
// A day's tickets grouped by lane, in the lanes' order, those in no lane last; each lane's latest first. Each entry is
// [key, events, the lane's name on its first ticket].
function wlDayByLane(lanes, tickets) {
  const at = k => { const l = wlLaneOf(k), i = l ? lanes.indexOf(l) : -1; return i < 0 ? lanes.length : i; };
  const sorted = [...tickets].map(([k, evs], n) => [k, evs, at(k), n]).sort((a, b) => a[2] - b[2] || a[3] - b[3]);
  return sorted.map(([k, evs, i], n) => [k, evs, n === 0 || sorted[n - 1][2] !== i ? (lanes[i]?.name || "No lane") : ""]);
}
function wlByDay(lanes) {
  wlDaysLoad();
  if (!WL_DAYS.events) return `<div class="blank">${esc(WL_DAYS.error || "Reading the days…")}</div>`;
  if (!WL_DAYS.events.length) return `<div class="blank">Nothing happened to a ticket in the last week</div>`;
  const ag = new Map([...S.agents, ...S.bench || []].map(a => [a.name, a]));
  const title = k => { for (const l of lanes) { const i = [...l.items || [], ...l.released || []].find(x => x.key === k); if (i) return i.title; }
    return (typeof workQueue !== "undefined" && [...workQueue?.now || [], ...workQueue?.done || []].find(i => i.key === k)?.title) || ""; };
  const who = n => n === "owner" ? `<span class="wldwho">You</span>` : !n ? "" : ag.has(n) ? `<span class="wldwho" style="--pc:${ag.get(n).colour}">${face(ag.get(n), "")}${esc(shown(n))}</span>` : `<span class="wldwho">${esc(n)}</span>`;
  const hm = t => new Date(t * 1000).toLocaleTimeString("en-GB", {hour: "2-digit", minute: "2-digit"});
  const dayOf = t => new Date(t * 1000).toDateString(), today = new Date().toDateString(), yday = new Date(Date.now() - 864e5).toDateString();
  const days = new Map();
  // a ticket released is shown once, on the day it went live, with all that happened to it before under it
  const live = new Map();
  WL_DAYS.events.forEach(e => { if (e.kind === "released" && !(live.get(e.key) > e.at)) live.set(e.key, e.at); });
  WL_DAYS.events.forEach(e => { const d = dayOf(live.has(e.key) && e.at <= live.get(e.key) ? live.get(e.key) : e.at); if (!days.has(d)) days.set(d, new Map()); const m = days.get(d); (m.get(e.key) || m.set(e.key, []).get(e.key)).push(e); });
  return `<div class="wlday">` + [...days].map(([d, tickets]) => {
    const dt = new Date(d), name = d === today ? "Today" : d === yday ? "Yesterday" : dt.toLocaleDateString("en-GB", {weekday: "long"});
    return `<div class="wldh"><b>${name}</b><span>${dt.toLocaleDateString("en-GB", {day: "numeric", month: "short"})} · ${tickets.size} ticket${tickets.size === 1 ? "" : "s"}</span></div>` +
      wlDayByLane(lanes, tickets).map(([k, evs, head]) => (head ? `<div class="wldlh">${esc(head)}</div>` : "") + (() => { const l = wlLaneOf(k), c = l ? wlColour(l) : "", fk = d + "\t" + k, min = !wlDayOpen.has(fk);
        const chev = `<b class="wldfold" role="button" tabindex="0" data-wl="dayfold" data-fk="${esc(fk)}" aria-expanded="${!min}" title="${min ? "Show what happened" : "Fold to one row"}"><svg viewBox="0 0 12 12" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${min ? "M3 4.5l3 3 3-3" : "M3 7.5l3-3 3 3"}"/></svg></b>`;
        const sum = min ? `<em class="wldsum">${evs.length} · last ${hm(evs[0].at)} ${esc((WL_EV[evs[0].kind] || evs[0].kind).toLowerCase())}</em>` : "";
        return `<div class="wldt${min ? " min" : ""}"${c ? ` style="--lc:${c};${wlLineVars(wlLine(l))}"` : ""}><div class="wlar wldk" data-key="${esc(k)}" tabindex="0"><b>${esc(k)}</b><span title="${esc(title(k))}">${esc(title(k))}</span>${sum}<span class="wldst">${wlDayStage(lanes, k)}</span>${chev}</div>` +
          (min ? "" : evs.map(e => `<div class="wlde k-${esc(e.kind)}"><time>${hm(e.at)}</time><span class="wldk2">${esc(WL_EV[e.kind] || e.kind)}</span>${who(e.who)}<span class="wldtx" title="${esc(e.text)}">${e.url ? `<a href="${esc(e.url)}" target="_blank" rel="noopener">${esc(e.text)}</a>` : esc(e.text)}</span></div>`).join("")) + `</div>`; })()).join("");
  }).join("") + `</div>`;
}
function wlHtml(big) {
  const d = S?.worklanes || {}, lanes = d.lanes || [], newBtn = !d.off;
  const head = `<div class="thead"><span>Lanes</span>${lanes.length ? `<span class="tsum wlsum">${wlSum(lanes)}</span>` : ""}${lanes.length ? wlViewSeg() : ""}<span class="wlsp"></span>${lanes.length && wlView === "lane" ? wlLegend() : ""}${newBtn ? `<button type="button" class="wlbtn wlnewb" data-wl="new" title="New lane" aria-label="New lane">${MENU_ICON.plus}</button>` : ""}${maxButton(big)}</div>`;
  if (d.off) return `<div class="teamlog worklanes" data-name="~worklanes">${head}<div class="blank">Lanes are off: the delivery lead's Lanes rule, on the Roles pane, turns them on</div></div>`;
  if (!lanes.length) return `<div class="teamlog worklanes" data-name="~worklanes">${head}<div class="blank">${esc(d.error || "Reading the lanes…")}</div></div>`;
  const pl = wlPop && lanes.find(l => l.name === wlPop.lane), pop = !wlPop ? ""
    : wlPop.kind === "edit" ? (pl && wlSettable(pl) ? wlForm(pl) : "") : wlPop.kind === "new" ? (newBtn ? wlAsk() : "") : !pl || !wlEditable(pl) ? "" : wlAsk();
  const html = `<div class="teamlog worklanes" data-name="~worklanes">${head}${pop}${wlSaid ? `<div class="wlsaid" role="alert">${esc(wlSaid)}${wlBtn("unsay", "Dismiss", MENU_ICON.close)}</div>` : ""}
    ${wlView === "agent" ? wlByAgent(lanes) : wlView === "now" ? wlByNow(d, lanes) : wlView === "day" ? wlByDay(lanes) : `<div class="wlcols">${lanes.map(l => wlCol(d, l)).join("")}</div>`}</div>`;
  // fitted again only when the lanes are drawn differently, or a Lanes pane is new or resized (harness#558): fitting reads
  // every lane body's size, which had each of the page's redraws lay the whole page out again
  if (html !== wlLastHtml) { wlLastHtml = html; requestAnimationFrame(wlFit); }
  else requestAnimationFrame(() => { if ([...document.querySelectorAll(".worklanes")].some(p => !wlFitted.has(p))) wlFit(); });
  return html;
}
let wlLastHtml = "";
const wlFitted = new WeakSet();   // the Lanes panes fitted, and watched for a change of size
const wlSized = new ResizeObserver(() => requestAnimationFrame(wlFit));
// Where each lane, and the columns, were scrolled to: a redraw puts them back. Each lane's body carries its own data-key
// ("lane:NAME") as well, because the page's own scroll keeper (scrollKey) tells scrolled parts apart by pane, class and key.
const wlScroll = new Map();
const wlSeen = new WeakSet();   // the lane bodies already on the page
// a lane's edges: faded, with its jump button, where there is more past them
function wlEdges(b) {
  const sc = b.parentElement, top = b.scrollTop > 1, bot = b.scrollTop + b.clientHeight < b.scrollHeight - 1;
  sc.classList.toggle("ftop", top); sc.classList.toggle("fbot", bot);
}
document.addEventListener("scroll", e => {
  const t = e.target;
  if (t.matches?.(".worklanes .wlbody")) { wlScroll.set(t.closest(".wlcol")?.dataset.lane, t.scrollTop); wlEdges(t); }
  else if (t.matches?.(".worklanes .wlcols")) wlScroll.set("", t.scrollLeft);
}, true);
function wlFit() {
  document.querySelectorAll(".worklanes").forEach(p => { if (!wlFitted.has(p)) { wlFitted.add(p); wlSized.observe(p); } });
  document.querySelectorAll(".worklanes .wlcols").forEach(c => { if (wlScroll.has("")) c.scrollLeft = wlScroll.get(""); });
  // a popover for one lane sits under that lane's head, kept inside the pane
  document.querySelectorAll(".worklanes > .wlpop[data-lane]").forEach(pop => {
    const pane = pop.parentElement, col = pane.querySelector(`.wlcol[data-lane="${CSS.escape(pop.dataset.lane)}"]`), h = col?.querySelector(".wllh");
    if (!h) return;
    const P = pane.getBoundingClientRect(), H = h.getBoundingClientRect();
    pop.style.top = `${H.bottom - P.top + 4}px`;
    pop.style.maxHeight = `${Math.max(120, P.bottom - H.bottom - 12)}px`;   // a tall form scrolls within the pane, never cut off
    pop.style.left = `${Math.max(6, Math.min(H.left - P.left, P.width - pop.offsetWidth - 6))}px`;
  });
  // a lane's scroll is put back only on a body the redraw made new: one kept in place keeps its own, never written to
  document.querySelectorAll(".worklanes .wlcol .wlbody").forEach(b => {
    if (!wlSeen.has(b)) { wlSeen.add(b); b.scrollTop = wlScroll.get(b.closest(".wlcol").dataset.lane) || 0; }
    wlEdges(b);
  });
}
addEventListener("resize", () => requestAnimationFrame(wlFit));

// The phone's Lanes tab: the desktop's three views, by lane as a card per lane, highest priority first.
function wlPhone() {
  const d = S?.worklanes || {}, lanes = d.lanes || [];
  if (d.off) return `<div class="ph-pane worklanes wlph"><div class="blank">Lanes are off</div></div>`;
  if (!lanes.length) return `<div class="ph-pane worklanes wlph"><div class="blank">${esc(d.error || "Reading the lanes…")}</div></div>`;
  const card = l => {
    const p = wlParts(l), open = wlPhOpen.has(l.name), name = esc(l.name);
    if (!p.items.length) return `<div class="wlpc wlp-${esc(l.priority)}${wlFb(l) ? " wlfb" : ""}"${wlColourStyle(l)}><div class="wlph1">${wlIcon(l)}<span class="wlnm">${name}</span>${wlPrio(l.priority)}<span class="wlpill">empty</span></div></div>`;
    const lines = p.doing.map(it => `<div class="wlpl"><span class="wllbl">Doing</span>${wlAv(it.who)}${wlKey(d, it.key)}<span class="wlttl">${esc(WL_STEP_WORD[it.step] || it.step || "building")} · ${esc(it.title)}</span></div>`);
    const blk = p.due.filter(wlBlock);
    if (!open && p.next) lines.push(`<div class="wlpl wlplnx"><span class="wllbl">Next</span>${wlKey(d, p.next.key)}<span class="wlttl">${esc(p.next.title)}</span></div>`);
    if (!open && blk.length) lines.push(`<div class="wlpl wlplst"><span class="wllbl">Stuck</span><span class="wlttl">${blk.length} blocked: ${esc(blk.map(i => i.key).join(", "))}</span></div>`);
    const body = open ? `<div class="wlpopen">${wlDueRows(d, l, p, false)}</div>` : "";
    return `<div class="wlpc wlp-${esc(l.priority)}${wlFb(l) ? " wlfb" : ""}${open ? " on" : ""}"${wlColourStyle(l)} data-wl="phopen" data-lane="${name}" role="button" tabindex="0" aria-expanded="${open}">${wlHead(d, l, p, "wlplh")}${lines.join("")}${body}</div>`;
  };
  return `<div class="ph-pane worklanes wlph"><div class="wlphh"><b>Lanes</b><span class="wlsum">${wlSum(lanes)}</span>${wlViewSeg()}</div>${wlSaid ? `<div class="wlsaid" role="alert">${esc(wlSaid)}</div>` : ""}${wlView === "agent" ? `<div class="wlphx">${wlByAgent(lanes)}</div>` : wlView === "now" ? wlByNow(d, lanes) : wlView === "day" ? wlByDay(lanes) : `<div class="wlpcs">${lanes.map(card).join("")}</div>`}</div>`;
}

// one `work-queue lane` command, through the page; a refusal shows above the lanes
async function wlDo(what, ...args) {
  while (wlBusy) { if (!["move", "reorder", "restore"].includes(what)) return false; await wlDone; }   // these wait their turn; a second click on anything else is not a second change
  wlBusy = true; let done; wlDone = new Promise(ok => { done = ok; });
  const r = await fetch("/api/worklanes", {method: "POST", headers: {"Content-Type": "application/json", "X-Team-Say": "1"},
    body: JSON.stringify({do: what, args: args.map(String)})}).catch(() => null);
  const text = r ? await r.text() : "the page did not answer";
  wlBusy = false; done();
  wlSaid = r && r.ok ? "" : "Not changed: " + text.trim();
  await load(); draw();
  return !!(r && r.ok);
}
// A change shown as it is asked for, before the server has answered, which a busy machine can take seconds to do: the
// ticket in the lane named (before or after another, else at its end), or in none. The answer draws the lanes as they are.
function wlShow(key, to, side, other) {
  const from = wlHeldBy(key), dst = wlLanes().find(l => l.name === to), it = from?.items.find(i => i.key === key); if (!it) return;
  from.items = from.items.filter(i => i !== it);
  if (dst) { const at = other ? dst.items.findIndex(i => i.key === other) : -1; dst.items.splice(at < 0 ? dst.items.length : at + (side === "--after" ? 1 : 0), 0, it); }
  draw();
}
// a ticket taken out of its lane, with ten seconds to say it was not meant
async function wlTakeOut(key) {
  const lane = wlHeldBy(key)?.name; if (wlBusy || !lane) return;
  const gone = wlDo("remove", key); wlShow(key, "");
  wlToast(`${key} taken out of ${lane}`, "Undo", async () => { await gone; if (!await wlDo("restore", key)) wlToast(wlSaid || `${key} was not put back`); });
  if (!await gone) wlToast(wlSaid || `${key} was not taken out`);
}
// a line at the foot of the page for ten seconds, with one thing to press
let wlToastOff = 0;
function wlToast(words, button, act) {
  document.querySelector(".wltoast")?.remove(); clearTimeout(wlToastOff);
  const el = document.createElement("div"); el.className = "wltoast"; el.setAttribute("role", "status");
  el.innerHTML = `<span>${esc(words)}</span>${button ? `<button type="button">${esc(button)}</button>` : ""}<i></i>`;
  const b = el.querySelector("button"); if (b) b.onclick = () => { el.remove(); clearTimeout(wlToastOff); act(); };
  document.body.append(el); wlToastOff = setTimeout(() => el.remove(), 10000);
}
// One of a lane's settings saved as it is changed, as the page saves everything: a click (icon, priority, lead) at once,
// a typed one (name, min, max) when it is left or Enter is pressed. A renamed lane keeps its settings open.
async function wlSet(lane, what, v) {
  const l = wlLanes().find(x => x.name === lane);
  if (!l) return;
  v = String(v ?? "").trim();
  if (what === "name" && (!v || v === lane)) { delete wlDraft["e:name"]; return draw(); }
  if (await wlDo("edit", lane, "--" + what, v)) {
    delete wlDraft["e:" + what];
    if (what === "name" && wlPop?.lane === lane) wlPop.lane = v;
    draw();
  }
}
const wlClearDraft = pre => Object.keys(wlDraft).forEach(k => { if (k.startsWith(pre)) delete wlDraft[k]; });
// A ticket moved up or down its lane's Due: just before the one above it, or just after the one below
// A ticket put in a lane from its thread's menu, or moved to another: what its item says, and the lanes to pick from.
// What the Lanes pane would say of it (not changed, and why) is said here, as the pane may not be on the screen.
const wlHeldBy = key => wlLanes().find(l => (l.items || []).some(i => i.key === key));
window.wlLaneWords = key => { const l = wlHeldBy(key); return l ? `Move to another lane… (in ${l.name})` : "Add to a lane…"; };
window.wlLaneMenu = (anchor, key) => {
  const now = wlHeldBy(key), lanes = wlLanes().filter(wlEditable);
  wlMenu(anchor, "wllane:" + key, now ? `Move ${key} to` : `Add ${key} to`, [["", lanes.map(l => [l.name, l.name])]], now?.name, async to => {
    if (to === now?.name) return;
    const ok = now ? await wlDo("move", key, "--to", to) : await wlDo("add", to, key);
    if (!ok || wlSaid) alert(wlSaid || "Not changed: another change to the lanes is being made. Try again in a moment.");
  });
};
function wlMove(key, by) {
  const l = wlLanes().find(x => (x.items || []).some(i => i.key === key));
  if (!l) return;
  const due = wlParts(l).due.map(i => i.key), to = due[due.indexOf(key) + by];
  if (to) wlDo("reorder", key, by < 0 ? "--before" : "--after", to);
}
async function wlAct(b) {
  const w = b.dataset.wl, lane = b.dataset.lane, key = b.dataset.key;
  if (w === "stage") { wlStage.get(lane) === b.dataset.stage ? wlStage.delete(lane) : wlStage.set(lane, b.dataset.stage); return draw(); }
  if (w === "relfold") { wlRelFold.has(lane) ? wlRelFold.delete(lane) : wlRelFold.add(lane); return draw(); }
  if (w === "blkonly") { wlBlkOnly.has(lane) ? wlBlkOnly.delete(lane) : wlBlkOnly.add(lane); wlShut.delete(lane + "\tDue"); return draw(); }
  if (w === "secfold") { const k = lane + "\t" + b.dataset.sec; wlShut.has(k) ? wlShut.delete(k) : wlShut.add(k); return draw(); }
  if (w === "fold") { wlFold.has(lane) ? wlFold.delete(lane) : wlFold.add(lane); return draw(); }
  if (w === "dayfold") { const k = b.dataset.fk; wlDayOpen.has(k) ? wlDayOpen.delete(k) : wlDayOpen.add(k); return wlRedraw(); }
  if (w === "akey") { wlKeyOpen = !wlKeyOpen; return wlRedraw(); }
  if (w === "view") { wlView = b.dataset.v; localStorage.setItem("wlview", wlView); return wlRedraw(); }
  if (w === "jump") { const bd = b.closest(".wlscr")?.querySelector(".wlbody"); return bd?.scrollTo({top: b.dataset.to === "top" ? 0 : bd.scrollHeight, behavior: "smooth"}); }
  if (w === "rail") {
    const l = wlLanes().find(x => x.name === lane);
    const p = l && wlParts(l);
    wlRails[lane] = l && wlIsRail(l, p) ? "open" : "shut";
    if (wlRails[lane] === "shut") wlRailSeen[lane] = p ? p.doing.map(i => i.key) : []; else delete wlRailSeen[lane];
    wlRailSave();
    return draw();
  }
  if (w === "phopen") { wlPhOpen.has(lane) ? wlPhOpen.delete(lane) : wlPhOpen.add(lane); return phoneDraw(); }
  if (w === "unsay") { wlSaid = ""; return draw(); }
  if (w === "close") { wlPop = null; wlClearDraft("e:"); wlClearDraft("a:"); return draw(); }
  if (w === "dropask" || w === "dropno") { wlDropAsk = w === "dropask" ? lane : ""; return draw(); }
  if (w === "drop") { if (await wlDo("drop", lane)) { wlPop = null; wlDropAsk = ""; draw(); } return; }
  if (w === "edit") { wlDropAsk = ""; wlPop = wlPop?.kind === "edit" && wlPop.lane === lane ? null : {kind: "edit", lane}; wlClearDraft("e:"); return draw(); }
  if (w === "new") { wlPop = wlPop?.kind === "new" ? null : {kind: "new"}; wlClearDraft("a:"); return draw(); }
  if (w === "hold" || w === "wait-owner") { wlPop = {kind: w, lane, key}; wlClearDraft("a:"); return draw(); }
  if (w === "icon") return wlSet(wlPop?.lane, "icon", b.dataset.icon);
  if (w === "colour") return wlSet(wlPop?.lane, "colour", b.dataset.c);
  if (w === "line") return wlSet(wlPop?.lane, "line", b.dataset.l);
  if (w === "prio") return wlSet(wlPop?.lane, "priority", b.dataset.p);
  if (w === "leadmenu") {
    const l = wlLanes().find(x => x.name === lane);
    return wlMenu(b, "wllead", "Lead", [["Roles", wlSoleRoles()], ["Everyone", wlPeople().map(a => [a.name, shown(a.name), a])]],
      l?.lead ?? "delivery-lead", v => wlSet(lane, "lead", v));
  }
  // the lane's developers as the page's filter menus pick: every developer ticked or not, the menu open until clicked away
  if (w === "devmenu") {
    const on = new Set(wlLanes().find(x => x.name === lane)?.agents || []);
    return filterMenu(b, wlPeople().filter(a => a.role === "dev").map(a => [a.name, shown(a.name), face(a, "")]), () => [...on],
      v => `${on.has(v) ? "Take" : "Put"} ${shown(v)} ${on.has(v) ? "off" : "on"} ${lane}`,
      async v => {   // ticked at once; put back as it was when the lane refuses the change (its maximum, say)
        const off = on.delete(v); if (!off) on.add(v);
        if (!await wlDo(off ? "unassign" : "assign", lane, v)) {
          off ? on.add(v) : on.delete(v);
          menu.querySelector(`.mi[data-lane="${CSS.escape(v)}"] svg.tick`)?.classList.toggle("off", !on.has(v));
        }
      }, false, "Developers");
  }
  if (w === "up" || w === "down") return wlMove(key, w === "up" ? -1 : 1);
  if (w === "ask") {
    const q = wlPop, text = (wlDraft["a:text"] || "").trim();
    if (!q || !text) return;
    const ok = q.kind === "new" ? await wlDo("new", text)
      : await wlDo(q.kind, q.key, text);
    if (ok) { wlPop = null; wlClearDraft("a:"); draw(); }
    return;
  }
  if (w === "remove") return wlTakeOut(key);
  if (["release", "unwait"].includes(w)) return wlDo(w, key);
}
// A ticket anywhere on the pane (a Done row, a Doing card, a Due card or row) opens the Work page's card, over this pane,
// for it; its links, its buttons and its drag handle keep their own clicks.
// The phone pane keeps its own taps, but for the Now view's tiles and rows.
const WL_TICKET = ".worklanes:not(.wlph) :is(.wldr, .wldc, .wldn, .wlar)[data-key], .wlnow :is(.wlnt, .wlnr)[data-key]";
function wlTicket(e) {
  const t = e.target.closest?.(WL_TICKET);
  if (!t || e.target.closest("a, button, input, .wltools, [data-wl], .wlnow .wlstep") || typeof wkCardShow !== "function") return false;
  e.preventDefault(); e.stopPropagation();
  wkCardShow(t.dataset.key, typeof phoneOn === "function" && phoneOn() ? "" : "#main .teamlog.worklanes");   // over this pane, as a Work pane's own card is over it
  return true;
}
// a lane's settings close on a click anywhere outside them and the menus they open
document.addEventListener("click", e => {
  if (wlPop?.kind === "edit" && !e.target.closest?.(".wlform, #menu, [data-wl=edit]")) { wlPop = null; wlClearDraft("e:"); draw(); }
}, true);
document.addEventListener("click", e => {
  if (wlTicket(e)) return;
  const b = e.target.closest?.("[data-wl]");
  if (!b || !b.closest(".worklanes") || e.target.closest("a")) return;
  e.preventDefault();
  wlAct(b);
});
document.addEventListener("input", e => { const i = e.target.closest?.(".worklanes [data-draft]"); if (i) wlDraft[i.dataset.draft] = i.value; });
document.addEventListener("change", e => {   // a typed setting, saved when it is left or Enter is pressed
  const i = e.target.closest?.(".worklanes .wlform input[data-draft^='e:']");
  if (i && wlPop?.kind === "edit") wlSet(wlPop.lane, i.dataset.draft.slice(2), i.value);
});
document.addEventListener("keydown", e => {
  if (!e.target.closest?.(".worklanes")) return;
  if ((e.key === "Enter" || e.key === " " && e.target.matches(".wlnow [data-key]")) && e.target.matches(WL_TICKET) && wlTicket(e)) return;
  if (e.key === "Escape" && wlPop) { e.preventDefault(); wlPop = null; wlClearDraft("a:"); return draw(); }
  const role = e.target.closest("[role=button][data-wl]");
  if (role && (e.key === "Enter" || e.key === " ") && e.target === role) { e.preventDefault(); return wlAct(role); }
  const i = e.target.closest("input.wladdin, .wlask input");
  if (!i || e.key !== "Enter") return;
  e.preventDefault();
  if (i.closest(".wlask")) return wlAct({dataset: {wl: "ask"}});
  wlAddFrom(i, i.value);
});
// What was typed or pasted, as [id, title] pairs: one a line, the first word the work's id (as the ledger names it), any
// words after it the title; a line whose first word is not an id is passed over.
const WL_ID = /^[A-Za-z0-9][A-Za-z0-9_.#\/-]{0,254}$/;
function wlKeysIn(v) {
  const out = new Map();
  for (const line of v.split(/\n/)) { const [id, ...rest] = line.trim().split(/\s+/); if (id && WL_ID.test(id) && !out.has(id)) out.set(id, rest.join(" ")); }
  return [...out];
}
async function wlAddFrom(i, v) {
  const got = wlKeysIn(v.trim()), lane = i.dataset.lane;
  if (!got.length) { wlSaid = v.trim() ? `Not changed: no ticket id in "${v.trim().slice(0, 80)}"` : ""; return draw(); }
  i.value = ""; delete wlDraft[i.dataset.draft];
  wlAdding[lane] = got.map(([k]) => k); draw();   // shown under the box until the queue has them, which takes a few seconds
  try { for (const [k, title] of got) if (!await wlDo("add", lane, k, ...(title ? [title] : []))) return; }
  finally { delete wlAdding[lane]; draw(); }
}
document.addEventListener("paste", e => {
  const i = e.target.closest?.(".worklanes input.wladdin");
  const v = e.clipboardData?.getData("text") || "";
  if (!i || !wlKeysIn(v).length || i.value.trim()) return;
  e.preventDefault(); wlAddFrom(i, v);
});
// Dragging a ticket, a Due row or its handle or a Doing card: a line shows where it will go, between the two Due tickets
// the pointer is nearest, above the first or below the last, so nowhere in Due is a miss. On another lane's head, Doing or
// folded rail it goes at the end of that lane's Due; on its own lane's, to the top.
const wlDropAt = (c, e) => {
  const due = c.querySelector(".wldue"), own = c.dataset.lane === wlDrag.lane, rows = due?.classList.contains("wlshut") ? [] : [...c.querySelectorAll(".wldl .wldr")].filter(r => r.dataset.key !== wlDrag.key);
  if (!rows.length || !own && e.clientY < due.getBoundingClientRect().top) return null;
  const row = rows.find(r => { const b = r.getBoundingClientRect(); return e.clientY < b.top + b.height / 2; });
  return row ? {row, side: "--before"} : {row: rows.at(-1), side: "--after"};
};
const wlRowMark = t => { document.querySelectorAll(".worklanes :is(.wlinsb,.wlinsa)").forEach(x => x.classList.remove("wlinsb", "wlinsa")); t?.row.classList.add(t.side === "--before" ? "wlinsb" : "wlinsa"); };
const wlDropLane = e => {
  const c = wlDrag && e.target.closest?.(".worklanes .wlcol[data-lane]"), l = c && wlLanes().find(x => x.name === c.dataset.lane);
  return l && wlEditable(l) ? c : null;
};
const wlDropMark = c => document.querySelectorAll(".worklanes .wlcol.wldrop").forEach(x => x !== c && x.classList.remove("wldrop")) || c?.classList.add("wldrop");
// Dragging a lane by its head: onto another lane of its priority puts it before that one, or after it when dropped on
// its right half. Lanes go by priority first, and Next and Later stay last, so no other lane takes it.
const wlLaneDrop = e => {
  const c = wlDrag?.whole && e.target.closest?.(".worklanes .wlcol[data-lane]"), l = c && wlLanes().find(x => x.name === c.dataset.lane);
  const me = wlDrag?.whole && wlLanes().find(x => x.name === wlDrag.lane);
  if (!l || !me || l === me || wlFb(l) || l.priority !== me.priority) return null;
  const r = c.getBoundingClientRect();
  return {c, lane: l.name, after: e.clientX > r.left + r.width / 2};
};
const wlLaneMark = t => document.querySelectorAll(".worklanes .wlcol:is(.wldropl,.wldropr)").forEach(x => x.classList.remove("wldropl", "wldropr")) ||
  t?.c.classList.add(t.after ? "wldropr" : "wldropl");
document.addEventListener("dragstart", e => {
  const h = e.target.closest?.(".worklanes [data-lanedrag]");
  if (h) {
    wlDrag = {lane: h.dataset.lanedrag, whole: true};
    e.dataTransfer.effectAllowed = "move"; e.dataTransfer.setData("text/plain", h.dataset.lanedrag);
    return;
  }
  const g = e.target.closest?.(".worklanes :is(.wlgrip,.wldr,.wldc)[draggable]");
  if (!g) return;
  wlDrag = {key: g.dataset.key, lane: g.dataset.lane};
  e.dataTransfer.effectAllowed = "move"; e.dataTransfer.setData("text/plain", g.dataset.key);
  document.body.classList.add("wldragging");   // its buttons are put away, so neither what is dragged nor what it passes over carries them
  const row = g.closest(".wldr"); if (row && row !== g) e.dataTransfer.setDragImage(row, 20, 10);
});
document.addEventListener("dragover", e => {
  if (wlDrag?.whole) { const t = wlLaneDrop(e); wlLaneMark(t); if (t) e.preventDefault(); return; }
  const c = wlDropLane(e); if (wlDrag) { wlDropMark(c); wlRowMark(c && wlDropAt(c, e)); } if (c) e.preventDefault();
});
document.addEventListener("drop", e => {
  if (wlDrag?.whole) {
    const t = wlLaneDrop(e), lane = wlDrag.lane;
    wlLaneMark(null); wlDrag = null;
    if (t) { e.preventDefault(); wlDo("order", lane, t.after ? "--after" : "--before", t.lane); }
    return;
  }
  const c = wlDropLane(e);
  wlDropMark(null); wlRowMark(null); document.body.classList.remove("wldragging");
  if (!c) return;
  e.preventDefault();
  const drag = wlDrag, t = wlDropAt(c, e); wlDrag = null;
  const to = c.dataset.lane, at = t ? [t.side, t.row.dataset.key] : [];
  if (to === drag.lane && !t) return;   // the only ticket in its lane
  if (to === drag.lane) wlDo("reorder", drag.key, ...at); else wlDo("move", drag.key, "--to", to, ...at);
  wlShow(drag.key, to, ...at);
});
document.addEventListener("dragend", () => { wlDrag = null; wlDropMark(null); wlLaneMark(null); wlRowMark(null); document.body.classList.remove("wldragging"); });
COMPONENT_PANES.worklanes = {...COMPONENT_PANES.worklanes, html: big => wlHtml(big), phone: {tab: "lanes", html: () => wlPhone()}};

// On the Now view a moment's rest on an agent's chip gives the agent's menu, as a face does in the Work pane, going
// again when the pointer leaves both
let wlNowRest = null;
document.addEventListener("mouseover", e => {
  const f = e.target.closest?.(".wlnow .wlstep[data-menu-name]");
  if (f === wlNowRest) return;
  if (wlNowRest) { clearTimeout(menuShow); if (menu.dataset.rested) menuOff(); }
  wlNowRest = f;
  if (!f || touched || phoneOn()) return;
  menuRest(f, () => agentMenu(f, f.dataset.menuName, true, true));
});
