// Sections of the app: weather, stocks, birthdays, sports, shopping and meals.
// Each has a small card on the Today screen and a full page ("panel").

import { todayKey } from "./store.js";

// ---------- tiny DOM helper (always uses textContent, never raw HTML) ----------
export function h(tag, attrs = {}, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v == null || v === false) continue;
    if (k === "class") el.className = v;
    else if (k.startsWith("on")) el.addEventListener(k.slice(2), v);
    else if (k === "style") el.style.cssText = v;
    else el.setAttribute(k, v === true ? "" : v);
  }
  for (const kid of kids.flat()) {
    if (kid == null || kid === false) continue;
    el.append(kid instanceof Node ? kid : document.createTextNode(String(kid)));
  }
  return el;
}

let ctx; // { store, toast, openItemDialog }
export function initSections(c) {
  ctx = c;
}

const SECTION_META = {
  weather: { title: "Weather", icon: "🌤️" },
  stocks: { title: "Stocks", icon: "📈" },
  birthdays: { title: "Birthdays", icon: "🎂" },
  sports: { title: "Sport", icon: "⚽" },
  shopping: { title: "Shopping list", icon: "🛒" },
  food: { title: "Meal plan", icon: "🍽️" },
  news: { title: "AI news", icon: "🤖" },
  household: { title: "Household", icon: "🏠" },
  calendar: { title: "Calendar", icon: "📅" },
  automation: { title: "Automation", icon: "⚙️" },
  solar: { title: "Solar", icon: "☀️" },
  music: { title: "Music in London", icon: "🎵" },
};
export const SECTION_NAMES = Object.keys(SECTION_META);
export const sectionLabel = (s) => (SECTION_META[s] ? `${SECTION_META[s].icon} ${SECTION_META[s].title}` : "");

// ---------- generic form dialog ----------
export function formDialog({ title, fields, saveLabel = "Save", onSave, onDelete }) {
  const dlg = h("dialog", { class: "form-dialog" });
  const form = h("form", { method: "dialog" });
  const msg = h("p", { class: "msg", role: "status" });
  form.append(h("h2", {}, title));
  for (const f of fields) {
    let input;
    if (f.type === "select") {
      input = h("select", { name: f.name }, f.options.map(([v, l]) => h("option", { value: v, selected: String(v) === String(f.value ?? "") }, l)));
    } else if (f.type === "textarea") {
      input = h("textarea", { name: f.name, rows: 3, placeholder: f.placeholder || "" });
      input.value = f.value ?? "";
    } else {
      input = h("input", { name: f.name, type: f.type || "text", required: f.required, placeholder: f.placeholder || "", min: f.min, max: f.max });
      input.value = f.value ?? "";
    }
    form.append(h("label", {}, f.label, input));
  }
  form.append(msg);
  const del = onDelete ? h("button", { type: "button", class: "danger" }, "Delete") : null;
  form.append(
    h("div", { class: "row end" }, del, h("span", { class: "grow" }),
      h("button", { type: "button", onclick: () => dlg.close() }, "Cancel"),
      h("button", { type: "submit", class: "primary" }, saveLabel))
  );
  dlg.append(form);
  document.body.append(dlg);
  dlg.addEventListener("close", () => dlg.remove());
  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    const values = Object.fromEntries(new FormData(form).entries());
    try {
      msg.textContent = "Saving…";
      await onSave(values);
      dlg.close();
    } catch (err) {
      msg.textContent = err.message;
    }
  });
  del?.addEventListener("click", async () => {
    if (!confirm("Delete this?")) return;
    try {
      await onDelete();
      dlg.close();
    } catch (err) {
      msg.textContent = err.message;
    }
  });
  dlg.showModal();
  return dlg;
}

// =====================================================================
// WEATHER (Open-Meteo, free, no key)
// =====================================================================
const WX = {
  0: ["☀️", "Clear"], 1: ["🌤️", "Mostly clear"], 2: ["⛅", "Partly cloudy"], 3: ["☁️", "Cloudy"],
  45: ["🌫️", "Fog"], 48: ["🌫️", "Freezing fog"],
  51: ["🌦️", "Light drizzle"], 53: ["🌦️", "Drizzle"], 55: ["🌧️", "Heavy drizzle"],
  56: ["🌧️", "Freezing drizzle"], 57: ["🌧️", "Freezing drizzle"],
  61: ["🌦️", "Light rain"], 63: ["🌧️", "Rain"], 65: ["🌧️", "Heavy rain"],
  66: ["🌧️", "Freezing rain"], 67: ["🌧️", "Freezing rain"],
  71: ["🌨️", "Light snow"], 73: ["🌨️", "Snow"], 75: ["❄️", "Heavy snow"], 77: ["🌨️", "Snow grains"],
  80: ["🌦️", "Showers"], 81: ["🌧️", "Heavy showers"], 82: ["⛈️", "Violent showers"],
  85: ["🌨️", "Snow showers"], 86: ["🌨️", "Heavy snow showers"],
  95: ["⛈️", "Thunderstorm"], 96: ["⛈️", "Thunderstorm, hail"], 99: ["⛈️", "Thunderstorm, hail"],
};
const wx = (code) => WX[code] || ["🌡️", "—"];

let weatherCache = null;
async function getWeather(force = false) {
  if (!force && weatherCache && Date.now() - weatherCache.at < 15 * 60_000) return weatherCache;
  const p = await ctx.store.getProfile();
  const url =
    `https://api.open-meteo.com/v1/forecast?latitude=${p.latitude}&longitude=${p.longitude}` +
    `&current=temperature_2m,apparent_temperature,weather_code,wind_speed_10m,precipitation,relative_humidity_2m` +
    `&hourly=temperature_2m,precipitation_probability,weather_code` +
    `&daily=weather_code,temperature_2m_max,temperature_2m_min,precipitation_probability_max,sunrise,sunset` +
    `&timezone=auto&forecast_days=7&wind_speed_unit=mph`;
  const r = await fetch(url);
  if (!r.ok) throw new Error("Weather service unavailable");
  weatherCache = { at: Date.now(), place: p.location_name, data: await r.json() };
  return weatherCache;
}

async function weatherCard(el) {
  el.replaceChildren(h("div", { class: "muted small" }, "Loading weather…"));
  try {
    const { place, data } = await getWeather();
    const c = data.current, d = data.daily;
    const [icon, text] = wx(c.weather_code);
    el.replaceChildren(
      h("div", { class: "wx-row" },
        h("div", { class: "wx-icon" }, icon),
        h("div", { class: "grow" },
          h("div", { class: "wx-temp" }, `${Math.round(c.temperature_2m)}°`, h("span", { class: "muted small" }, ` ${text}`)),
          h("div", { class: "muted small" }, `${place} · H ${Math.round(d.temperature_2m_max[0])}° L ${Math.round(d.temperature_2m_min[0])}° · Rain ${d.precipitation_probability_max[0] ?? 0}%`)
        ),
        h("div", { class: "chev" }, "›"))
    );
  } catch (e) {
    el.replaceChildren(h("div", { class: "muted small" }, "Weather unavailable right now."));
  }
}

async function weatherPanel(body) {
  body.replaceChildren(h("p", { class: "muted" }, "Loading…"));
  const { place, data } = await getWeather(true);
  const c = data.current, d = data.daily, hr = data.hourly;
  const [icon, text] = wx(c.weather_code);
  const nowIdx = Math.max(0, hr.time.findIndex((t) => new Date(t) >= new Date(Date.now() - 3600_000)));
  const hours = hr.time.slice(nowIdx, nowIdx + 12).map((t, i) => {
    const k = nowIdx + i;
    return h("div", { class: "hour" },
      h("div", { class: "muted small" }, t.slice(11, 16)),
      h("div", { class: "big" }, wx(hr.weather_code[k])[0]),
      h("div", {}, `${Math.round(hr.temperature_2m[k])}°`),
      h("div", { class: "muted small" }, `${hr.precipitation_probability[k] ?? 0}%`));
  });
  const days = d.time.map((t, i) =>
    h("li", { class: "item" },
      h("div", { class: "day-name" }, i === 0 ? "Today" : new Date(t).toLocaleDateString("en-GB", { weekday: "short", day: "numeric" })),
      h("div", { class: "big" }, wx(d.weather_code[i])[0]),
      h("div", { class: "grow muted small" }, wx(d.weather_code[i])[1], ` · rain ${d.precipitation_probability_max[i] ?? 0}%`),
      h("div", {}, `${Math.round(d.temperature_2m_max[i])}° `, h("span", { class: "muted" }, `${Math.round(d.temperature_2m_min[i])}°`))));
  body.replaceChildren(
    h("div", { class: "card wx-hero" },
      h("div", { class: "muted" }, place),
      h("div", { class: "wx-big" }, icon, ` ${Math.round(c.temperature_2m)}°`),
      h("div", {}, text),
      h("div", { class: "muted small" },
        `Feels like ${Math.round(c.apparent_temperature)}° · Wind ${Math.round(c.wind_speed_10m)} mph · Humidity ${c.relative_humidity_2m}%`),
      h("div", { class: "muted small" }, `Sunrise ${d.sunrise[0].slice(11)} · Sunset ${d.sunset[0].slice(11)}`)),
    h("h3", {}, "Next 12 hours"),
    h("div", { class: "hours" }, hours),
    h("h3", {}, "7 days"),
    h("ul", { class: "list" }, days),
    h("button", { class: "wide", onclick: () => changeLocation(body) }, "📍 Change location"),
    h("p", { class: "muted small center" }, "Weather data by Open-Meteo.com")
  );
}

function changeLocation(body) {
  const dlg = h("dialog", { class: "form-dialog" });
  const input = h("input", { placeholder: "Town or postcode area, e.g. Walthamstow" });
  const results = h("ul", { class: "list" });
  const search = async () => {
    const q = input.value.trim();
    if (!q) return;
    results.replaceChildren(h("li", { class: "muted" }, "Searching…"));
    const r = await fetch(`https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(q)}&count=6&language=en`);
    const j = await r.json();
    results.replaceChildren(
      ...(j.results || []).map((p) =>
        h("li", {
          class: "item clickable",
          onclick: async () => {
            const name = [p.name, p.admin2 || p.admin1].filter(Boolean).join(", ");
            await ctx.store.updateProfile({ location_name: name, latitude: p.latitude, longitude: p.longitude });
            weatherCache = null;
            dlg.close();
            weatherPanel(body);
          },
        }, h("div", { class: "grow" }, p.name, h("div", { class: "muted small" }, [p.admin2, p.admin1, p.country].filter(Boolean).join(", "))))),
      ...(j.results?.length ? [] : [h("li", { class: "muted" }, "No places found.")])
    );
  };
  input.addEventListener("keydown", (e) => e.key === "Enter" && (e.preventDefault(), search()));
  dlg.append(h("h2", {}, "Weather location"), input,
    h("div", { class: "row end" }, h("button", { onclick: () => dlg.close() }, "Cancel"), h("button", { class: "primary", onclick: search }, "Search")),
    results);
  document.body.append(dlg);
  dlg.addEventListener("close", () => dlg.remove());
  dlg.showModal();
  input.focus();
}

// =====================================================================
// STOCKS (prices via our "feeds" function)
// =====================================================================
const INDEX_LABEL = { "^IXIC": "Nasdaq", "^NDX": "Nasdaq 100", "^FTSE": "FTSE 100", "^DJI": "Dow Jones", "^GSPC": "S&P 500" };
const CRYPTO_LABEL = { "BTC-GBP": "Bitcoin", "ETH-GBP": "Ethereum", "BTC-USD": "Bitcoin", "ETH-USD": "Ethereum" };
const label = (sym, name) => (sym?.startsWith("^") ? INDEX_LABEL[sym] || name || sym : CRYPTO_LABEL[sym] || sym);
const money = (v, cur, sym = "") => {
  if (v == null || isNaN(v)) return "—";
  if (sym.startsWith("^")) return new Intl.NumberFormat("en-GB", { maximumFractionDigits: 0 }).format(v) + " pts";
  if (cur === "GBp") return `${v.toFixed(2)}p`;
  try {
    return new Intl.NumberFormat("en-GB", { style: "currency", currency: cur || "USD" }).format(v);
  } catch {
    return v.toFixed(2);
  }
};
const pct = (v) => (v == null || isNaN(v) ? "" : `${v >= 0 ? "▲" : "▼"} ${Math.abs(v).toFixed(2)}%`);

