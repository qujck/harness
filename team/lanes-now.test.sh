#!/usr/bin/env bash
# lanes-now.test.sh — the lanes pane's Now view: which agent is on which ticket. Usage: bash team/lanes-now.test.sh
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
command -v node >/dev/null || { echo "skip  the Now view (no node)"; exit 0; }
node - "$HERE/components/lanes/component.js" <<'EOJ'
const fs = require("fs"), vm = require("vm");
let fails = 0;
const expect = (what, got, want) => { const ok = JSON.stringify(got) === JSON.stringify(want); fails += !ok;
  console.log(`${ok ? "ok  " : "FAIL"} ${what}${ok ? "" : `: got ${JSON.stringify(got)}, want ${JSON.stringify(want)}`}`); };
const src = fs.readFileSync(process.argv[2], "utf8");
const cut = (from, to) => { const a = src.indexOf(from), b = src.indexOf(to, a); if (a < 0 || b < 0) throw new Error(`no ${from}`); return src.slice(a, b); };
const items = [{key: "101", title: "One", state: "doing", who: "Dev"}, {key: "102", title: "Two", state: "doing", who: "Dev"},
  {key: "103", title: "Three", state: "doing", who: ""}, {key: "104", title: "Four", state: "doing", who: "Gone"}, {key: "105", title: "Five", state: "doing", who: ""}];
const agent = (name, ticket, more) => ({name, ticket, role: "dev", live: true, status: "waiting", since: 1, ...more});
const box = {S: {agents: [agent("Dev", "101"), agent("Tess", "105"), agent("Idle", "")], bench: []}, MENU_ICON: {bell: "", clock: ""}, WL_SYM: {},
  esc: x => String(x ?? ""), shown: x => x, wlNowFace: () => "", wlParts: l => ({doing: l.items}), wlPipe: () => ({}), wlStages: () => "", wlColour: () => "",
  wlPc: () => "", wlGlyph: () => "", wlKey: (d, k) => k, wlRef: () => "", wlName: k => "#" + k, WL_NOW_NO: ""};
vm.createContext(box);
vm.runInContext(cut("const wlIs =", "\n") + "\n" + cut("const WL_NOW_DOING", "// By day (owner").replace(/^const WL_NOW_NO.*$/m, ""), box);
const html = box.wlByNow({}, [{name: "L", items}]);
const [assigned, unassigned] = html.split(">Unassigned<"), keys = h => [...h.matchAll(/data-key="(\d+)"/g)].map(m => m[1]).sort();
const tile = k => assigned.split('class="wlnt"').find(t => t.includes(`data-key="${k}"`));
expect("the ticket its session names, every other one it has claimed, and a tester's are Assigned", keys(assigned), ["101", "102", "105"]);
expect("no name on it, or a name that is not live, is Unassigned", keys(unassigned), ["103", "104"]);
expect("a claimed one says which its agent is on now", [tile("102").includes("on #101 now"), tile("101").includes("on #")], [true, false]);
expect("an agent waiting on the owner is said so on the one it is on, not on all it holds", [tile("101").includes("waiting on you"), tile("102").includes("waiting on you")], [true, false]);
expect("an agent on tickets is not in the Free row; one on none is", [...html.split("wlnfree")[1].split("</div>")[0].matchAll(/data-menu-name="(\w+)"/g)].map(m => m[1]), ["Idle"]);
process.exit(fails ? 1 : 0);
EOJ
rc=$?; [ "$rc" -eq 0 ] && echo "all passed" || echo "FAILED"; exit "$rc"
