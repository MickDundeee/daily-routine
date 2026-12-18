// Today screen layout: drag boxes to move them, drag the corner to resize, hide what you don't need.
// The layout is saved on this device straight away and to your account (profiles.layout) so it
// follows you to other devices.

const WIDGETS = {
  summary: "Morning summary",
  weather: "Weather",
  coming: "Coming up",
  routine: "Today's routine",
  sport: "Sport",
  news: "AI video news",
  stocks: "Stocks",
  household: "Household",
  shopping: "Shopping list",
  food: "Meal plan",
  birthdays: "Birthdays",
};
const DEFAULT = {
  v: 1,
  order: ["summary", "weather", "coming", "routine", "sport", "news", "stocks", "household", "food", "birthdays", "shopping"],
  w: { summary: 12, weather: 8, coming: 4, routine: 8, sport: 4, news: 6, stocks: 6, household: 4, shopping: 4, food: 4, birthdays: 4 },
  h: {},
  hidden: ["shopping"],
};
const COLS = 12, MIN_W = 3, MIN_H = 120, MAX_H = 1400;
const KEY = "routine-layout";

let store, board, layout, saveTimer, editing = false;
const clone = (x) => JSON.parse(JSON.stringify(x));

function normalise(l) {
  const out = clone(DEFAULT);
  if (l && typeof l === "object") {
    const known = (id) => id in WIDGETS;
    if (Array.isArray(l.order)) {
      out.order = l.order.filter(known);
      // boxes added since this layout was saved go where they'd be in the default layout
      for (const id of DEFAULT.order) if (!out.order.includes(id)) {
        const at = id === "household" ? out.order.indexOf("shopping") : -1;
        if (at >= 0) out.order.splice(at, 0, id); else out.order.push(id);
      }
    }
    if (l.w) for (const [k, v] of Object.entries(l.w)) if (known(k)) out.w[k] = Math.min(COLS, Math.max(MIN_W, Math.round(+v) || out.w[k]));
    if (l.h) for (const [k, v] of Object.entries(l.h)) if (known(k) && +v) out.h[k] = Math.min(MAX_H, Math.max(MIN_H, Math.round(+v)));
    if (Array.isArray(l.hidden)) out.hidden = l.hidden.filter(known);
    // Household now holds the shopping list, so the separate box starts hidden
    if (Array.isArray(l.order) && !l.order.includes("household") && !out.hidden.includes("shopping")) out.hidden.push("shopping");
  }
  return out;
}

function save() {
  localStorage.setItem(KEY, JSON.stringify(layout));
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => store.updateProfile({ layout }).catch((e) => console.warn("layout not saved to account", e)), 800);
}

function widgetEl(id) { return board.querySelector(`.widget[data-w="${id}"]`); }

function apply() {
  for (const id of layout.order) {
    const el = widgetEl(id);
    if (!el) continue;
    board.append(el);
    el.style.setProperty("--span", layout.w[id] || 4);
    if (layout.h[id]) { el.style.height = layout.h[id] + "px"; el.classList.add("fixed-h"); }
    else { el.style.height = ""; el.classList.remove("fixed-h"); }
    el.hidden = layout.hidden.includes(id);
  }
  renderTray();
}

// ---------- edit mode ----------
function tools(id) {
  const btn = (label, title, fn) => {
    const b = document.createElement("button");
    b.type = "button"; b.className = "w-btn"; b.title = title; b.textContent = label;
    b.addEventListener("click", (e) => { e.preventDefault(); e.stopPropagation(); fn(); });
    return b;
  };
  const bar = document.createElement("div");
  bar.className = "w-tools";
  const handle = document.createElement("span");
  handle.className = "w-handle"; handle.title = "Drag to move"; handle.textContent = "⠿";
  handle.addEventListener("pointerdown", (e) => startMove(e, id));
  const name = document.createElement("span");
  name.className = "w-name"; name.textContent = WIDGETS[id];
  bar.append(handle, name,
    btn("↑", "Move up", () => nudge(id, -1)),
    btn("↓", "Move down", () => nudge(id, 1)),
    Object.assign(btn("−", "Narrower", () => setW(id, (layout.w[id] || 4) - 1)), { className: "w-btn w-width" }),
    Object.assign(btn("+", "Wider", () => setW(id, (layout.w[id] || 4) + 1)), { className: "w-btn w-width" }),
    btn("↕", "Back to automatic height", () => { delete layout.h[id]; apply(); save(); }),
    btn("✕", "Hide this box", () => { layout.hidden.push(id); apply(); save(); }));
  const grip = document.createElement("span");
  grip.className = "w-resize"; grip.title = "Drag to resize";
  grip.addEventListener("pointerdown", (e) => startResize(e, id));
  return [bar, grip];
}

function nudge(id, dir) {
  const vis = layout.order.filter((x) => !layout.hidden.includes(x));
  const i = vis.indexOf(id), j = i + dir;
  if (j < 0 || j >= vis.length) return;
  const a = layout.order.indexOf(id), b = layout.order.indexOf(vis[j]);
  [layout.order[a], layout.order[b]] = [layout.order[b], layout.order[a]];
  apply(); save();
}
function setW(id, w) { layout.w[id] = Math.min(COLS, Math.max(MIN_W, w)); apply(); save(); }