function sparkline(values) {
  if (!values?.length) return h("span");
  const w = 70, hgt = 24, min = Math.min(...values), max = Math.max(...values);
  const pts = values.map((v, i) => `${(i / (values.length - 1 || 1)) * w},${hgt - ((v - min) / (max - min || 1)) * hgt}`).join(" ");
  const ns = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(ns, "svg");
  svg.setAttribute("viewBox", `0 0 ${w} ${hgt}`);
  svg.setAttribute("class", "spark " + (values.at(-1) >= values[0] ? "up" : "down"));
  const pl = document.createElementNS(ns, "polyline");
  pl.setAttribute("points", pts);
  svg.append(pl);
  return svg;
}

async function loadQuotes() {
  const list = await ctx.store.list("watchlist");
  if (!list.length) return { list, quotes: [] };
  const quotes = await ctx.store.feeds({ type: "quotes", symbols: list.map((x) => x.symbol) });
  return { list, quotes };
}

async function stocksCard(el) {
  try {
    const { list, quotes } = await loadQuotes();
    if (!list.length) return el.replaceChildren(h("div", { class: "muted small" }, "Add stocks to watch"));
    el.replaceChildren(...quotes.slice(0, 12).map((q) =>
      h("div", { class: "mini-row" }, h("b", {}, label(q.symbol, q.name)), h("span", { class: "grow" }),
        q.error ? h("span", { class: "muted small" }, "n/a") : h("span", { class: q.changePct >= 0 ? "up" : "down" }, pct(q.changePct)))));
  } catch (e) {
    el.replaceChildren(h("div", { class: "muted small" }, e.message));
  }
}

async function stocksPanel(body) {
  body.replaceChildren(h("p", { class: "muted" }, "Loading prices…"));
  const searchBox = h("input", { placeholder: "Add a stock: name or ticker, e.g. Tesla or TSLA" });
  const results = h("ul", { class: "list" });
  const doSearch = async () => {
    const q = searchBox.value.trim();
    if (!q) return;
    results.replaceChildren(h("li", { class: "muted" }, "Searching…"));
    try {
      const found = await ctx.store.feeds({ type: "search", q });
      results.replaceChildren(...found.map((f) =>
        h("li", { class: "item clickable", onclick: async () => {
          await ctx.store.insert("watchlist", { symbol: f.symbol, name: f.name });
          stocksPanel(body);
        } }, h("b", {}, f.symbol), h("div", { class: "grow" }, f.name, h("div", { class: "muted small" }, f.exchange)), h("span", { class: "add" }, "+"))),
        ...(found.length ? [] : [h("li", { class: "muted" }, "Nothing found.")]));
    } catch (e) {
      results.replaceChildren(h("li", { class: "msg" }, e.message));
    }
  };
  searchBox.addEventListener("keydown", (e) => e.key === "Enter" && doSearch());

  let rows = [];
  try {
    const { list, quotes } = await loadQuotes();
    rows = list.map((w) => {
      const q = quotes.find((x) => x.symbol === w.symbol) || { symbol: w.symbol, error: "no data" };
      return h("li", { class: "item stock" },
        h("div", { class: "grow" }, h("b", {}, label(w.symbol, w.name)), h("div", { class: "muted small ellipsis" }, q.name || w.name || "")),
        q.error ? h("span", { class: "muted small" }, "No price") : sparkline(q.closes),
        h("div", { class: "right" },
          h("div", {}, q.error ? "" : money(q.price, q.currency, q.symbol)),
          h("div", { class: "small " + (q.changePct >= 0 ? "up" : "down") }, q.error ? "" : pct(q.changePct))),
        h("button", { class: "icon-btn", title: "Remove", onclick: async () => {
          if (!confirm(`Stop watching ${label(w.symbol, w.name)}?`)) return;
          await ctx.store.remove("watchlist", w.symbol);
          stocksPanel(body);
        } }, "✕"));
    });
  } catch (e) {
    rows = [h("li", { class: "msg" }, e.message)];
  }
  body.replaceChildren(
    h("ul", { class: "list" }, rows.length ? rows : [h("li", { class: "muted" }, "No stocks yet.")]),
    h("p", { class: "muted small" }, "Change is since the previous day's close. Prices may be delayed by about 15 minutes. Chart: last month."),
    h("h3", {}, "Add a stock"),
    h("div", { class: "row" }, searchBox, h("button", { class: "primary", onclick: doSearch }, "Search")),
    results,
    h("p", { class: "muted small center" }, "Prices from Yahoo Finance. Not financial advice.")
  );
}

// =====================================================================
// BIRTHDAYS
// =====================================================================
const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
function nextBirthday(b) {
  const now = new Date();
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  let d = new Date(today.getFullYear(), b.month - 1, b.day);
  if (d < today) d = new Date(today.getFullYear() + 1, b.month - 1, b.day);
  const days = Math.round((d - today) / 86400000);
  const turning = b.year ? d.getFullYear() - b.year : null;
  return { date: d, days, turning };
}
const daysText = (n) => (n === 0 ? "Today! 🎉" : n === 1 ? "Tomorrow" : `In ${n} days`);

async function birthdaysCard(el) {
  const list = await ctx.store.list("birthdays");
  if (!list.length) return el.replaceChildren(h("div", { class: "muted small" }, "Add birthdays"));
  const next = list.map((b) => ({ b, n: nextBirthday(b) })).sort((a, b) => a.n.days - b.n.days).slice(0, 2);
  el.replaceChildren(...next.map(({ b, n }) =>
    h("div", { class: "mini-row" }, h("span", { class: "grow ellipsis" }, b.name), h("span", { class: "muted small" }, daysText(n.days)))));
}

function birthdayForm(b, body) {
  formDialog({
    title: b ? "Edit birthday" : "Add birthday",
    fields: [
      { name: "name", label: "Name", required: true, value: b?.name },
      { name: "day", label: "Day", type: "number", min: 1, max: 31, required: true, value: b?.day },
      { name: "month", label: "Month", type: "select", options: MONTHS.map((m, i) => [i + 1, m]), value: b?.month ?? new Date().getMonth() + 1 },
      { name: "year", label: "Year born (optional, to show their age)", type: "number", min: 1900, max: 2100, value: b?.year },
      { name: "remind_days_before", label: "Remind me in advance", type: "select",
        options: [[0, "Only on the day"], [1, "1 day before, and on the day"], [3, "3 days before, and on the day"], [7, "1 week before, and on the day"], [14, "2 weeks before, and on the day"]],
        value: b?.remind_days_before ?? 7 },
      { name: "remind_time", label: "Reminder time", type: "time", value: (b?.remind_time || "09:00").slice(0, 5) },
      { name: "notes", label: "Notes (gift ideas etc.)", value: b?.notes },
    ],
    onSave: async (v) => {
      const row = {
        name: v.name.trim(), day: Number(v.day), month: Number(v.month), year: v.year ? Number(v.year) : null,
        remind_days_before: Number(v.remind_days_before), remind_time: v.remind_time || "09:00", notes: v.notes || null,
      };
      if (row.day > new Date(2024, row.month, 0).getDate()) throw new Error("That day doesn't exist in that month.");
      if (b) await ctx.store.update("birthdays", b.id, row);
      else await ctx.store.insert("birthdays", row);
      birthdaysPanel(body);
    },
    onDelete: b ? async () => { await ctx.store.remove("birthdays", b.id); birthdaysPanel(body); } : null,
  });
}

async function birthdaysPanel(body) {
  const list = (await ctx.store.list("birthdays"))
    .map((b) => ({ b, n: nextBirthday(b) }))
    .sort((a, b) => a.n.days - b.n.days);
  body.replaceChildren(
    h("button", { class: "primary wide", onclick: () => birthdayForm(null, body) }, "+ Add birthday"),
    h("ul", { class: "list" }, list.length ? list.map(({ b, n }) =>
      h("li", { class: "item clickable" + (n.days === 0 ? " today" : ""), onclick: () => birthdayForm(b, body) },
        h("div", { class: "date-badge" }, h("div", { class: "small" }, MONTHS[b.month - 1].slice(0, 3)), h("b", {}, b.day)),
        h("div", { class: "grow" }, h("div", { class: "title" }, b.name),
          h("div", { class: "meta" }, [n.turning ? `Turns ${n.turning}` : null, b.notes].filter(Boolean).join(" · "))),
        h("div", { class: "muted small right" }, daysText(n.days)))) : [h("li", { class: "empty" }, "No birthdays yet.")]),
    h("p", { class: "muted small" }, "You'll get a reminder on each phone or computer where reminders are turned on.")
  );
}

// =====================================================================
// SPORT (ESPN for fixtures/results, BBC Sport for headlines)
// =====================================================================
export const SPORT_FEEDS = [
  ["Tottenham Hotspur news", "https://feeds.bbci.co.uk/sport/football/teams/tottenham-hotspur/rss.xml"],
  ["Cricket: England", "https://feeds.bbci.co.uk/sport/cricket/teams/england/rss.xml"],
  ["Cricket: all", "https://feeds.bbci.co.uk/sport/cricket/rss.xml"],
  ["Squash", "https://feeds.bbci.co.uk/sport/squash/rss.xml"],
  ["Football: all", "https://feeds.bbci.co.uk/sport/football/rss.xml"],
  ["Tennis", "https://feeds.bbci.co.uk/sport/tennis/rss.xml"],
  ["Formula 1", "https://feeds.bbci.co.uk/sport/formula1/rss.xml"],
  ["Rugby Union", "https://feeds.bbci.co.uk/sport/rugby-union/rss.xml"],
  ["Golf", "https://feeds.bbci.co.uk/sport/golf/rss.xml"],
  ["Boxing", "https://feeds.bbci.co.uk/sport/boxing/rss.xml"],
  ["Athletics", "https://feeds.bbci.co.uk/sport/athletics/rss.xml"],
];
const FOOTBALL_LEAGUES = [
  ["soccer/eng.1", "Premier League"], ["soccer/eng.2", "Championship"], ["soccer/eng.3", "League One"],
  ["soccer/eng.4", "League Two"], ["soccer/sco.1", "Scottish Premiership"],
];

const fmtWhen = (iso) =>
  new Date(iso).toLocaleString("en-GB", { weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });

const logo = (t, size = 18) => t?.logo ? h("img", { class: "team-logo", src: t.logo, alt: "", width: size, height: size, loading: "lazy" }) : "";
// "🛡 Spurs v 🛡 Liverpool" with each team's badge
const vsNode = (teams, withScore = false) => h("span", { class: "vs" }, ...teams.flatMap((t, i) => [
  i ? h("span", { class: "muted" }, withScore ? " – " : " v ") : "", logo(t), " ", (t.short || t.name) + (withScore ? ` ${t.score ?? ""}` : "")]));

// live, or finished/starting within a couple of days
const cricketRecent = (c) => c.state === "in" || Math.abs(new Date(c.state === "post" ? c.endDate || c.date : c.date) - Date.now()) < 2.5 * 86400_000;
const cricketLine = (c) => h("span", {}, "🏏 ", ...c.teams.flatMap((t, i) => [i ? " v " : "", logo(t, 14), ` ${t.short} ${t.score || ""}`]),
  c.summary ? h("span", { class: "muted" }, ` · ${c.summary}`) : "");

function matchLine(e, teamId) {
  const vs = vsNode(e.teams);
  if (e.completed) {
    const score = vsNode(e.teams, true);
    return h("div", { class: "match" }, h("span", { class: "res res-" + (e.result || "D") }, e.result || "–"),
      h("div", { class: "grow" }, score, h("div", { class: "muted small" }, `${new Date(e.date).toLocaleDateString("en-GB", { day: "numeric", month: "short" })} · ${e.competition}`)));
  }
  return h("div", { class: "match" }, h("span", { class: "res res-next" }, e.state === "in" ? "LIVE" : "▸"),
    h("div", { class: "grow" }, vs, h("div", { class: "muted small" }, `${e.state === "in" ? e.detail : fmtWhen(e.date)} · ${e.competition}`)));
}

