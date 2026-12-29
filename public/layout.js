// Today screen layout: drag boxes to move them, drag the corner to resize, hide what you don't need.
// The layout is saved on this device straight away and to your account (profiles.layout) so it
// follows you to other devices.

const WIDGETS = {
  news: "News",
  calendar: "Calendar",
  weather: "Weather",
  sports: "Sports",
  household: "Household",
  stocks: "Stocks",
  solar: "Solar",
  music: "Music",
  automation: "Automation",
};
const DEFAULT = {
  v: 2,
  order: ["news", "calendar", "weather", "sports", "household", "stocks", "solar", "music", "automation"],
  w: { news: 4, calendar: 4, weather: 4, sports: 4, household: 4, stocks: 4, solar: 4, music: 4, automation: 4 },
  h: {},
  hidden: [],
  colors: {},
};
// Card background colours. Each name has a light and a dark shade in style.css.
export const CARD_COLORS = [
  ["", "Default"], ["slate", "Slate"], ["blue", "Blue"], ["teal", "Teal"], ["green", "Green"],
  ["amber", "Amber"], ["orange", "Orange"], ["red", "Red"], ["pink", "Pink"], ["purple", "Purple"],
];
const COLOR_NAMES = new Set(CARD_COLORS.map((c) => c[0]).filter(Boolean));
const COLS = 12, MIN_W = 3, MIN_H = 110, MAX_H = 1400;
const KEY = "routine-layout";

let store, board, layout, saveTimer, editing = false;
const clone = (x) => JSON.parse(JSON.stringify(x));

function normalise(l) {
  const out = clone(DEFAULT);
  if (l && typeof l === "object" && l.v === DEFAULT.v) {
    const known = (id) => id in WIDGETS;
    if (Array.isArray(l.order)) {
      out.order = l.order.filter(known);
      // boxes added since this layout was saved go where they'd be in the default layout
      for (const id of DEFAULT.order) if (!out.order.includes(id)) out.order.push(id);
    }
    if (l.w) for (const [k, v] of Object.entries(l.w)) if (known(k)) out.w[k] = Math.min(COLS, Math.max(MIN_W, Math.round(+v) || out.w[k]));
    if (l.h) for (const [k, v] of Object.entries(l.h)) if (known(k) && +v) out.h[k] = Math.min(MAX_H, Math.max(MIN_H, Math.round(+v)));
    if (Array.isArray(l.hidden)) out.hidden = l.hidden.filter(known);
  }
  // colours survive any layout version
  if (l && l.colors && typeof l.colors === "object")
    for (const [k, v] of Object.entries(l.colors)) if (k in WIDGETS && COLOR_NAMES.has(v)) out.colors[k] = v;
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
    if (layout.colors[id]) el.dataset.bg = layout.colors[id]; else delete el.dataset.bg;
    if (!el.querySelector(":scope > .w-color")) el.append(colorButton(id));
  }
  renderTray();
}

// ---------- card colour picker (small 🎨 in the corner of every card) ----------
let colorPop = null;
function closeColorPop() { colorPop?.remove(); colorPop = null; }
function colorButton(id) {
  const b = document.createElement("button");
  b.type = "button"; b.className = "w-color"; b.title = "Change this card's colour"; b.setAttribute("aria-label", "Change card colour");
  b.textContent = "🎨";
  b.addEventListener("click", (e) => {
    e.preventDefault(); e.stopPropagation();
    const was = colorPop?.dataset.for;
    closeColorPop();
    if (was === id) return;
    const pop = document.createElement("div");
    pop.className = "color-pop"; pop.dataset.for = id;
    pop.setAttribute("role", "menu");
    for (const [key, name] of CARD_COLORS) {
      const sw = document.createElement("button");
      sw.type = "button"; sw.className = "swatch"; sw.title = name; sw.setAttribute("aria-label", name);
      if (key) sw.dataset.bg = key; else sw.classList.add("swatch-default");
      if ((layout.colors[id] || "") === key) sw.classList.add("on");
      sw.addEventListener("click", (ev) => {
        ev.preventDefault(); ev.stopPropagation();
        if (key) layout.colors[id] = key; else delete layout.colors[id];
        closeColorPop(); apply(); save();
      });
      pop.append(sw);
    }
    widgetEl(id).append(pop);
    colorPop = pop;
  });
  return b;
}
document.addEventListener("click", (e) => { if (colorPop && !colorPop.contains(e.target)) closeColorPop(); });
document.addEventListener("keydown", (e) => { if (e.key === "Escape") closeColorPop(); });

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
  reset.addEventListener("click", () => { if (confirm("Put every box back where it started?")) { layout = { ...clone(DEFAULT), colors: layout.colors }; apply(); save(); } });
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
