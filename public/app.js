import { createStore, isDemo, todayKey, isoWeekday } from "./store.js";
import { initSections, renderCards, openPanel, sectionLabel } from "./sections.js";
import { initLayout } from "./layout.js";

const $ = (s) => document.querySelector(s);
const DAY_NAMES = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

let store;
let items = [];
let done = new Set();
let day = todayKey();
let signUpMode = false;
let deferredInstall = null;

// ---------------- boot ----------------
async function boot() {
  if ("serviceWorker" in navigator) {
    navigator.serviceWorker.register("sw.js").catch((e) => console.warn("SW failed", e));
  }
  $("#demo-banner").hidden = !isDemo;
  try {
    store = await createStore();
  } catch (e) {
    toast("Couldn't reach the server. Check your connection.");
    console.error(e);
    return;
  }
  store.onAuthChange((user) => (user ? showApp(user) : showAuth()));
  const user = await store.getUser();
  user ? showApp(user) : showAuth();
}

function showAuth() {
  $("#view-app").hidden = true;
  $("#view-auth").hidden = false;
}

let appShown = false;
async function showApp(user) {
  $("#view-auth").hidden = true;
  $("#view-app").hidden = false;
  $("#account-email").textContent = "Signed in as " + (user.email || "");
  $("#side-email").textContent = user.email || "";
  const tz = Intl.DateTimeFormat().resolvedOptions().timeZone || "Europe/London";
  $("#tz-text").textContent = "Time zone for reminders: " + tz;
  if (appShown) return;
  appShown = true;
  store.setTimezone(tz).catch(console.warn);
  initSections({ store, toast, openItemDialog: (prefill) => openItem(null, prefill) });
  initLayout(store).catch((e) => console.warn("layout", e));
  await refresh();
  route();
  updatePushUI();
}

// ---------------- data ----------------
// Live feeds (weather, sport, stocks, news) refresh every 30 minutes;
// your own routine list keeps in step every minute.
const FEEDS_EVERY = 30 * 60_000;
let feedsAt = 0;
async function refresh(force = true) {
  day = todayKey();
  try {
    [items, done] = await Promise.all([store.listItems(), store.completionsFor(day)]);
    render();
    if (!panelOpen() && (force || Date.now() - feedsAt >= FEEDS_EVERY)) {
      feedsAt = Date.now();
      renderCards({ items, done });
    }
    const summary = await store.getSummary(day);
    $("#summary-card").hidden = !summary;
    if (summary) $("#summary-text").textContent = summary;
  } catch (e) {
    console.error(e);
    toast("Couldn't load your routine: " + e.message);
  }
}

// Keep devices in step: refresh when the app comes back into view and every minute
document.addEventListener("visibilitychange", () => {
  if (!document.hidden && appShown) refresh(false);
});
setInterval(() => appShown && !document.hidden && refresh(false), 60_000);

// Pick up new versions of the app by itself, even if it's never closed:
// check every 30 minutes and when it comes back into view, then reload quietly
// (only when no form or section window is open, so nothing you're typing is lost).
if ("serviceWorker" in navigator) {
  let updatePending = false;
  const checkForUpdate = () => navigator.serviceWorker.getRegistration().then((r) => r?.update()).catch(() => {});
  const reloadIfIdle = () => {
    if (!updatePending) return;
    if (document.querySelector("dialog[open]") || panelOpen()) return;
    location.reload();
  };
  if (navigator.serviceWorker.controller) {
    navigator.serviceWorker.addEventListener("controllerchange", () => { updatePending = true; reloadIfIdle(); });
  }
  setInterval(() => { checkForUpdate(); reloadIfIdle(); }, 30 * 60_000);
  document.addEventListener("visibilitychange", () => { if (!document.hidden) { checkForUpdate(); reloadIfIdle(); } });
  setInterval(reloadIfIdle, 60_000);
}