async function sportsCard(el) {
  const follows = await ctx.store.list("sports_follows");
  const team = follows.find((f) => f.league !== "rss");
  if (!team) return el.replaceChildren(h("div", { class: "muted small" }, follows.length ? `${follows.length} feeds` : "Pick teams and sports"));
  try {
    const t = await ctx.store.feeds({ type: "team", league: team.league, id: team.team_id });
    const last = t.recent[0], next = t.upcoming.slice(0, 2);
    el.replaceChildren(
      last ? h("div", { class: "mini-row" }, h("span", { class: "res res-" + (last.result || "D") }, last.result || "–"),
        h("span", { class: "grow ellipsis small" }, last.teams.map((x) => `${x.short} ${x.score}`).join(" – "))) : "",
      ...next.map((n, i) => h("div", { class: "muted small ellipsis" }, `${i ? "Then" : "Next"}: ${n.teams.map((x) => x.short).join(" v ")}, ${fmtWhen(n.date)}`)));
    const news = follows.find((f) => f.league === "rss" && f.team_id.includes("/teams/tottenham"));
    if (news) {
      const items = await ctx.store.feeds({ type: "rss", url: news.team_id }).catch(() => []);
      if (items[0]) el.append(h("div", { class: "small ellipsis", style: "margin-top:.3rem" }, "📰 " + items[0].title));
    }
  } catch (e) {
    el.replaceChildren(h("div", { class: "muted small" }, e.message));
  }
}

async function sportsPanel(body) {
  body.replaceChildren(h("p", { class: "muted" }, "Loading…"));
  const follows = await ctx.store.list("sports_follows");
  const blocks = await Promise.all(follows.map(async (f) => withKind(f, await (async () => {
    const remove = h("button", { class: "icon-btn", title: "Remove", onclick: async () => {
      if (!confirm(`Stop following ${f.team_name}?`)) return;
      await ctx.store.remove("sports_follows", f.id);
      sportsPanel(body);
    } }, "✕");
    const head = h("div", { class: "row" }, h("h3", { class: "grow" }, f.team_name), remove);
    try {
      if (f.league === "rss") {
        const items = await ctx.store.feeds({ type: "rss", url: f.team_id });
        return h("div", { class: "card" }, head, h("ul", { class: "news" }, items.slice(0, 5).map((it) =>
          h("li", {}, h("a", { href: it.link, target: "_blank", rel: "noopener" }, it.title),
            h("div", { class: "muted small" }, it.date ? new Date(it.date).toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }) : "")))));
      }
      const t = await ctx.store.feeds({ type: "team", league: f.league, id: f.team_id });
      return h("div", { class: "card" }, head,
        h("div", { class: "muted small" }, "Next"), ...t.upcoming.slice(0, 3).map((e) => matchLine(e, f.team_id)),
        h("div", { class: "muted small", style: "margin-top:.6rem" }, "Recent"), ...t.recent.slice(0, 5).map((e) => matchLine(e, f.team_id)));
    } catch (e) {
      return h("div", { class: "card" }, head, h("p", { class: "msg" }, e.message));
    }
  })())));
  const cric = (await ctx.store.feeds({ type: "cricket", team: "England" }).catch(() => [])).filter(cricketRecent);
  const cricCard = cric.length ? h("div", { class: "card" }, h("h3", {}, "England scores"),
    ...cric.slice(0, 3).map((c) => h("a", { class: "cric", href: c.link, target: "_blank", rel: "noopener" },
      h("div", { class: "row" }, h("span", { class: "res " + (c.state === "in" ? "res-next" : "res-D") }, c.state === "in" ? "LIVE" : c.state === "post" ? "FT" : "▸"),
        h("b", { class: "grow" }, c.description || c.name)),
      ...c.teams.map((t) => h("div", { class: "cric-team" }, logo(t, 20), h("span", { class: "grow" }, t.name), h("b", { class: "mono" }, t.score || ""))),
      h("div", { class: "muted small" }, [c.status, c.day ? `Day ${c.day}` : "", c.summary].filter(Boolean).join(" · "))))) : "";
  const section = (kind, title, extra = []) => {
    const mine = blocks.filter((b) => b.kind === kind).map((b) => b.el);
    const items = [...extra, ...mine];
    return h("section", { class: "sport-section" }, h("h2", { class: "sport-heading" }, title),
      ...(items.length ? items : [h("p", { class: "empty" }, "Nothing followed here yet.")]));
  };
  const other = blocks.filter((b) => b.kind === "other");
  body.replaceChildren(
    section("football", "⚽ Football"),
    section("cricket", "🏏 Cricket", cricCard ? [cricCard] : []),
    section("squash", "🎾 Squash"),
    ...(other.length ? [section("other", "🏅 Other sport")] : []),
    h("div", { class: "row" },
      h("button", { onclick: () => addTeam(body) }, "+ Football team"),
      h("button", { onclick: () => addFeed(body) }, "+ Sport news")),
    h("p", { class: "muted small center" }, "Fixtures and scores from ESPN, headlines from BBC Sport.")
  );
}
const withKind = (f, el) => ({ kind: sportKind(f), el });

async function addTeam(body) {
  formDialog({
    title: "Follow a football team",
    fields: [{ name: "league", label: "League", type: "select", options: FOOTBALL_LEAGUES, value: "soccer/eng.1" }],
    saveLabel: "Next",
    onSave: async (v) => {
      const teams = await ctx.store.feeds({ type: "teams", league: v.league });
      const leagueName = FOOTBALL_LEAGUES.find((l) => l[0] === v.league)[1];
      setTimeout(() => formDialog({
        title: leagueName,
        fields: [{ name: "team", label: "Team", type: "select", options: teams.map((t) => [t.id, t.name]) }],
        saveLabel: "Follow",
        onSave: async (w) => {
          const t = teams.find((x) => x.id === w.team);
          await ctx.store.insert("sports_follows", { league: v.league, league_name: leagueName, team_id: t.id, team_name: t.name });
          sportsPanel(body);
        },
      }), 0);
    },
  });
}

function addFeed(body) {
  formDialog({
    title: "Add sport news",
    fields: [{ name: "feed", label: "Sport", type: "select", options: SPORT_FEEDS.map(([l, u]) => [u, l]) }],
    saveLabel: "Add",
    onSave: async (v) => {
      const label = SPORT_FEEDS.find((f) => f[1] === v.feed)[0];
      await ctx.store.insert("sports_follows", { league: "rss", league_name: "BBC Sport", team_id: v.feed, team_name: label });
      sportsPanel(body);
    },
  });
}

// =====================================================================
// SHOPPING LIST
// =====================================================================
const CATEGORIES = ["Fruit & veg", "Meat & fish", "Dairy & eggs", "Bakery", "Cupboard", "Frozen", "Drinks", "Household", "Toiletries", "Other"];

async function shoppingCard(el) {
  const items = await ctx.store.list("shopping_items");
  const left = items.filter((i) => !i.done);
  el.replaceChildren(h("div", { class: "mini-big" }, left.length), h("div", { class: "muted small" }, left.length === 1 ? "item to buy" : "items to buy"));
}

async function shoppingPanel(body) {
  const items = await ctx.store.list("shopping_items");
  const name = h("input", { placeholder: "Add an item, e.g. Milk" });
  const qty = h("input", { placeholder: "Qty", class: "qty" });
  const cat = h("select", {}, CATEGORIES.map((c) => h("option", { value: c }, c)));
  const add = async () => {
    if (!name.value.trim()) return;
    await ctx.store.insert("shopping_items", { name: name.value.trim(), quantity: qty.value.trim() || null, category: cat.value });
    shoppingPanel(body).then(() => body.querySelector("input")?.focus());
  };
  name.addEventListener("keydown", (e) => e.key === "Enter" && add());

  const groups = {};
  for (const it of items.filter((i) => !i.done)) (groups[it.category] ||= []).push(it);
  const done = items.filter((i) => i.done);
  const row = (it) => {
    const cb = h("input", { type: "checkbox", checked: it.done, "aria-label": "Got it" });
    cb.addEventListener("change", async () => {
      await ctx.store.update("shopping_items", it.id, { done: cb.checked });
      shoppingPanel(body);
    });
    return h("li", { class: "item" + (it.done ? " done" : "") },
      h("label", { class: "tick" }, cb, h("span", { class: "box" })),
      h("div", { class: "grow title" }, it.name, it.quantity ? h("span", { class: "muted small" }, ` × ${it.quantity}`) : ""),
      h("button", { class: "icon-btn", title: "Remove", onclick: async () => { await ctx.store.remove("shopping_items", it.id); shoppingPanel(body); } }, "✕"));
  };
  body.replaceChildren(
    h("div", { class: "card add-row" }, name, h("div", { class: "row" }, qty, cat, h("button", { class: "primary", onclick: add }, "Add"))),
    ...CATEGORIES.filter((c) => groups[c]).map((c) => [h("h3", {}, c), h("ul", { class: "list" }, groups[c].map(row))]).flat(),
    items.length === 0 ? h("p", { class: "empty" }, "Your list is empty.") : "",
    done.length ? h("h3", {}, `In the basket (${done.length})`) : "",
    done.length ? h("ul", { class: "list" }, done.map(row)) : "",
    done.length ? h("button", { class: "wide", onclick: async () => {
      for (const d of done) await ctx.store.remove("shopping_items", d.id);
      shoppingPanel(body);
    } }, "Clear ticked items") : "",
    h("div", { class: "row" },
      h("button", { onclick: () => { location.hash = "#food"; } }, "🍽️ Meal plan"),
      h("button", { onclick: () => ctx.openItemDialog({ title: "Do the food shop", section: "shopping", remind_time: "10:00", days: [6] }) }, "⏰ Shopping reminder"))
  );
}

// =====================================================================
// MEAL PLAN (with suggested meals)
// =====================================================================
const SUGGESTIONS = [
  ["Spaghetti bolognese", "Beef mince, Onion, Garlic, Chopped tomatoes, Spaghetti, Parmesan"],
  ["Chicken stir fry", "Chicken breast, Peppers, Spring onions, Noodles, Soy sauce, Ginger"],
  ["Fish and chips (oven)", "White fish fillets, Potatoes, Peas, Lemon"],
  ["Chilli con carne", "Beef mince, Kidney beans, Chopped tomatoes, Onion, Rice, Chilli powder"],
  ["Roast chicken", "Whole chicken, Potatoes, Carrots, Broccoli, Gravy granules"],
  ["Salmon, new potatoes & greens", "Salmon fillets, New potatoes, Green beans, Lemon"],
  ["Vegetable curry", "Chickpeas, Sweet potato, Spinach, Coconut milk, Curry paste, Rice"],
  ["Shepherd's pie", "Lamb mince, Onion, Carrots, Peas, Potatoes, Butter"],
  ["Chicken fajitas", "Chicken breast, Peppers, Onion, Tortilla wraps, Fajita seasoning, Sour cream"],
  ["Sausage & mash", "Sausages, Potatoes, Onion, Peas, Gravy granules"],
  ["Pesto pasta with chicken", "Chicken breast, Pasta, Green pesto, Cherry tomatoes, Spinach"],
  ["Jacket potatoes", "Baking potatoes, Baked beans, Cheddar, Salad leaves"],
  ["Thai green curry", "Chicken thighs, Green curry paste, Coconut milk, Green beans, Rice"],
  ["Homemade burgers", "Beef mince, Burger buns, Lettuce, Tomatoes, Cheese slices, Potatoes"],
  ["Mushroom risotto", "Arborio rice, Mushrooms, Onion, Vegetable stock, Parmesan"],
  ["Prawn linguine", "Prawns, Linguine, Garlic, Chilli, Cherry tomatoes, Lemon"],
  ["Beef stew", "Stewing beef, Carrots, Onion, Potatoes, Beef stock"],
  ["Lentil soup & bread", "Red lentils, Carrots, Onion, Vegetable stock, Crusty bread"],
  ["Toad in the hole", "Sausages, Eggs, Plain flour, Milk, Peas, Gravy granules"],
  ["Halloumi & veg traybake", "Halloumi, Courgette, Peppers, Red onion, Couscous"],
];
const SLOTS = [["breakfast", "Breakfast"], ["lunch", "Lunch"], ["dinner", "Dinner"]];
function weekDays(offset = 0) {
  const now = new Date();
  const monday = new Date(now.getFullYear(), now.getMonth(), now.getDate() - ((now.getDay() + 6) % 7) + offset * 7);
  return [...Array(7)].map((_, i) => new Date(monday.getFullYear(), monday.getMonth(), monday.getDate() + i));
}
let weekOffset = 0;

