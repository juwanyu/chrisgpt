// Top nav: exactly one tab is lit, and it's whatever is on screen right now.
// Shared by the game page and the lab page (same markup on both).
const $ = (id) => document.getElementById(id);
const tabs = { play: $("nav-play"), study: $("study-open"), how: $("nav-how"), board: $("board-open") };
const shown = (id) => { const el = $(id); return !!el && !el.classList.contains("hidden"); };
const params = new URLSearchParams(location.search);

function current() {
  if (shown("board-modal")) return "board";
  if (document.body.classList.contains("lab")) return "how";
  if (params.has("study") || shown("picker") || shown("recall")) return "study";
  return "play";
}

function sync() {
  const now = current();
  for (const [name, el] of Object.entries(tabs)) {
    if (!el) continue;
    el.classList.toggle("on", name === now);
    if (name === now) el.setAttribute("aria-current", "page"); else el.removeAttribute("aria-current");
  }
}

// re-sync whenever a screen that owns a tab opens or closes
const watch = new MutationObserver(sync);
for (const id of ["board-modal", "picker", "recall"]) if ($(id)) watch.observe($(id), { attributes: true, attributeFilter: ["class"] });
sync();

// lab page links to "./?board": open the leaderboard once the boot screen is gone
if (params.has("board") && $("board-open")) {
  history.replaceState(null, "", location.pathname + location.hash);
  params.delete("board");
  const open = () => $("board-open").click();
  const boot = $("boot");
  if (!boot || boot.classList.contains("out")) setTimeout(open, 0);
  else new MutationObserver((_, o) => { if (boot.classList.contains("out")) { o.disconnect(); open(); } }).observe(boot, { attributes: true, attributeFilter: ["class"] });
}
