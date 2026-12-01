// The Windows 98 theme's touches CSS cannot make on its own, made only while it is the theme picked (the root's
// data-theme; under another theme the classes it left do nothing): which agent tab is the picked one (the page keeps it
// in localStorage under "tab:" + the row's data-sec, falling back to the first); whether a role colour behind a name
// takes black or white text, from the background it is actually painted on; and which buttons hold an icon or one glyph
// and no words. All are put back after every redraw.
(() => {
  const ink = bg => {   // a computed rgb() background: black text on a light one, white on a dark one, nothing when see-through
    const m = String(bg).match(/[\d.]+/g);
    if (!m || m.length < 3 || (m.length > 3 && +m[3] < .5)) return "";
    const [r, g, b] = m.slice(0, 3).map(v => v / 255).map(v => v <= .03928 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4);
    return .2126 * r + .7152 * g + .0722 * b > .3 ? "w98-ink-dark" : "w98-ink-light";
  };
  const mark = () => {
    if (document.documentElement.dataset.theme !== "win98") return;
    document.querySelectorAll(".tabbar:not(.icontabs):not(.chrtabs)").forEach(bar => {
      let want = ""; try { want = localStorage.getItem("tab:" + bar.dataset.sec) || ""; } catch (e) {}
      const tabs = [...bar.querySelectorAll(":scope > button[data-tab]")], sel = tabs.find(t => t.dataset.tab === want) || tabs[0];
      tabs.forEach(t => t.classList.toggle("w98-sel", t === sel));
    });
    document.querySelectorAll("button, .fbtn, .maxbtn, .wkpresent, .fyclear, .wkcopy").forEach(b => {
      const icon = b.textContent.trim().length <= 1;   // an icon, or one glyph such as "?"
      if (b.classList.contains("w98-icon") !== icon) b.classList.toggle("w98-icon", icon);
    });
    document.querySelectorAll(".name, .who").forEach(n => {
      const want = ink(getComputedStyle(n).backgroundColor);
      if (want && !n.classList.contains(want)) { n.classList.remove("w98-ink-dark", "w98-ink-light"); n.classList.add(want); }
    });
  };
  let queued = false;
  new MutationObserver(() => { if (!queued) { queued = true; requestAnimationFrame(() => { queued = false; mark(); }); } })
    .observe(document.documentElement, {childList: true, subtree: true});
  addEventListener("click", () => requestAnimationFrame(mark), true);
  mark();
})();