async function foodCard(el) {
  const today = todayKey();
  const meals = (await ctx.store.list("meals")).filter((m) => m.day === today);
  const dinner = meals.find((m) => m.slot === "dinner");
  el.replaceChildren(h("div", { class: "muted small" }, "Tonight"), h("div", { class: "ellipsis" }, dinner ? dinner.name : "Not planned"));
}

function mealForm(day, slot, meal, body) {
  formDialog({
    title: `${SLOTS.find((s) => s[0] === slot)?.[1] || "Meal"}, ${day.toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "short" })}`,
    fields: [
      { name: "suggestion", label: "Pick a suggestion", type: "select", options: [["", "— or type your own below —"], ...SUGGESTIONS.map(([n]) => [n, n])] },
      { name: "name", label: "Meal", value: meal?.name, placeholder: "e.g. Spaghetti bolognese" },
      { name: "ingredients", label: "Ingredients (comma separated, for the shopping list)", type: "textarea", value: meal?.ingredients },
    ],
    onSave: async (v) => {
      const sug = SUGGESTIONS.find((s) => s[0] === v.suggestion);
      const name = (v.name || "").trim() || sug?.[0];
      if (!name) throw new Error("Pick a suggestion or type a meal.");
      const ingredients = (v.ingredients || "").trim() || (sug && (!v.name || v.name === sug[0]) ? sug[1] : null);
      const row = { day: todayKey(day), slot, name, ingredients };
      if (meal) await ctx.store.update("meals", meal.id, row);
      else await ctx.store.insert("meals", row);
      foodPanel(body);
    },
    onDelete: meal ? async () => { await ctx.store.remove("meals", meal.id); foodPanel(body); } : null,
  });
}

async function foodPanel(body) {
  const days = weekDays(weekOffset);
  const keys = days.map((d) => todayKey(d));
  const meals = (await ctx.store.list("meals")).filter((m) => keys.includes(m.day));
  const today = todayKey();
  const dayBlocks = days.map((d, i) => {
    const k = keys[i];
    return h("div", { class: "card day-card" + (k === today ? " today" : "") },
      h("div", { class: "day-title" }, d.toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "short" })),
      ...SLOTS.map(([slot, label]) => {
        const m = meals.find((x) => x.day === k && x.slot === slot);
        return h("div", { class: "meal-row clickable", onclick: () => mealForm(d, slot, m, body) },
          h("span", { class: "muted small slot" }, label),
          h("span", { class: "grow " + (m ? "" : "muted") }, m ? m.name : "+ add"));
      }));
  });
  const suggestWeek = async () => {
    const used = new Set(meals.map((m) => m.name));
    const pool = SUGGESTIONS.filter((s) => !used.has(s[0])).sort(() => Math.random() - 0.5);
    let n = 0;
    for (let i = 0; i < 7; i++) {
      if (keys[i] < today) continue; // don't plan days that have passed
      if (meals.some((m) => m.day === keys[i] && m.slot === "dinner")) continue;
      const s = pool[n++ % pool.length];
      await ctx.store.insert("meals", { day: keys[i], slot: "dinner", name: s[0], ingredients: s[1] });
    }
    ctx.toast(n ? `Suggested ${n} dinners. Tap one to change it.` : "Every dinner this week is already planned.");
    foodPanel(body);
  };
  const toShopping = async () => {
    const have = new Set((await ctx.store.list("shopping_items")).filter((i) => !i.done).map((i) => i.name.toLowerCase()));
    const counts = {};
    for (const m of meals.filter((x) => x.day >= today)) for (const ing of (m.ingredients || "").split(",").map((s) => s.trim()).filter(Boolean)) counts[ing] = (counts[ing] || 0) + 1;
    let added = 0;
    for (const [ing, c] of Object.entries(counts)) {
      if (have.has(ing.toLowerCase())) continue;
      await ctx.store.insert("shopping_items", { name: ing, quantity: c > 1 ? `for ${c} meals` : null, category: "Other" });
      added++;
    }
    ctx.toast(added ? `Added ${added} ingredients to your shopping list.` : "Nothing new to add.");
  };
  body.replaceChildren(
    h("div", { class: "row week-nav" },
      h("button", { onclick: () => { weekOffset--; foodPanel(body); } }, "‹ Prev"),
      h("b", { class: "grow center" }, weekOffset === 0 ? "This week" : weekOffset === 1 ? "Next week" : `Week of ${days[0].toLocaleDateString("en-GB", { day: "numeric", month: "short" })}`),
      h("button", { onclick: () => { weekOffset++; foodPanel(body); } }, "Next ›")),
    h("div", { class: "row" },
      h("button", { class: "primary", onclick: suggestWeek }, "✨ Suggest dinners"),
      h("button", { onclick: toShopping }, "🛒 Add ingredients to list")),
    ...dayBlocks,
    h("button", { class: "wide", onclick: () => ctx.openItemDialog({ title: "Plan next week's meals", section: "food", remind_time: "18:00", days: [7] }) }, "⏰ Weekly meal-planning reminder")
  );
}

// =====================================================================
// Cards on the Today screen + panel routing
// =====================================================================
const CARD_RENDER = { household: householdCard, news: newsCard, stocks: stocksCard, birthdays: birthdaysCard, sports: sportsCard, shopping: shoppingCard, food: foodCard };
const PANELS = { weather: weatherPanel, stocks: stocksPanel, birthdays: birthdaysPanel, sports: sportsPanel, shopping: shoppingPanel, food: foodPanel, news: newsPanel, household: householdPanel, calendar: calendarPanel, automation: automationPanel, solar: solarPanel, music: musicPanel };

export function renderCards() {
  renderStats().catch((e) => console.warn("sections", e));
}

// ---------- Dashboard theme: stat cards with mini bar charts ----------
function bars(values, color, opts = {}) {
  const ns = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(ns, "svg");
  const n = Math.max(values.length, 1), w = 64, hgt = 30, gap = 2;
  const bw = Math.min(6, (w - gap * (n - 1)) / n);
  const x0 = w - (bw * n + gap * (n - 1)); // right-align short series
  const max = Math.max(...values.map((v) => Math.abs(v)), 0.0001);
  svg.setAttribute("viewBox", `0 0 ${w} ${hgt}`);
  svg.setAttribute("class", "mini-bars");
  values.forEach((v, i) => {
    const r = document.createElementNS(ns, "rect");
    const bh = Math.max(2, (Math.abs(v) / max) * hgt);
    r.setAttribute("x", x0 + i * (bw + gap));
    r.setAttribute("y", hgt - bh);
    r.setAttribute("width", bw);
    r.setAttribute("height", bh);
    r.setAttribute("rx", 1.2);
    r.setAttribute("fill", opts.colorFor ? opts.colorFor(v, i) : color);
    r.setAttribute("opacity", opts.fade ? 0.55 + 0.45 * ((i + 1) / n) : 1);
    svg.append(r);
  });
  return svg;
}

function statCard({ label, value, unit, chart, foot, footClass, href }) {
  return h(href ? "a" : "div", { class: "stat", href },
    h("div", { class: "stat-top" }, h("div", {}, h("div", { class: "stat-label" }, label),
      h("div", { class: "stat-value" }, value, unit ? h("span", { class: "stat-unit" }, " " + unit) : "")), chart),
    h("div", { class: "stat-foot " + (footClass || "") }, foot || ""));
}

const C = { blue: "#3b82f6", purple: "#8b5cf6", orange: "#f97316", green: "#22c55e", red: "#ef4444" };

// ---------- Main sections across the top: News, Calendar, Weather, Sports, Household, Stocks ----------
function secCard({ icon, label, value, unit, chart, lines = [], groups, foot, footClass, href }) {
  return h("a", { class: "stat sec", href },
    h("div", { class: "stat-top" },
      h("div", { class: "sec-main" }, h("div", { class: "stat-label" }, icon, " ", label, h("span", { class: "sec-open" }, "›")),
        value != null ? h("div", { class: "stat-value" }, value, unit ? h("span", { class: "stat-unit" }, " " + unit) : "") : ""),
      chart || ""),
    lines.length ? h("div", { class: "sec-lines" }, ...lines.map((l) => h("div", { class: "sec-line" }, l))) : "",
    groups ? h("div", { class: "sec-groups" }, ...groups.map((g) => h("div", { class: "sec-group" },
      h("div", { class: "sec-head" }, g.title), ...g.lines.map((l) => h("div", { class: "sec-line" }, l))))) : "",
    foot ? h("div", { class: "stat-foot " + (footClass || "") }, foot) : "");
}
const shortDay = (d) => new Date(d).toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short" });

const SEC_BUILD = {
  async news() {
    const items = await getNews("video");
    const fresh = items.filter((i) => Date.now() - new Date(i.date) < 86400_000).length;
    return { icon: "📰", label: "News", value: fresh, unit: "new today", href: "#news",
      lines: items.slice(0, 8).map((i) => i.title), foot: "AI and generative video" };
  },
  async calendar() {
    const data = await loadCalendarData();
    const today = todayKey(), end = isoOf(dayNum(today) + 21);
    const map = eventsByDay(data, today, end);
    const todays = (map.get(today) || []).filter((e) => e.grid);
    const next = [];
    for (const [iso, evs] of [...map.entries()].sort((x, y) => x[0].localeCompare(y[0]))) {
      if (iso <= today) continue;
      const seen = new Set();
      for (const e of evs.filter((e) => e.grid)) { if (seen.has(e.title)) continue; seen.add(e.title); next.push(`${shortDay(iso + "T12:00")} · ${e.icon} ${e.title}`); }
      if (next.length >= 8) break;
    }
    return { icon: "📅", label: "Calendar", value: todays.length, unit: todays.length === 1 ? "thing today" : "things today", href: "#calendar",
      lines: next.slice(0, 8), foot: todays.length ? todays.map((e) => e.title).join(" · ") : "Nothing else on today" };
  },
  async weather() {
    const w = await getWeather();
    const hr = w.data.hourly, d = w.data.daily;
    const i0 = Math.max(0, hr.time.findIndex((t) => new Date(t) >= new Date(Date.now() - 3600_000)));
    const temps = hr.temperature_2m.slice(i0, i0 + 12);
    const rainAt = hr.precipitation_probability.slice(i0, i0 + 12).findIndex((p) => p >= 50);
    return { icon: wx(w.data.current.weather_code)[0], label: "Weather", value: `${Math.round(w.data.current.temperature_2m)}°`, unit: wx(w.data.current.weather_code)[1],
      chart: bars(temps.map((t) => t - Math.min(...temps) + 1), C.purple), href: "#weather",
      lines: [rainAt >= 0 ? `Rain likely from ${hr.time[i0 + rainAt].slice(11, 16)}` : "No rain expected in the next 12 hours",
        ...d.time.slice(1, 6).map((t, i) => `${new Date(t + "T12:00").toLocaleDateString("en-GB", { weekday: "short" })} ${wx(d.weather_code[i + 1])[0]} ${Math.round(d.temperature_2m_max[i + 1])}° / ${Math.round(d.temperature_2m_min[i + 1])}° · rain ${d.precipitation_probability_max[i + 1] ?? 0}%`)],
      foot: `H ${Math.round(d.temperature_2m_max[0])}° · L ${Math.round(d.temperature_2m_min[0])}° · ${w.place || ""}` };
  },
  async sports() {
    const follows = await ctx.store.list("sports_follows");
    if (!follows.length) return { icon: "⚽", label: "Sports", value: null, href: "#sports", lines: ["Pick teams and sports to follow"] };
    const team = follows.find((f) => f.league !== "rss");
    const t = team ? await ctx.store.feeds({ type: "team", league: team.league, id: team.team_id }).catch(() => null) : null;
    const headline = async (kind) => {
      const out = [];
      for (const f of follows.filter((f) => f.league === "rss" && sportKind(f) === kind)) {
        const items = await ctx.store.feeds({ type: "rss", url: f.team_id }).catch(() => []);
        for (const it of items.slice(0, 2)) out.push("📰 " + it.title);
      }
      return out;
    };
    const [footNews, cricNews, squashNews, cricAll] = await Promise.all([headline("football"), headline("cricket"), headline("squash"),
      ctx.store.feeds({ type: "cricket", team: "England" }).catch(() => [])]);
    const football = [];
    if (t?.upcoming[0]) football.push(h("span", {}, "Next: ", vsNode(t.upcoming[0].teams), ` · ${fmtWhen(t.upcoming[0].date)}`));
    if (t?.recent[0]) football.push(h("span", {}, "Last: ", vsNode(t.recent[0].teams, true)));
    for (const n of t?.upcoming.slice(1, 2) || []) football.push(h("span", {}, "Then: ", vsNode(n.teams), ` · ${fmtWhen(n.date)}`));
    football.push(...footNews.slice(0, 2));
    const cricket = [...cricAll.filter(cricketRecent).slice(0, 1).map(cricketLine), ...cricNews.slice(0, 2)];
    const groups = [["⚽ Football", football], ["🏏 Cricket", cricket], ["🎾 Squash", squashNews.slice(0, 2)]]
      .map(([title, lines]) => ({ title, lines: lines.length ? lines : ["Nothing new right now"] }));
    const form = (t?.recent || []).slice(0, 5).reverse();
    const formEl = form.length ? h("span", { class: "sec-form" }, ...form.map((e) => h("span", { class: "res res-" + (e.result || "D") }, e.result || "–"))) : null;
    return { icon: "⚽", label: "Sports", value: formEl, href: "#sports", groups, foot: team ? `Form: ${team.team_name}` : "" };
  },
  async household() {
    const [bins, items] = await Promise.all([loadBinData(), ctx.store.list("shopping_items").catch(() => [])]);
    const left = items.filter((i) => !i.done).length;
    const next = binDays(bins, 1)[0];
    return { icon: "🏠", label: "Household", value: left, unit: left === 1 ? "item to buy" : "items to buy", href: "#household",
      lines: [
        ...(bins.length ? binDays(bins, 3).map(([d, names]) => `🗑️ ${binWhen(d)}: ${names.join(", ")}`) : ["🗑️ Add your bin days"]),
        ...items.filter((i) => !i.done).slice(0, 5).map((i) => `🛒 ${i.name}${i.quantity ? " × " + i.quantity : ""}`)],
      foot: "Bins and shopping" };
  },
  async stocks() {
    const { quotes } = await loadQuotes();
    const valid = quotes.filter((q) => !q.error);
    if (!valid.length) return { icon: "📈", label: "Stocks", value: null, href: "#stocks", lines: ["Add stocks to watch"] };
    const up = valid.filter((q) => q.changePct >= 0).length;
    const avgPct = valid.reduce((a, q) => a + q.changePct, 0) / valid.length;
    const movers = [...valid].sort((a, b) => Math.abs(b.changePct) - Math.abs(a.changePct));
    return { icon: "📈", label: "Stocks", value: `${up}/${valid.length}`, unit: "up today",
      chart: bars(valid.map((q) => q.changePct), C.green, { colorFor: (v) => (v >= 0 ? C.green : C.red) }), href: "#stocks",
      lines: movers.map((q) => `${label(q.symbol, q.name)} ${pct(q.changePct)}`),
      foot: `${avgPct >= 0 ? "▲" : "▼"} ${Math.abs(avgPct).toFixed(2)}% average`, footClass: avgPct >= 0 ? "up" : "down" };
  },
};
SEC_BUILD.automation = async () => ({ icon: "⚙️", label: "Automation", value: null, href: "#automation",
  lines: ["Nothing set up yet", "Tell Claude what you'd like this to do"] });