// ---------------- render ----------------
function render() {
  const now = new Date();
  $("#today-date").textContent = now.toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long" });
  const hour = now.getHours();
  $("#today-title").textContent = hour < 12 ? "Good morning" : hour < 18 ? "Good afternoon" : "Good evening";

  const wd = isoWeekday(now);
  const nowHM = now.toTimeString().slice(0, 5);
  const todays = items.filter((i) => i.days.includes(wd)).sort((a, b) => a.remind_time.localeCompare(b.remind_time));

  const list = $("#today-list");
  list.innerHTML = "";
  for (const it of todays) {
    const isDone = done.has(it.id);
    const li = document.createElement("li");
    li.className = "item" + (isDone ? " done" : it.remind_time < nowHM ? " late" : "");
    li.innerHTML = `
      <label class="tick">
        <input type="checkbox" ${isDone ? "checked" : ""} aria-label="Mark done" />
        <span class="box"></span>
      </label>
      <div class="body">
        <div class="title"></div>
        <div class="meta"></div>
      </div>
      <div class="time">${it.remind_time}${it.remind ? "" : ' <span title="No reminder">🔕</span>'}</div>`;
    li.querySelector(".title").textContent = it.title;
    li.querySelector(".meta").textContent = it.notes || "";
    if (it.section) {
      const chip = document.createElement("a");
      chip.className = "chip-link";
      chip.href = "#" + it.section;
      chip.textContent = sectionLabel(it.section) + " ›";
      li.querySelector(".body").appendChild(chip);
    }
    li.querySelector("input").addEventListener("change", (e) => toggleDone(it.id, e.target.checked));
    list.appendChild(li);
  }
  $("#today-empty").hidden = todays.length > 0;

  const doneCount = todays.filter((i) => done.has(i.id)).length;
  $("#progress-text").textContent = `${doneCount}/${todays.length}`;
  const pct = todays.length ? doneCount / todays.length : 0;
  const circ = 2 * Math.PI * 15.5;
  const bar = $("#progress-bar");
  bar.style.strokeDasharray = `${circ}`;
  bar.style.strokeDashoffset = `${circ * (1 - pct)}`;

  // Routine tab
  const rlist = $("#routine-list");
  rlist.innerHTML = "";
  const all = [...items].sort((a, b) => a.remind_time.localeCompare(b.remind_time));
  for (const it of all) {
    const li = document.createElement("li");
    li.className = "item clickable";
    li.innerHTML = `<div class="time">${it.remind_time}</div><div class="body"><div class="title"></div><div class="meta"></div></div><div class="chev">›</div>`;
    li.querySelector(".title").textContent = it.title;
    li.querySelector(".meta").textContent = daysLabel(it.days) + (it.remind ? "" : " · no reminder") + (it.section ? " · " + sectionLabel(it.section) : "");
    li.addEventListener("click", () => openItem(it));
    rlist.appendChild(li);
  }
  $("#routine-empty").hidden = all.length > 0;
}

function daysLabel(days) {
  const s = [...days].sort().join(",");
  if (s === "1,2,3,4,5,6,7") return "Every day";
  if (s === "1,2,3,4,5") return "Weekdays";
  if (s === "6,7") return "Weekends";
  return [...days].sort().map((d) => DAY_NAMES[d - 1]).join(", ");
}

async function toggleDone(id, value) {
  if (value) done.add(id);
  else done.delete(id);
  render();
  try {
    await store.setDone(id, day, value);
  } catch (e) {
    toast("Couldn't save: " + e.message);
    await refresh();
  }
}

// ---------------- tabs ----------------
function setTab(name) {
  document.querySelectorAll("[data-tab]").forEach((x) => x.classList.toggle("active", x.dataset.tab === name));
  document.querySelectorAll(".tab").forEach((t) => (t.hidden = t.id !== "tab-" + name));
  if (location.hash) {
    history.replaceState(null, "", location.pathname + location.search);
    route();
  }
}
document.querySelectorAll("[data-tab]").forEach((b) => b.addEventListener("click", () => setTab(b.dataset.tab)));

// ---------------- menu (replaces the sidebar) ----------------
const menu = $("#sidebar"), menuBtn = $("#menu-btn");
const closeMenu = () => { menu.hidden = true; menuBtn.setAttribute("aria-expanded", "false"); };
menuBtn.addEventListener("click", (e) => { e.stopPropagation(); menu.hidden = !menu.hidden; menuBtn.setAttribute("aria-expanded", String(!menu.hidden)); });
menu.addEventListener("click", (e) => { if (e.target.closest("a, button")) closeMenu(); });
document.addEventListener("click", (e) => { if (!menu.hidden && !menu.contains(e.target) && e.target !== menuBtn) closeMenu(); });
document.addEventListener("keydown", (e) => { if (e.key === "Escape") closeMenu(); });

