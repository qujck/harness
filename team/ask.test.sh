#!/usr/bin/env bash
# Tests how the team page reads a prompt open in an agent's pane that has no footer and unnumbered options (Claude
# Code's offer to use the browser): its own options, and nothing read into a pane with no prompt; and screens captured
# from a pane (ask-fixtures/), whose footer Claude Code writes in either case. No pane is read.
#
#   bash team/ask.test.sh
set -uo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PYTHONDONTWRITEBYTECODE=1 AGENT_WEB_COMPONENTS="" python3 - "$HERE" <<'EOF'
import importlib.machinery, importlib.util, os, sys
loader = importlib.machinery.SourceFileLoader("agents_web", os.path.join(sys.argv[1], "lib", "agents_web.py"))
web = importlib.util.module_from_spec(importlib.util.spec_from_loader("agents_web", loader))
sys.modules["agents_web"] = web
loader.exec_module(web)
fails = 0
def expect(what, got, want):
    global fails
    print("ok  " if got == want else "FAIL", what, "" if got == want else f"\n     got {got!r}, want {want!r}")
    fails += got != want
def screen(text):
    web.run = lambda *a, **k: text
    return web.ask_of("%0", None)

said = "  Two checks wait:\n\n  1. the first list\n  2. the second half\n\n"
rule = "─" * 120 + "\n"
ask = screen(said + rule + """ Claude wants to use your browser

  This task could use your Chrome browser.

    Install extension  Opens the install page in Chrome
  ❯ Not now            Continue without browser tools
    Don't ask again    Revisit anytime with /chrome
""") or {"options": [], "text": ""}
expect("a prompt with no footer: its own three options, not the list said before it", [o["label"] for o in ask["options"]], ["Install extension", "Not now", "Don't ask again"])
expect("  a choice by cursor, on the second", (bool(ask.get("select")), ask.get("cursor")), (True, 2))
expect("  each option's description is kept in its text", "Continue without browser tools" in ask["text"], True)
def fixture(name):
    with open(os.path.join(sys.argv[1], "ask-fixtures", name)) as f:
        return screen(f.read()) or {"options": [], "text": ""}
ask = fixture("login-method-lowercase-footer.txt")
expect("the /login method menu, its footer in lower case (esc to cancel): its three numbered options",
       [o["label"].split(" ·")[0] for o in ask["options"]], ["Claude account with subscription", "Anthropic Console account", "3rd-party platform"])
ask = fixture("login-code-lowercase-footer.txt")
expect("the /login web address and code field, its footer in lower case: the address shown, no options",
       (ask["options"], "https://claude.ai/oauth/authorize?code=true&state=example" in ask["text"], "Paste code here" in ask["text"]),
       ([], True, True))
expect("a pane with a draft in its box is no prompt", screen("  The second half waits.\n\n" + rule + "❯ do the second half first\n" + rule + "  ⏵⏵ auto mode on (shift+tab to cycle)\n"), None)
sys.exit(1 if fails else 0)
EOF