SEC_BUILD.solar = async () => {
  const r = await ctx.store.solar();
  if (!r.connected) return { icon: "☀️", label: "Solar", value: null, href: "#solar", lines: ["Connect your mySigen account", "Tap to set it up"] };
  const d = r.data;
  if (!d) return { icon: "☀️", label: "Solar", value: null, href: "#solar", lines: [r.error || "Waiting for the first reading"] };
  return { icon: "☀️", label: "Solar", value: kw(d.pv_kw), unit: "solar now", href: "#solar",
    chart: d.battery_pct != null ? batteryIcon(d.battery_pct) : null,
    lines: solarLines(d), foot: (r.error ? "⚠️ " + r.error : "Updated " + ago(r.fetched_at)), footClass: r.error ? "down" : "" };
};
SEC_BUILD.music = async () => {
  const { gigs, follows } = await loadGigs();
  if (gigs.needsKey) return { icon: "🎵", label: "Music", value: null, href: "#music", lines: ["London gigs need a free Ticketmaster key", "Tap to see how to add it"] };
  const mine = followedGigs(gigs);
  const lines = [...mine.slice(0, 3).map((g) => `🎤 ${gigDay(g.date)} · ${gigWho(g)} · ${g.venue || ""}`),
    ...gigs.big.slice(0, 8).map((g) => `🎶 ${gigDay(g.date)} · ${gigWho(g)} · ${g.venue || ""}`)];
  const month = gigs.big.filter((g) => g.date && g.date <= isoOf(dayNum(todayKey()) + 30)).length;
  return { icon: "🎵", label: "Music", value: month, unit: month === 1 ? "big show in 30 days" : "big shows in 30 days", href: "#music",
    lines: lines.length ? lines : ["No London shows found right now"],
    foot: follows.length ? `${mine.length} London date${mine.length === 1 ? "" : "s"} for your ${follows.length} artist${follows.length === 1 ? "" : "s"}` : "Follow artists to see their London dates" };
};
const SEC_ORDER = ["news", "calendar", "weather", "sports", "household", "stocks", "solar", "music", "automation"];

async function renderStats() {
  await Promise.all(SEC_ORDER.map(async (k) => {
    const slot = document.getElementById("sec-" + k);
    if (!slot) return;
    let card;
    try { card = secCard(await SEC_BUILD[k]()); }
    catch (e) { console.warn(k, e); card = secCard({ icon: { news: "📰", calendar: "📅", weather: "🌤️", sports: "⚽", household: "🏠", stocks: "📈", solar: "☀️", music: "🎵" }[k], label: { news: "News", sports: "Sports" }[k] || SECTION_META[k]?.title || k, value: null, href: "#" + k, lines: ["Couldn't load right now"] }); }
    card.id = "sec-" + k;
    slot.replaceWith(card);
  }));
}

// ---------- Dashboard theme: "Coming up" activity list ----------
async function renderComingUp({ items = [], done = new Set() } = {}) {
  const list = document.getElementById("coming-up-list");
  const now = new Date();
  const wd = ((now.getDay() + 6) % 7) + 1;
  const nowHM = now.toTimeString().slice(0, 5);
  const entries = [];

  for (const it of items.filter((i) => i.days.includes(wd) && !done.has(i.id) && i.remind_time >= nowHM)) {
    entries.push({ at: new Date(`${todayKey()}T${it.remind_time}`), icon: "⏰", color: C.blue, title: it.title, sub: it.notes || "Routine", href: it.section ? "#" + it.section : null });
  }
  const [bdays, meals, follows] = await Promise.all([
    ctx.store.list("birthdays").catch(() => []),
    ctx.store.list("meals").catch(() => []),
    ctx.store.list("sports_follows").catch(() => []),
  ]);
  for (const b of bdays) {
    const n = nextBirthday(b);
    if (n.days <= 14) entries.push({ at: n.date, icon: "🎂", color: C.purple, title: `${b.name}'s birthday`, sub: daysText(n.days) + (n.turning ? ` · turns ${n.turning}` : ""), href: "#birthdays" });
  }
  const bins = await loadBinData();
  for (const [date, names] of binDays(bins, 3)) {
    const d = new Date(`${date}T07:00`);
    if (d - now < 3 * 86400_000) entries.push({ at: d, icon: "🗑️", color: "#64748b", title: names.join(", "), sub: "Bin collection", href: "#household" });
  }
  const dinner = meals.find((m) => m.day === todayKey() && m.slot === "dinner");
  if (dinner) entries.push({ at: new Date(`${todayKey()}T18:30`), icon: "🍽️", color: C.orange, title: dinner.name, sub: "Tonight's dinner", href: "#food" });
  const team = follows.find((f) => f.league !== "rss");
  if (team) {
    try {
      const t = await ctx.store.feeds({ type: "team", league: team.league, id: team.team_id });
      for (const nx of t.upcoming.slice(0, 2))
        entries.push({ at: new Date(nx.date), icon: "⚽", color: C.green, title: nx.teams.map((x) => x.short).join(" v "), sub: nx.competition, href: "#sports" });
    } catch { /* ignore */ }
  }
  entries.sort((a, b) => a.at - b.at);
  const when = (d) => {
    const days = Math.round((new Date(d.getFullYear(), d.getMonth(), d.getDate()) - new Date(now.getFullYear(), now.getMonth(), now.getDate())) / 86400_000);
    const t = d.toTimeString().slice(0, 5);
    return days === 0 ? t : days === 1 ? "Tomorrow" : d.toLocaleDateString("en-GB", { weekday: "short", day: "numeric" });
  };
  list.replaceChildren(...(entries.length ? entries.slice(0, 7).map((e) =>
    h(e.href ? "a" : "div", { class: "act", href: e.href },
      h("span", { class: "act-icon", style: `background:${e.color}` }, e.icon),
      h("div", { class: "grow" }, h("div", { class: "act-title ellipsis" }, e.title), h("div", { class: "muted small ellipsis" }, e.sub)),
      h("div", { class: "muted small act-when" }, when(e.at), h("span", { class: "dot", style: `background:${e.color}` }))))
    : [h("li", { class: "muted small" }, "Nothing else today.")]));
}

export async function openPanel(name) {
  if (name === "calendar") calState.data = null;
  const panel = document.getElementById("panel");
  if (!PANELS[name]) {
    panel.hidden = true;
    document.body.classList.remove("panel-open");
    return false;
  }
  document.getElementById("panel-title").textContent = `${SECTION_META[name].icon} ${SECTION_META[name].title}`;
  const body = document.getElementById("panel-body");
  panel.hidden = false;
  document.body.classList.add("panel-open");
  window.scrollTo(0, 0);
  try {
    await PANELS[name](body);
  } catch (e) {
    body.replaceChildren(h("p", { class: "msg" }, e.message));
  }
  return true;
}

// ---------- Sport box on Today: every followed team and sport at a glance ----------
// Which heading a followed thing belongs under in Sports
function sportKind(f) {
  const u = f.team_id || "";
  if (f.league !== "rss" || u.includes("/football")) return "football";
  if (u.includes("cricket")) return "cricket";
  if (u.includes("squash")) return "squash";
  return "other";
}
function sportIcon(f) {
  const u = f.team_id || "";
  if (f.league !== "rss") return "⚽";
  if (u.includes("/teams/")) return u.includes("/football/") ? "📰" : "🏏";
  if (u.includes("cricket")) return "🏏";
  if (u.includes("squash")) return "🎾";
  if (u.includes("football")) return "⚽";
  if (u.includes("tennis")) return "🎾";
  if (u.includes("formula1")) return "🏎️";
  if (u.includes("rugby")) return "🏉";
  if (u.includes("golf")) return "⛳";
  return "🏅";
}
function ago(d) {
  const m = Math.round((Date.now() - new Date(d)) / 60000);
  if (!isFinite(m)) return "";
  if (m < 60) return `${Math.max(m, 1)}m ago`;
  if (m < 1440) return `${Math.round(m / 60)}h ago`;
  return `${Math.round(m / 1440)}d ago`;
}
async function renderSportBox() {
  const list = document.getElementById("sport-box-list");
  if (!list) return;
  const follows = await ctx.store.list("sports_follows");
  if (!follows.length) return list.replaceChildren(h("a", { class: "muted small", href: "#sports" }, "Pick teams and sports to follow"));
  // teams first, then news feeds in the order they were added
  follows.sort((a, b) => (a.league === "rss") - (b.league === "rss"));
  const groups = await Promise.all(follows.map(async (f) => {
    const head = h("a", { class: "sport-group-head", href: "#sports" }, h("span", {}, sportIcon(f)), h("span", { class: "grow ellipsis" }, f.team_name));
    try {
      if (f.league === "rss") {
        const items = (await ctx.store.feeds({ type: "rss", url: f.team_id })).slice(0, 2);
        if (!items.length) return h("div", { class: "sport-group" }, head, h("div", { class: "sport-line muted" }, "No news right now"));
        return h("div", { class: "sport-group" }, head, ...items.map((it) =>
          h("a", { class: "sport-line", href: it.link, target: "_blank", rel: "noopener", title: it.title }, it.title, it.date ? h("span", { class: "muted small" }, ago(it.date)) : "")));
      }
      const t = await ctx.store.feeds({ type: "team", league: f.league, id: f.team_id });
      const last = t.recent[0];
      const lines = [];
      if (last) lines.push(h("div", { class: "sport-line" }, h("span", { class: "res res-" + (last.result || "D") }, last.result || "–"), " ",
        last.teams.map((x) => `${x.short} ${x.score}`).join(" – ")));
      for (const n of t.upcoming.slice(0, 2))
        lines.push(h("div", { class: "sport-line" }, n.teams.map((x) => x.short).join(" v "), h("span", { class: "muted small" }, fmtWhen(n.date))));
      return h("div", { class: "sport-group" }, head, ...lines);
    } catch (e) {
      return h("div", { class: "sport-group" }, head, h("div", { class: "sport-line muted" }, "Couldn't load right now"));
    }
  }));
  list.replaceChildren(...groups);
}