// ---------------- theme ----------------
const textSelect = $("#text-select");
textSelect.value = document.documentElement.dataset.text || "small";
textSelect.addEventListener("change", () => {
  localStorage.setItem("routine-text", textSelect.value);
  document.documentElement.dataset.text = textSelect.value;
});
const themeSelect = $("#theme-select");
themeSelect.value = document.documentElement.dataset.theme || "classic";
themeSelect.addEventListener("change", () => {
  document.documentElement.dataset.theme = themeSelect.value;
  localStorage.setItem("routine-theme", themeSelect.value);
  document.querySelector('meta[name="theme-color"]').content = themeSelect.value === "dashboard" ? "#0f1012" : "#1f6f5c";
  if (appShown) renderCards({ items, done });
});
if (themeSelect.value === "dashboard") document.querySelector('meta[name="theme-color"]').content = "#0f1012";

// ---------------- auth ----------------
$("#auth-toggle").addEventListener("click", () => {
  signUpMode = !signUpMode;
  $("#auth-submit").textContent = signUpMode ? "Create account" : "Sign in";
  $("#auth-toggle").textContent = signUpMode ? "Have an account? Sign in" : "New here? Create an account";
  $("#auth-msg").textContent = "";
});
$("#auth-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  const f = new FormData(e.target);
  const msg = $("#auth-msg");
  msg.textContent = "Please wait…";
  try {
    if (signUpMode) {
      const r = await store.signUp(f.get("email"), f.get("password"));
      if (r?.needsConfirm) $("#auth-toggle").click(); // switch to sign-in (this clears the message)
      msg.textContent = r?.needsConfirm
        ? "Account created. Check your email (and spam folder) for the confirmation link, then sign in here."
        : "Account created.";
    } else {
      await store.signIn(f.get("email"), f.get("password"));
      msg.textContent = "";
    }
  } catch (err) {
    msg.textContent = /not confirmed/i.test(err.message)
      ? "Your email isn't confirmed yet. Open the confirmation email we sent you, then try again."
      : /invalid login/i.test(err.message)
      ? "Wrong email or password."
      : err.message;
  }
});
$("#sign-out").addEventListener("click", async () => {
  await store.signOut();
  appShown = false;
  showAuth();
});

// ---------------- item dialog ----------------
const dlg = $("#item-dialog");
const form = $("#item-form");
let editing = null;

const chips = $("#day-chips");
DAY_NAMES.forEach((n, i) => {
  const l = document.createElement("label");
  l.className = "chip";
  l.innerHTML = `<input type="checkbox" name="day" value="${i + 1}" /><span>${n}</span>`;
  chips.appendChild(l);
});
form.querySelectorAll("[data-days]").forEach((b) =>
  b.addEventListener("click", () => setDays(b.dataset.days.split(",").map(Number)))
);
function setDays(days) {
  form.querySelectorAll('input[name="day"]').forEach((c) => (c.checked = days.includes(Number(c.value))));
}

function openItem(it, prefill = {}) {
  editing = it || null;
  const v = it || prefill;
  $("#item-dialog-title").textContent = it ? "Edit item" : "Add item";
  form.elements.title.value = v.title || "";
  form.elements.remind_time.value = v.remind_time || "08:00";
  form.elements.notes.value = v.notes || "";
  form.elements.remind.checked = it ? it.remind : true;
  form.elements.section.value = v.section || "";
  setDays(v.days || [1, 2, 3, 4, 5, 6, 7]);
  $("#item-delete").hidden = !it;
  $("#item-msg").textContent = "";
  dlg.showModal();
  if (!it) form.elements.title.focus();
}
$("#add-item").addEventListener("click", () => openItem(null));

// ---------------- section pages (hash routing: #shopping, #weather ...) ----------------
const panelOpen = () => !$("#panel").hidden;
async function route() {
  const name = location.hash.slice(1);
  const opened = await openPanel(name);
  if (!opened && appShown) renderCards({ items, done });
  document.querySelectorAll(".side-link[href]").forEach((a) => a.classList.toggle("active", a.getAttribute("href") === "#" + name));
}
window.addEventListener("hashchange", () => appShown && route());
$("#panel-back").addEventListener("click", () => {
  history.replaceState(null, "", location.pathname + location.search);
  route();
});
$("#item-cancel").addEventListener("click", () => dlg.close());
$("#item-delete").addEventListener("click", async () => {
  if (!editing || !confirm(`Delete "${editing.title}"?`)) return;
  await store.deleteItem(editing.id);
  dlg.close();
  await refresh();
});
form.addEventListener("submit", async (e) => {
  e.preventDefault();
  const days = [...form.querySelectorAll('input[name="day"]:checked')].map((c) => Number(c.value));
  if (!days.length) {
    $("#item-msg").textContent = "Pick at least one day.";
    return;
  }
  try {
    await store.saveItem({
      id: editing?.id,
      title: form.elements.title.value.trim(),
      remind_time: form.elements.remind_time.value,
      notes: form.elements.notes.value.trim(),
      remind: form.elements.remind.checked,
      section: form.elements.section.value || null,
      days,
    });
    dlg.close();
    toast("Saved to your routine.");
    await refresh();
  } catch (err) {
    $("#item-msg").textContent = err.message;
  }
});