function startMove(e, id) {
  e.preventDefault();
  const el = widgetEl(id);
  el.classList.add("dragging");
  const move = (ev) => {
    const others = [...board.querySelectorAll(".widget:not([hidden]):not(.dragging)")];
    let target = null, after = false;
    for (const o of others) {
      const r = o.getBoundingClientRect();
      if (ev.clientX >= r.left && ev.clientX <= r.right && ev.clientY >= r.top && ev.clientY <= r.bottom) {
        target = o;
        after = r.width > board.clientWidth * 0.9 ? ev.clientY > r.top + r.height / 2 : ev.clientX > r.left + r.width / 2;
        break;
      }
    }
    if (target) target[after ? "after" : "before"](el);
    // keep the page scrolling while dragging near the edges
    if (ev.clientY < 60) window.scrollBy(0, -12); else if (ev.clientY > innerHeight - 60) window.scrollBy(0, 12);
  };
  const up = () => {
    el.classList.remove("dragging");
    removeEventListener("pointermove", move); removeEventListener("pointerup", up); removeEventListener("pointercancel", up);
    const shown = [...board.querySelectorAll(".widget")].map((w) => w.dataset.w);
    layout.order = shown;
    apply(); save();
  };
  addEventListener("pointermove", move); addEventListener("pointerup", up); addEventListener("pointercancel", up);
}

function startResize(e, id) {
  e.preventDefault(); e.stopPropagation();
  const el = widgetEl(id);
  const r0 = el.getBoundingClientRect();
  const gap = parseFloat(getComputedStyle(board).columnGap) || 0;
  const grid = getComputedStyle(board).display === "grid" && getComputedStyle(board).gridTemplateColumns.split(" ").length > 1;
  const colW = (board.clientWidth - gap * (COLS - 1)) / COLS;
  const x0 = e.clientX, y0 = e.clientY;
  el.classList.add("resizing");
  const move = (ev) => {
    if (grid) {
      const span = Math.round((r0.width + (ev.clientX - x0) + gap) / (colW + gap));
      const w = Math.min(COLS, Math.max(MIN_W, span));
      if (w !== layout.w[id]) { layout.w[id] = w; el.style.setProperty("--span", w); }
    }
    const hgt = Math.min(MAX_H, Math.max(MIN_H, Math.round((r0.height + ev.clientY - y0) / 10) * 10));
    layout.h[id] = hgt; el.style.height = hgt + "px"; el.classList.add("fixed-h");
  };
  const up = () => {
    el.classList.remove("resizing");
    removeEventListener("pointermove", move); removeEventListener("pointerup", up); removeEventListener("pointercancel", up);
    save();
  };
  addEventListener("pointermove", move); addEventListener("pointerup", up); addEventListener("pointercancel", up);
}

function renderTray() {
  const tray = document.getElementById("board-tray");
  if (!tray) return;
  tray.replaceChildren();
  if (!editing) return;
  const label = document.createElement("span");
  label.className = "muted small";
  label.textContent = layout.hidden.length ? "Hidden boxes:" : "Drag ⠿ to move a box, drag its corner to resize.";
  tray.append(label);
  for (const id of layout.hidden) {
    const b = document.createElement("button");
    b.type = "button"; b.className = "pill"; b.textContent = "+ " + WIDGETS[id];
    b.addEventListener("click", () => { layout.hidden = layout.hidden.filter((x) => x !== id); apply(); save(); });
    tray.append(b);
  }
  const reset = document.createElement("button");
  reset.type = "button"; reset.className = "pill"; reset.textContent = "Reset layout";
  reset.addEventListener("click", () => { if (confirm("Put every box back where it started?")) { layout = clone(DEFAULT); apply(); save(); } });
  tray.append(reset);
}

function setEditing(on) {
  editing = on;
  board.classList.toggle("editing", on);
  document.getElementById("arrange-btn").textContent = on ? "✓ Done" : "✎ Arrange";
  for (const el of board.querySelectorAll(".widget")) {
    el.querySelectorAll(":scope > .w-tools, :scope > .w-resize").forEach((x) => x.remove());
    if (on) { const [bar, grip] = tools(el.dataset.w); el.prepend(bar); el.append(grip); }
  }
  renderTray();
}
export const isArranging = () => editing;

export async function initLayout(s) {
  store = s;
  board = document.getElementById("board");
  let local = null;
  try { local = JSON.parse(localStorage.getItem(KEY) || "null"); } catch { /* ignore */ }
  layout = normalise(local);
  apply();
  document.getElementById("arrange-btn").addEventListener("click", () => setEditing(!editing));
  try {
    const p = await store.getProfile();
    if (p?.layout) { layout = normalise(p.layout); localStorage.setItem(KEY, JSON.stringify(layout)); apply(); }
  } catch { /* keep the local layout */ }
}