// ---------- AI news (generative video first) ----------
const newsCache = {};
async function getNews(topic) {
  const c = newsCache[topic];
  if (c && Date.now() - c.at < 10 * 60_000) return c.items;
  const items = await ctx.store.feeds({ type: "news", topic });
  newsCache[topic] = { at: Date.now(), items };
  return items;
}
const newsLine = (it, cls = "sport-line") =>
  h("a", { class: cls, href: it.link, target: "_blank", rel: "noopener", title: it.title }, it.title,
    h("span", { class: "muted small" }, [it.source, ago(it.date)].filter(Boolean).join(" · ")));

async function newsCard(el) {
  const items = (await getNews("video")).slice(0, 2);
  el.replaceChildren(...(items.length ? items.map((it) => h("div", { class: "small ellipsis" }, "🎬 " + it.title)) : [h("div", { class: "muted small" }, "No video news right now")]));
}

async function renderNewsBox() {
  const list = document.getElementById("news-box-list");
  if (!list) return;
  try {
    const items = (await getNews("video")).slice(0, 4);
    list.replaceChildren(...(items.length ? items.map((it) => newsLine(it, "news-line")) : [h("div", { class: "muted small" }, "No video news right now")]));
  } catch {
    list.replaceChildren(h("div", { class: "muted small" }, "Couldn't load right now"));
  }
}

async function newsPanel(body) {
  body.replaceChildren(h("p", { class: "muted" }, "Loading…"));
  const block = async (title, topic, n) => {
    try {
      const items = (await getNews(topic)).slice(0, n);
      return h("div", { class: "card" }, h("h3", {}, title), h("ul", { class: "news" }, items.map((it) =>
        h("li", {}, h("a", { href: it.link, target: "_blank", rel: "noopener" }, it.title),
          it.summary ? h("div", { class: "small news-sum" }, it.summary) : "",
          h("div", { class: "muted small" }, [it.source, ago(it.date)].filter(Boolean).join(" · "))))));
    } catch (e) {
      return h("div", { class: "card" }, h("h3", {}, title), h("p", { class: "msg" }, e.message));
    }
  };
  const [video, image, ai] = await Promise.all([block("🎬 Generative video", "video", 12), block("🖼️ AI images", "image", 8), block("🤖 AI in general", "ai", 8)]);
  body.replaceChildren(video, image, ai,
    h("div", { class: "card" }, h("h3", {}, "🏆 Leading models"),
      h("p", { class: "small" }, "Video: Kling, Seedance, HappyWan / Wan, Muse Video, PixVerse, MiniMax. Images: GPT Image, Nano Banana, MAI-Image, FLUX, Kling Image. Sora and Veo are left out."),
      h("div", { class: "row" },
        h("a", { class: "btn-link", href: "https://artificialanalysis.ai/video/leaderboard/text-to-video", target: "_blank", rel: "noopener" }, "Video leaderboard ›"),
        h("a", { class: "btn-link", href: "https://artificialanalysis.ai/image/leaderboard/text-to-image", target: "_blank", rel: "noopener" }, "Image leaderboard ›"))),
    h("p", { class: "muted small center" }, "Headlines from Google News, The Verge and TechCrunch. Updated every 15 minutes. Leaderboards by Artificial Analysis."));
}

// ---------- Household: bin collections + shopping ----------
const BIN_PRESETS = [
  ["Recycling", "#2563eb"], ["Food waste", "#16a34a"], ["Rubbish", "#334155"], ["Garden waste", "#a16207"],
];
const dayNum = (iso) => Math.round(Date.UTC(+iso.slice(0, 4), +iso.slice(5, 7) - 1, +iso.slice(8, 10)) / 86400_000);
const isoOf = (n) => new Date(n * 86400_000).toISOString().slice(0, 10);
function nextCollection(b, fromIso = todayKey()) {
  const start = dayNum(b.start_date), from = dayNum(fromIso), period = 7 * (b.every_weeks || 1);
  if (from <= start) return b.start_date;
  return isoOf(start + Math.ceil((from - start) / period) * period);
}
// one-off changes (bank holidays): everything due on from_date goes out on to_date
let binChanges = [];
async function loadBinData() {
  const [bins, changes] = await Promise.all([
    ctx.store.list("bins").catch(() => []),
    ctx.store.list("bin_date_changes").catch(() => []),
  ]);
  binChanges = changes;
  return bins;
}
function binDates(b, count = 3) {
  const moved = new Map(binChanges.map((c) => [c.from_date, c.to_date]));
  const today = todayKey(), period = 7 * (b.every_weeks || 1);
  // start a little in the past: an earlier collection may have been moved to today or later
  let d = nextCollection(b, isoOf(dayNum(today) - 14));
  const out = [];
  for (let i = 0; i < count + 4; i++) {
    const eff = moved.get(d) || d;
    if (eff >= today) out.push(eff);
    d = isoOf(dayNum(d) + period);
  }
  return out.sort().slice(0, count);
}
// next few collection days, each with the bins collected that day
function binDays(bins, count = 3) {
  const map = new Map();
  for (const b of bins) for (const d of binDates(b, count)) {
    if (!map.has(d)) map.set(d, []);
    map.get(d).push(b.name);
  }
  return [...map.entries()].sort((a, b) => a[0].localeCompare(b[0])).slice(0, count);
}
function binWhen(iso) {
  const diff = dayNum(iso) - dayNum(todayKey());
  const date = new Date(`${iso}T12:00`).toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short" });
  return diff === 0 ? `Today (${date})` : diff === 1 ? `Tomorrow (${date})` : date;
}
const binDot = (color) => h("span", { class: "dot", style: `background:${color};width:10px;height:10px` });

async function householdCard(el) {
  const [bins, items] = await Promise.all([loadBinData(), ctx.store.list("shopping_items").catch(() => [])]);
  const next = binDays(bins, 1)[0];
  const left = items.filter((i) => !i.done).length;
  el.replaceChildren(
    next ? h("div", { class: "small" }, "🗑️ ", h("b", {}, next[1].join(", ")), h("div", { class: "muted small" }, binWhen(next[0])))
      : h("div", { class: "muted small" }, "🗑️ Add your bin days"),
    h("div", { class: "small", style: "margin-top:.35rem" }, `🛒 ${left} ${left === 1 ? "item" : "items"} to buy`));
}

function binForm(body, b) {
  formDialog({
    title: b?.id ? `Edit ${b.name}` : `Add ${b?.name || "a bin"}`,
    fields: [
      { name: "name", label: "Bin", required: true, value: b?.name || "", placeholder: "e.g. Recycling" },
      { name: "color", label: "Colour", type: "color", value: b?.color || "#2563eb" },
      { name: "every_weeks", label: "Collected", type: "select", value: b?.every_weeks || 1,
        options: [[1, "Every week"], [2, "Every 2 weeks"], [3, "Every 3 weeks"], [4, "Every 4 weeks"]] },
      { name: "start_date", label: "A usual collection date (ignore holiday changes)", type: "date", required: true, value: b ? nextCollection(b) : "" },
      { name: "remind", label: "Remind me the evening before", type: "select", value: b ? String(b.remind) : "true", options: [["true", "Yes"], ["false", "No"]] },
      { name: "remind_time", label: "Reminder time", type: "time", value: (b?.remind_time || "19:00").slice(0, 5) },
    ],
    onSave: async (v) => {
      const row = { name: v.name.trim(), color: v.color, every_weeks: +v.every_weeks, start_date: v.start_date, remind: v.remind === "true", remind_time: v.remind_time || "19:00" };
      if (b?.id) await ctx.store.update("bins", b.id, row); else await ctx.store.insert("bins", row);
      householdPanel(body);
    },
    onDelete: b?.id ? async () => { await ctx.store.remove("bins", b.id); householdPanel(body); } : null,
  });
}

const CLAUDE_PROJECT = "https://claude.ai/code/project/chan_019deeAuzVwGti3BcYFiAbpJ";
const CHECK_REQUEST = "Please check my bin collection dates on the Waltham Forest council website (including any bank holiday changes) and update the Household section of my routine app.";
async function askClaudeToCheck() {
  let copied = false;
  try { await navigator.clipboard.writeText(CHECK_REQUEST); copied = true; } catch { /* clipboard blocked */ }
  window.open(CLAUDE_PROJECT, "_blank", "noopener");
  ctx.toast(copied ? "Request copied. Paste it into the Claude chat and send." : CHECK_REQUEST);
}

async function householdPanel(body) {
  body.replaceChildren(h("p", { class: "muted" }, "Loading…"));
  const bins = await loadBinData();
  const upcoming = binDays(bins, 4);
  const binRow = (b) => {
    const how = b.every_weeks === 1 ? "Every week" : `Every ${b.every_weeks} weeks`;
    const rem = b.remind ? ` · reminder ${String(b.remind_time).slice(0, 5)} the evening before` : "";
    return h("li", { class: "item", onclick: () => binForm(body, b), style: "cursor:pointer" },
      binDot(b.color),
      h("div", { class: "grow" }, h("b", {}, b.name), h("div", { class: "muted small" }, `${how} · next ${binWhen(binDates(b, 1)[0] || nextCollection(b))}${rem}`)));
  };
  const binsCard = h("div", { class: "card" },
    h("div", { class: "row" }, h("h3", { class: "grow" }, "🗑️ Bin collections"), h("button", { onclick: () => binForm(body, null) }, "+ Add bin")),
    bins.length
      ? h("div", {},
          h("div", { class: "muted small" }, "Coming up"),
          h("ul", { class: "list" }, upcoming.map(([d, names]) => h("li", { class: "mini-row" },
            h("span", { class: "grow" }, h("b", {}, binWhen(d))), h("span", { class: "small" }, names.join(", "))))),
          h("div", { class: "muted small", style: "margin-top:.6rem" }, "Your bins (tap to edit)"),
          h("ul", { class: "list" }, bins.map(binRow)))
      : h("div", {},
          h("p", { class: "small" }, "Add each bin with its next collection date and how often it's collected. You'll get a reminder the evening before."),
          h("div", { class: "row wrap" }, BIN_PRESETS.map(([n, c]) => h("button", { onclick: () => binForm(body, { name: n, color: c, every_weeks: n === "Rubbish" || n === "Garden waste" ? 2 : 1, start_date: todayKey(), remind: true, remind_time: "19:00", id: null, _new: true }) }, "+ " + n)))),
    h("div", { class: "row wrap", style: "margin-top:.6rem" },
      h("button", { onclick: askClaudeToCheck }, "🤖 Ask Claude to check dates")),
    h("p", { class: "muted small" }, "Copies a request and opens your Claude project. Paste it into the chat and send."));
  const fmt = (iso) => new Date(`${iso}T12:00`).toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short" });
  const changesCard = h("div", { class: "card" },
    h("div", { class: "row" }, h("h3", { class: "grow" }, "📅 Holiday date changes"), h("button", { onclick: () => formDialog({
      title: "Collection day moved",
      fields: [
        { name: "from_date", label: "Usual collection day", type: "date", required: true },
        { name: "to_date", label: "Moved to", type: "date", required: true },
      ],
      onSave: async (v) => { await ctx.store.insert("bin_date_changes", { from_date: v.from_date, to_date: v.to_date }); householdPanel(body); },
    }) }, "+ Add")),
    binChanges.length
      ? h("ul", { class: "list" }, [...binChanges].sort((a, b) => a.from_date.localeCompare(b.from_date)).map((c) => h("li", { class: "mini-row" },
          h("span", { class: "grow small" }, `${fmt(c.from_date)} → `, h("b", {}, fmt(c.to_date))),
          h("button", { class: "icon-btn", title: "Remove", onclick: async () => {
            await ctx.store.removeWhere("bin_date_changes", "from_date", c.from_date); householdPanel(body);
          } }, "✕"))))
      : h("p", { class: "muted small" }, "When the council moves collections for a bank holiday, add the change here so your reminders follow it."));
  const shop = h("div", {});
  body.replaceChildren(binsCard, changesCard, h("h3", { class: "section-h", style: "margin-top:1rem" }, "🛒 Shopping list"), shop);
  await shoppingPanel(shop);
}