// ---------------- push reminders ----------------
function b64ToBytes(b64) {
  const pad = "=".repeat((4 - (b64.length % 4)) % 4);
  const raw = atob((b64 + pad).replace(/-/g, "+").replace(/_/g, "/"));
  return Uint8Array.from(raw, (c) => c.charCodeAt(0));
}
function deviceName() {
  const ua = navigator.userAgent;
  if (/Android/i.test(ua)) return "Android";
  if (/iPhone|iPad/i.test(ua)) return "iPhone/iPad";
  if (/Windows/i.test(ua)) return "Windows";
  if (/Mac/i.test(ua)) return "Mac";
  return "Browser";
}

async function currentSub() {
  if (!("serviceWorker" in navigator) || !("PushManager" in window)) return null;
  const reg = await navigator.serviceWorker.ready;
  return reg.pushManager.getSubscription();
}

async function updatePushUI() {
  const status = $("#push-status");
  if (!("serviceWorker" in navigator) || !("PushManager" in window) || !("Notification" in window)) {
    status.textContent = "This browser can't receive reminders. Use Chrome or Edge.";
    $("#push-on").hidden = true;
    return;
  }
  if (isDemo) {
    status.textContent = "Reminders need the Supabase connection (not available in demo mode). You can still test that notifications show.";
    $("#push-on").hidden = true;
    return;
  }
  if (Notification.permission === "denied") {
    status.textContent = "Notifications are blocked for this site. Allow them in your browser's site settings, then reload.";
    $("#push-on").hidden = true;
    return;
  }
  const sub = await currentSub();
  $("#push-on").hidden = !!sub;
  $("#push-off").hidden = !sub;
  status.textContent = sub ? "On. This device will get your reminders." : "Off for this device.";
}

$("#push-on").addEventListener("click", async () => {
  try {
    const perm = await Notification.requestPermission();
    if (perm !== "granted") return updatePushUI();
    const key = await store.getVapidKey();
    if (!key) throw new Error("Push keys aren't set up yet (see setup guide step 3).");
    const reg = await navigator.serviceWorker.ready;
    const sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64ToBytes(key) });
    await store.savePushSubscription(sub, deviceName());
    toast("Reminders are on for this device.");
  } catch (e) {
    console.error(e);
    toast("Couldn't turn on reminders: " + e.message);
  }
  updatePushUI();
});
$("#push-off").addEventListener("click", async () => {
  const sub = await currentSub();
  if (sub) {
    await store.deletePushSubscription(sub.endpoint).catch(console.warn);
    await sub.unsubscribe();
  }
  updatePushUI();
});
$("#push-test").addEventListener("click", async () => {
  if (!("Notification" in window)) return toast("Notifications aren't supported here.");
  const perm = await Notification.requestPermission();
  if (perm !== "granted") return toast("Notifications are not allowed for this site.");
  const reg = await navigator.serviceWorker.ready;
  reg.showNotification("Test reminder", { body: "This is how your reminders will look.", icon: "icons/icon-192.png", badge: "icons/badge-96.png" });
  updatePushUI();
});

// ---------------- install ----------------
window.addEventListener("beforeinstallprompt", (e) => {
  e.preventDefault();
  deferredInstall = e;
  $("#install-btn").hidden = false;
});
$("#install-btn").addEventListener("click", async () => {
  if (!deferredInstall) return;
  deferredInstall.prompt();
  await deferredInstall.userChoice;
  deferredInstall = null;
  $("#install-btn").hidden = true;
});
if (window.matchMedia("(display-mode: standalone)").matches) {
  $("#install-text").textContent = "Installed. You're using the app version.";
}

// ---------------- toast ----------------
let toastTimer;
function toast(text) {
  const t = $("#toast");
  t.textContent = text;
  t.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => (t.hidden = true), 4000);
}

boot();