// ---------- Calendar: everything the app knows, by day ----------
const CAL_MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const calState = { month: null, selected: null, data: null };
const HOLIDAY_WORDS = /holiday|\bbreak\b|last day of term|half[- ]?term|inset|training day|staff development|term (starts|ends|begins)|start of term|end of term|first day|last day|school closed|closure|closed|bank holiday|break[s]? up|return to school|pupils return/i;

async function loadCalendarData() {
  const [items, birthdays, bins, meals, events, follows] = await Promise.all([
    ctx.store.listItems().catch(() => []),
    ctx.store.list("birthdays").catch(() => []),
    loadBinData(),
    ctx.store.list("meals").catch(() => []),
    ctx.store.list("events").catch(() => []),
    ctx.store.list("sports_follows").catch(() => []),
  ]);
  const subs = await ctx.store.list("calendar_subs").catch(() => []);
  const subEvents = [];
  await Promise.all(subs.map(async (c) => {
    try {
      const evs = await ctx.store.feeds({ type: "ics", url: c.url });
      for (const e of evs) if (!c.only_holidays || HOLIDAY_WORDS.test(e.title)) subEvents.push({ ...e, sub: c });
    } catch (err) { console.warn("calendar", c.name, err); }
  }));
  let fixtures = [];
  await Promise.all(follows.filter((f) => f.league !== "rss").map(async (f) => {
    try {
      const t = await ctx.store.feeds({ type: "team", league: f.league, id: f.team_id });
      fixtures.push(...[...t.recent, ...t.upcoming].map((e) => ({ ...e, team: f.team_name })));
    } catch { /* offline */ }
  }));
  return { items, birthdays, bins, meals, events, fixtures, subs, subEvents };
}

// collection dates for one bin between two days (inclusive), with holiday moves applied
function binDatesBetween(b, fromIso, toIso) {
  const moved = new Map(binChanges.map((c) => [c.from_date, c.to_date]));
  const period = 7 * (b.every_weeks || 1);
  let d = nextCollection(b, isoOf(dayNum(fromIso) - 14));
  const out = [];
  while (d <= isoOf(dayNum(toIso) + 14)) {
    const eff = moved.get(d) || d;
    if (eff >= fromIso && eff <= toIso) out.push(eff);
    d = isoOf(dayNum(d) + period);
  }
  return out;
}

function eventsByDay(data, fromIso, toIso) {
  const map = new Map();
  const add = (iso, e) => { if (iso < fromIso || iso > toIso) return; if (!map.has(iso)) map.set(iso, []); map.get(iso).push(e); };
  for (let n = dayNum(fromIso); n <= dayNum(toIso); n++) {
    const iso = isoOf(n);
    const d = new Date(`${iso}T12:00`);
    const wd = ((d.getDay() + 6) % 7) + 1;
    for (const it of data.items) if (it.days?.includes(wd))
      add(iso, { kind: "routine", time: it.remind_time, title: it.title, icon: "⏰", color: "#3b82f6", grid: false, href: it.section ? "#" + it.section : null });
    for (const b of data.birthdays) {
      let m = b.month, dd = b.day;
      const leap = (y) => (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0;
      if (m === 2 && dd === 29 && !leap(d.getFullYear())) { m = 3; dd = 1; }
      if (d.getMonth() + 1 === m && d.getDate() === dd) {
        const age = b.year ? ` (${d.getFullYear() - b.year})` : "";
        add(iso, { kind: "birthday", title: `${b.name}'s birthday${age}`, icon: "🎂", color: "#8b5cf6", grid: true, href: "#birthdays" });
      }
    }
  }
  const binsOn = new Map();
  for (const b of data.bins) for (const iso of binDatesBetween(b, fromIso, toIso)) {
    if (!binsOn.has(iso)) binsOn.set(iso, []);
    binsOn.get(iso).push(b.name);
  }
  for (const [iso, names] of binsOn) add(iso, { kind: "bins", title: "Bins: " + names.join(", "), icon: "🗑️", color: "#64748b", grid: true, href: "#household" });
  for (const m of data.meals) add(m.day, { kind: "meal", title: `${m.slot === "dinner" ? "Dinner" : m.slot}: ${m.name}`, icon: "🍽️", color: "#f97316", grid: false, href: "#food" });
  for (const f of data.fixtures) {
    const dt = new Date(f.date);
    const score = f.completed ? " " + f.teams.map((x) => x.score).join("–") : "";
    add(todayKey(dt), { kind: "sport", time: dt.toTimeString().slice(0, 5), title: f.teams.map((x) => x.short).join(" v ") + score, icon: "⚽", color: "#22c55e", grid: true, href: "#sports" });
  }
  for (const e of data.subEvents || []) {
    if (e.allDay) {
      const last = e.end ? dayNum(e.end) - 1 : dayNum(e.start); // .ics all-day end dates are exclusive
      for (let n = Math.max(dayNum(e.start), dayNum(fromIso)); n <= Math.min(last, dayNum(toIso)); n++)
        add(isoOf(n), { kind: "school", title: e.title, notes: e.sub.name, icon: "🏫", color: e.sub.color, grid: true });
    } else {
      const dt = new Date(e.start);
      add(todayKey(dt), { kind: "school", time: dt.toTimeString().slice(0, 5), title: e.title, notes: e.sub.name, icon: "🏫", color: e.sub.color, grid: true });
    }
  }
  for (const ev of data.events) add(ev.date, { kind: "event", time: ev.time ? String(ev.time).slice(0, 5) : null, title: ev.title, notes: ev.notes, icon: "📌", color: "#ef4444", grid: true, event: ev });
  for (const list of map.values()) list.sort((a, b) => (a.time || "00:00").localeCompare(b.time || "00:00"));
  return map;
}

function eventForm(body, ev, date) {
  formDialog({
    title: ev ? "Edit event" : "Add an event",
    fields: [
      { name: "title", label: "What", required: true, value: ev?.title || "", placeholder: "e.g. Dentist" },
      { name: "date", label: "Date", type: "date", required: true, value: ev?.date || date || todayKey() },
      { name: "time", label: "Time (optional)", type: "time", value: ev?.time ? String(ev.time).slice(0, 5) : "" },
      { name: "notes", label: "Notes", type: "textarea", value: ev?.notes || "" },
    ],
    onSave: async (v) => {
      const row = { title: v.title.trim(), date: v.date, time: v.time || null, notes: v.notes?.trim() || null };
      if (ev) await ctx.store.update("events", ev.id, row); else await ctx.store.insert("events", row);
      calState.data = null; calState.selected = row.date;
      calendarPanel(body);
    },
    onDelete: ev ? async () => { await ctx.store.remove("events", ev.id); calState.data = null; calendarPanel(body); } : null,
  });
}

function subForm(body, c) {
  formDialog({
    title: c ? `Edit ${c.name}` : "Link a calendar",
    fields: [
      { name: "name", label: "Name", required: true, value: c?.name || "" },
      { name: "url", label: "Public calendar link (.ics, Google Calendar)", required: true, value: c?.url || "", placeholder: "https://calendar.google.com/calendar/ical/…/public/basic.ics" },
      { name: "only_holidays", label: "Show", type: "select", value: c ? String(c.only_holidays) : "true", options: [["true", "Holidays, INSET days and term dates only"], ["false", "All events"]] },
      { name: "color", label: "Colour", type: "color", value: c?.color || "#0ea5e9" },
    ],
    onSave: async (v) => {
      const row = { name: v.name.trim(), url: v.url.trim(), only_holidays: v.only_holidays === "true", color: v.color };
      if (c) await ctx.store.update("calendar_subs", c.id, row); else await ctx.store.insert("calendar_subs", row);
      calState.data = null; calendarPanel(body);
    },
    onDelete: c ? async () => { await ctx.store.remove("calendar_subs", c.id); calState.data = null; calendarPanel(body); } : null,
  });
}

async function calendarPanel(body) {
  const today = todayKey();
  if (!calState.month) { const n = new Date(); calState.month = new Date(n.getFullYear(), n.getMonth(), 1); }
  if (!calState.selected) calState.selected = today;
  if (!calState.data) {
    body.replaceChildren(h("p", { class: "muted" }, "Loading…"));
    calState.data = await loadCalendarData();
  }
  const m0 = calState.month;
  const first = new Date(m0.getFullYear(), m0.getMonth(), 1);
  const gridStart = new Date(first); gridStart.setDate(1 - ((first.getDay() + 6) % 7));
  const cells = [...Array(42)].map((_, i) => { const d = new Date(gridStart); d.setDate(gridStart.getDate() + i); return d; });
  const fromIso = todayKey(cells[0]), toIso = todayKey(cells[41]);
  const byDay = eventsByDay(calState.data, fromIso, toIso);
  const go = (delta) => { calState.month = new Date(m0.getFullYear(), m0.getMonth() + delta, 1); calendarPanel(body); };

  const head = h("div", { class: "cal-head" },
    h("button", { class: "icon-btn", title: "Previous month", onclick: () => go(-1) }, "‹"),
    h("h3", { class: "grow center" }, `${CAL_MONTHS[m0.getMonth()]} ${m0.getFullYear()}`),
    h("button", { class: "icon-btn", title: "Next month", onclick: () => go(1) }, "›"),
    h("button", { onclick: () => { const n = new Date(); calState.month = new Date(n.getFullYear(), n.getMonth(), 1); calState.selected = today; calendarPanel(body); } }, "Today"));
  const grid = h("div", { class: "cal-grid" },
    ...["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"].map((d) => h("div", { class: "cal-dow" }, d)),
    ...cells.map((d) => {
      const iso = todayKey(d);
      const evs = (byDay.get(iso) || []).filter((e) => e.grid);
      const cls = ["cal-cell", d.getMonth() !== m0.getMonth() ? "other" : "", iso === today ? "today" : "", iso === calState.selected ? "sel" : ""].join(" ");
      return h("button", { class: cls, type: "button", onclick: () => { calState.selected = iso; if (d.getMonth() !== m0.getMonth()) calState.month = new Date(d.getFullYear(), d.getMonth(), 1); calendarPanel(body); } },
        h("span", { class: "cal-num" }, d.getDate()),
        h("span", { class: "cal-evs" }, ...evs.slice(0, 3).map((e) => h("span", { class: "cal-ev", style: `--c:${e.color}`, title: e.title }, h("span", { class: "cal-ev-icon" }, e.icon), h("span", { class: "cal-ev-text" }, e.title))),
          evs.length > 3 ? h("span", { class: "cal-more" }, `+${evs.length - 3}`) : ""));
    }));
  const sel = calState.selected;
  const dayEvents = eventsByDay(calState.data, sel, sel).get(sel) || [];
  const selDate = new Date(`${sel}T12:00`).toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long" });
  const dayCard = h("div", { class: "card" },
    h("div", { class: "row" }, h("h3", { class: "grow" }, selDate), h("button", { onclick: () => eventForm(body, null, sel) }, "+ Add event")),
    dayEvents.length
      ? h("div", { class: "activity" }, ...dayEvents.map((e) => h(e.href || e.event ? "a" : "div", {
          class: "act", href: e.href || undefined,
          onclick: e.event ? (ev) => { ev.preventDefault(); eventForm(body, e.event); } : undefined,
        },
          h("span", { class: "act-icon", style: `background:${e.color}` }, e.icon),
          h("div", { class: "grow" }, h("div", { class: "act-title ellipsis" }, e.title), e.notes ? h("div", { class: "muted small ellipsis" }, e.notes) : ""),
          e.time ? h("div", { class: "muted small act-when" }, e.time) : "")))
      : h("p", { class: "muted small" }, "Nothing on this day."));
  const subsCard = h("div", { class: "card" },
    h("div", { class: "row" }, h("h3", { class: "grow" }, "🏫 Linked calendars"), h("button", { onclick: () => subForm(body, null) }, "+ Add")),
    (calState.data.subs || []).length
      ? h("ul", { class: "list" }, calState.data.subs.map((c) => h("li", { class: "item", style: "cursor:pointer", onclick: () => subForm(body, c) },
          binDot(c.color), h("div", { class: "grow" }, h("b", {}, c.name), h("div", { class: "muted small" }, c.only_holidays ? "Holidays, INSET days and term dates only" : "All events")))))
      : h("p", { class: "muted small" }, "Link a public calendar, such as a school's Google Calendar, to see its holidays here."));
  const bdays = [...calState.data.birthdays].map((b) => ({ b, n: nextBirthday(b) })).sort((x, y) => x.n.days - y.n.days).slice(0, 6);
  const bdayCard = h("div", { class: "card" },
    h("div", { class: "row" }, h("h3", { class: "grow" }, "🎂 Birthdays"), h("a", { class: "muted small", href: "#birthdays" }, "Manage ›")),
    bdays.length
      ? h("div", { class: "activity" }, ...bdays.map(({ b, n }) => h("div", { class: "act" },
          h("span", { class: "act-icon", style: "background:#8b5cf6" }, "🎂"),
          h("div", { class: "grow" }, h("div", { class: "act-title ellipsis" }, b.name),
            h("div", { class: "muted small" }, n.date.toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "long" }) + (n.turning ? ` · turns ${n.turning}` : ""))),
          h("div", { class: "muted small act-when" }, daysText(n.days)))))
      : h("p", { class: "muted small" }, h("a", { href: "#birthdays" }, "Add birthdays"), " to see them here."));
  body.replaceChildren(bdayCard, h("div", { class: "card cal-card" }, head, grid), dayCard, subsCard,
    h("p", { class: "muted small center" }, "Shows your events, school holidays, birthdays, bin days, Spurs games and meals. Routine items and meals are listed under each day."));
}
export function resetCalendar() { calState.data = null; }

// ---------- Automation (to be filled in later) ----------
// =====================================================================
// MUSIC: London gigs for the next 12 months (Ticketmaster, through the feeds function)
// =====================================================================
async function loadGigs() {
  const follows = await ctx.store.list("music_follows").catch(() => []);
  const gigs = await ctx.store.feeds({ type: "gigs", artists: follows.map((f) => f.name) });
  return { gigs, follows };
}
const gigWho = (g) => g.artists?.[0] || g.name;
const gigDay = (d) => (d ? new Date(d + "T12:00").toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short" }) : "Date TBC");
function followedGigs(gigs) {
  const seen = new Set();
  return Object.values(gigs.followed || {}).flat()
    .filter((g) => !seen.has(g.id) && seen.add(g.id))
    .sort((a, b) => (a.date || "").localeCompare(b.date || ""));
}
function gigRow(g) {
  return h("a", { class: "gig", href: g.url || "#", target: "_blank", rel: "noopener" },
    g.image ? h("img", { class: "gig-img", src: g.image, alt: "", loading: "lazy" }) : h("span", { class: "gig-img" }, "🎵"),
    h("div", { class: "grow", style: "min-width:0" },
      h("div", { class: "ellipsis" }, h("b", {}, gigWho(g)), g.name && g.name !== gigWho(g) ? h("span", { class: "muted small" }, " · " + g.name) : ""),
      h("div", { class: "muted small ellipsis" }, `${gigDay(g.date)}${g.time ? " " + g.time : ""} · ${g.venue || ""}${g.genre && g.genre !== "Undefined" ? " · " + g.genre : ""}`)),
    g.status && g.status !== "onsale" ? h("span", { class: "res res-D", title: g.status }, g.status === "offsale" ? "Sold out?" : g.status) : "");
}
async function musicPanel(body) {
  body.replaceChildren(h("p", { class: "muted" }, "Loading London gigs…"));
  const { gigs, follows } = await loadGigs();
  if (gigs.needsKey) {
    return body.replaceChildren(h("div", { class: "card" }, h("h3", {}, "🎵 One step to switch this on"),
      h("p", { class: "small" }, "London tour dates come from Ticketmaster, which needs a free developer key."),
      h("ol", { class: "small" },
        h("li", {}, "Sign up at ", h("a", { href: "https://developer-acct.ticketmaster.com/user/register", target: "_blank", rel: "noopener" }, "developer.ticketmaster.com"), " and copy your Consumer Key."),
        h("li", {}, "In Supabase, open ", h("a", { href: "https://supabase.com/dashboard/project/qothvfninrmjecgxcqfr/functions/secrets", target: "_blank", rel: "noopener" }, "Edge Functions › Secrets"), " and add a secret named TICKETMASTER_KEY with that key."),
        h("li", {}, "Come back here. It works straight away.")),
      followCard(body, follows)));
  }
  const mine = followedGigs(gigs);
  const byMonth = new Map();
  for (const g of gigs.big) {
    const k = g.date ? g.date.slice(0, 7) : "TBC";
    if (!byMonth.has(k)) byMonth.set(k, []);
    byMonth.get(k).push(g);
  }
  body.replaceChildren(
    h("div", { class: "card" }, h("h3", {}, "🎤 Your artists in London"),
      ...(follows.length ? (mine.length ? mine.map(gigRow) : [h("p", { class: "muted small" }, "No London dates in the next 12 months yet.")])
        : [h("p", { class: "muted small" }, "Follow artists below to see their London dates here.")])),
    followCard(body, follows),
    h("h2", { class: "sport-heading" }, "🎶 Big London shows, next 12 months"),
    ...[...byMonth.entries()].map(([k, list]) => h("div", { class: "card" },
      h("h3", {}, k === "TBC" ? "Date to be confirmed" : new Date(k + "-15T12:00").toLocaleDateString("en-GB", { month: "long", year: "numeric" })),
      ...list.map(gigRow))),
    byMonth.size ? "" : h("p", { class: "empty" }, "No big London shows found right now."),
    h("p", { class: "muted small center" }, "Dates and tickets from Ticketmaster. Venues: The O2, Wembley, OVO Arena, Royal Albert Hall, Eventim Apollo, Brixton Academy, Ally Pally, Hyde Park and more."));
}
function followCard(body, follows) {
  const name = h("input", { placeholder: "Artist or band, e.g. Coldplay" });
  const add = async () => {
    const n = name.value.trim();
    if (!n) return;
    if (follows.some((f) => f.name.toLowerCase() === n.toLowerCase())) { name.value = ""; return; }
    await ctx.store.insert("music_follows", { name: n });
    musicPanel(body);
  };
  name.addEventListener("keydown", (e) => e.key === "Enter" && add());
  return h("div", { class: "card" }, h("h3", {}, "Artists you follow"),
    h("div", { class: "row" }, name, h("button", { class: "primary", onclick: add }, "Follow")),
    h("div", { class: "pills" }, ...follows.map((f) => h("span", { class: "pill" }, f.name, " ",
      h("button", { class: "icon-btn", title: "Unfollow", onclick: async () => { await ctx.store.remove("music_follows", f.id); musicPanel(body); } }, "✕")))));
}

// =====================================================================
// SOLAR (Sigenergy / mySigen)
// =====================================================================
const kw = (v) => (v == null ? "–" : `${(+v).toFixed(Math.abs(v) < 10 ? 2 : 1)} kW`);
function batteryIcon(pct) {
  const el = h("span", { class: "batt", title: `Battery ${Math.round(pct)}%` }, h("span", { class: "batt-fill" }), h("b", {}, `${Math.round(pct)}%`));
  el.style.setProperty("--pct", Math.max(0, Math.min(100, pct)) + "%");
  return el;
}
// Sigenergy's sign for battery and grid power isn't documented, so show the size and let the words do the rest.
function solarLines(d) {
  const out = [];
  if (d.battery_pct != null) out.push(`🔋 Battery ${Math.round(d.battery_pct)}%${d.battery_kw ? ` · ${kw(Math.abs(d.battery_kw))} ${d.battery_kw > 0 ? "charging" : "discharging"}` : ""}`);
  if (d.home_kw != null) out.push(`🏠 Home using ${kw(d.home_kw)}`);
  if (d.grid_kw != null) out.push(`🔌 Grid ${d.grid_kw === 0 ? "idle" : `${kw(Math.abs(d.grid_kw))} ${d.grid_kw > 0 ? "importing" : "exporting"}`}`);
  if (d.pv_today_kwh != null) out.push(`☀️ ${(+d.pv_today_kwh).toFixed(1)} kWh made today`);
  if (d.ev_kw) out.push(`🚗 Car charging ${kw(d.ev_kw)}`);
  return out;
}

async function solarPanel(body) {
  body.replaceChildren(h("p", { class: "muted" }, "Loading…"));
  const status = await ctx.store.sigenStatus();
  if (!status) return body.replaceChildren(sigenLoginCard(body));
  const r = await ctx.store.solar();
  const d = r.data;
  const tile = (icon, label, value) => h("div", { class: "solar-tile" }, h("div", { class: "solar-icon" }, icon), h("div", { class: "muted small" }, label), h("b", { class: "mono" }, value));
  body.replaceChildren(
    r.error ? h("p", { class: "banner" }, "⚠️ " + r.error) : "",
    d ? h("div", { class: "card" },
      h("div", { class: "solar-grid" },
        tile("☀️", "Solar now", kw(d.pv_kw)),
        tile("🔋", "Battery", d.battery_pct != null ? `${Math.round(d.battery_pct)}%` : "–"),
        tile("🏠", "Home", kw(d.home_kw)),
        tile("🔌", "Grid", kw(d.grid_kw))),
      h("div", { class: "sec-lines", style: "margin-top:.7rem" }, ...solarLines(d).map((l) => h("div", { class: "small" }, l))),
      h("p", { class: "muted small" }, "Updated " + ago(r.fetched_at) + ". Sigenergy allows a fresh reading about every 5 minutes."))
      : h("div", { class: "card" }, h("p", {}, "No reading yet.")),
    h("div", { class: "card" }, h("h3", {}, "mySigen account"),
      h("p", { class: "small" }, `Connected as ${status.email}.`),
      h("div", { class: "row" },
        h("button", { onclick: () => body.replaceChildren(sigenLoginCard(body, status.email)) }, "Change login"),
        h("button", { class: "danger", onclick: async () => {
          if (!confirm("Disconnect mySigen and delete the saved login?")) return;
          await ctx.store.removeSigenLogin();
          solarPanel(body);
        } }, "Disconnect"))));
}

function sigenLoginCard(body, email = "") {
  const em = h("input", { type: "email", autocomplete: "username", placeholder: "Email you use for mySigen", value: email });
  const pw = h("input", { type: "password", autocomplete: "current-password", placeholder: "mySigen password" });
  const msg = h("p", { class: "msg", role: "status" });
  const save = h("button", { class: "primary", type: "submit" }, "Connect");
  const form = h("form", { class: "card" },
    h("h3", {}, "☀️ Connect your mySigen account"),
    h("p", { class: "small" }, "Type the email and password you use in the mySigen app. They go straight to your own Supabase database: the password is locked in its Vault, the app can never show it again, and only your solar data fetcher can use it."),
    h("label", {}, "Email", em), h("label", {}, "Password", pw), msg,
    h("div", { class: "row end" }, save));
  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    if (!em.value.trim() || !pw.value) { msg.textContent = "Please fill in both."; return; }
    save.disabled = true; msg.textContent = "Saving and checking…";
    try {
      await ctx.store.saveSigenLogin(em.value.trim(), pw.value);
      pw.value = "";
      const r = await ctx.store.solar(true);
      if (r.error) { msg.textContent = r.error; save.disabled = false; return; }
      solarPanel(body);
      renderStats();
    } catch (err) { msg.textContent = err.message; save.disabled = false; }
  });
  return form;
}

async function automationPanel(body) {
  body.replaceChildren(h("div", { class: "card" }, h("h3", {}, "⚙️ Automation"),
    h("p", { class: "small" }, "This space is ready for things you want to run by themselves, such as a morning summary, smart home routines or solar panel checks."),
    h("p", { class: "muted small" }, "Tell Claude in your project chat what you'd like here.")));
}
