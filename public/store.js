// Data layer. Uses Supabase when config.js is filled in,
// otherwise a "demo" store that keeps data in this browser only.

const cfg = window.ROUTINE_CONFIG || {};
export const isDemo = !(cfg.supabaseUrl && cfg.supabasePublishableKey);

// ---------- helpers ----------
export function todayKey(d = new Date()) {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}
export function isoWeekday(d = new Date()) {
  return ((d.getDay() + 6) % 7) + 1; // 1 = Mon ... 7 = Sun
}
const uid = () =>
  (crypto.randomUUID ? crypto.randomUUID() : String(Date.now()) + Math.random().toString(16).slice(2));

// ---------- demo store ----------
function demoStore() {
  const KEY = "routine-demo-v1";
  const load = () => {
    try {
      return JSON.parse(localStorage.getItem(KEY)) || null;
    } catch {
      return null;
    }
  };
  let db = load();
  if (!db) {
    db = {
      items: [
        { id: uid(), title: "Drink a glass of water", notes: "", remind_time: "07:30", days: [1, 2, 3, 4, 5, 6, 7], remind: true, archived: false },
        { id: uid(), title: "Plan the day", notes: "Top 3 tasks", remind_time: "08:30", days: [1, 2, 3, 4, 5], remind: true, archived: false },
        { id: uid(), title: "Go for a walk", notes: "", remind_time: "13:00", days: [1, 2, 3, 4, 5, 6, 7], remind: true, archived: false },
        { id: uid(), title: "Wind down, screens off", notes: "", remind_time: "22:00", days: [1, 2, 3, 4, 5, 6, 7], remind: false, archived: false },
      ],
      completions: {}, // "itemId|day": true
    };
  }
  const save = () => localStorage.setItem(KEY, JSON.stringify(db));
  save();

  return {
    mode: "demo",
    async getUser() {
      return { email: "demo (this device only)" };
    },
    onAuthChange() {},
    async signIn() {},
    async signUp() {},
    async signOut() {},
    async setTimezone() {},
    async listItems() {
      return db.items.filter((i) => !i.archived).map((i) => ({ ...i }));
    },
    async saveItem(item) {
      if (item.id) {
        db.items = db.items.map((i) => (i.id === item.id ? { ...i, ...item } : i));
      } else {
        db.items.push({ ...item, id: uid(), archived: false });
      }
      save();
    },
    async deleteItem(id) {
      db.items = db.items.filter((i) => i.id !== id);
      save();
    },
    async completionsFor(day) {
      return new Set(
        Object.keys(db.completions)
          .filter((k) => k.endsWith("|" + day))
          .map((k) => k.split("|")[0])
      );
    },
    async completionsSince(fromDay) {
      return Object.keys(db.completions).map((k) => ({ item_id: k.split("|")[0], day: k.split("|")[1] })).filter((r) => r.day >= fromDay);
    },
    async setDone(itemId, day, done) {
      const k = itemId + "|" + day;
      if (done) db.completions[k] = true;
      else delete db.completions[k];
      save();
    },
    async getSummary() {
      return null;
    },
    // ---- generic tables (sections) ----
    async list(table) {
      return (db.tables?.[table] || []).map((r) => ({ ...r }));
    },
    async insert(table, row) {
      db.tables = db.tables || {};
      const rows = (db.tables[table] = db.tables[table] || []);
      const full = { id: uid(), created_at: new Date().toISOString(), ...row };
      if (table === "watchlist" && rows.some((r) => r.symbol === row.symbol)) return full;
      rows.push(full);
      save();
      return full;
    },
    async update(table, id, patch) {
      const rows = db.tables?.[table] || [];
      const r = rows.find((x) => x.id === id || x.symbol === id);
      if (r) Object.assign(r, patch);
      save();
    },
    async remove(table, id) {
      if (!db.tables?.[table]) return;
      db.tables[table] = db.tables[table].filter((x) => x.id !== id && x.symbol !== id);
      save();
    },
    async removeWhere(table, field, value) {
      if (!db.tables?.[table]) return;
      db.tables[table] = db.tables[table].filter((x) => x[field] !== value);
      save();
    },
    async getProfile() {
      return { location_name: "Walthamstow, London", latitude: 51.5904, longitude: -0.0208, ...(db.profile || {}) };
    },
    async updateProfile(patch) {
      db.profile = { ...(db.profile || {}), ...patch };
      save();
    },
    async feeds() {
      throw new Error("Live stocks and sports need the Supabase connection.");
    },
    async solar() { return { connected: false }; },
    async sigenStatus() { return null; },
    async saveSigenLogin() { throw new Error("Solar needs the Supabase connection."); },
    async removeSigenLogin() {},
    async getVapidKey() {
      return null;
    },
    async savePushSubscription() {},
    async deletePushSubscription() {},
  };
}

// ---------- Supabase store ----------
async function supabaseStore() {
  const { createClient } = await import("https://esm.sh/@supabase/supabase-js@2");
  const sb = createClient(cfg.supabaseUrl, cfg.supabasePublishableKey, {
    auth: { persistSession: true, autoRefreshToken: true },
  });
  const check = ({ data, error }) => {
    if (error) throw new Error(error.message);
    return data;
  };
  const toTime = (t) => (t || "").slice(0, 5);

  return {
    mode: "cloud",
    async getUser() {
      const { data } = await sb.auth.getSession();
      return data.session?.user ?? null;
    },
    onAuthChange(cb) {
      sb.auth.onAuthStateChange((_e, session) => cb(session?.user ?? null));
    },
    async signIn(email, password) {
      check(await sb.auth.signInWithPassword({ email, password }));
    },
    async signUp(email, password) {
      const data = check(
        await sb.auth.signUp({ email, password, options: { emailRedirectTo: location.href.split("#")[0] } })
      );
      return { needsConfirm: !data.session };
    },
    async signOut() {
      await sb.auth.signOut();
    },
    async setTimezone(tz) {
      const user = await this.getUser();
      if (!user) return;
      check(await sb.from("profiles").upsert({ user_id: user.id, timezone: tz }));
    },
    async listItems() {
      const rows = check(
        await sb.from("routine_items").select("*").eq("archived", false).order("remind_time")
      );
      return rows.map((r) => ({ ...r, remind_time: toTime(r.remind_time) }));
    },
    async saveItem(item) {
      const row = {
        title: item.title,
        notes: item.notes || null,
        remind_time: item.remind_time,
        days: item.days,
        remind: item.remind,
        section: item.section || null,
      };
      if (item.id) check(await sb.from("routine_items").update(row).eq("id", item.id));
      else check(await sb.from("routine_items").insert(row));
    },
    async deleteItem(id) {
      // Archive rather than delete, so past history is kept
      check(await sb.from("routine_items").update({ archived: true }).eq("id", id));
    },
    async completionsFor(day) {
      const rows = check(await sb.from("completions").select("item_id").eq("day", day));
      return new Set(rows.map((r) => r.item_id));
    },
    async completionsSince(fromDay) {
      return check(await sb.from("completions").select("item_id, day").gte("day", fromDay));
    },
    async setDone(itemId, day, done) {
      if (done) check(await sb.from("completions").upsert({ item_id: itemId, day }));
      else check(await sb.from("completions").delete().eq("item_id", itemId).eq("day", day));
    },
    async getSummary(day) {
      const rows = check(await sb.from("daily_summaries").select("content").eq("day", day).limit(1));
      return rows[0]?.content ?? null;
    },
    // ---- generic tables (sections) ----
    async list(table) {
      const order = { birthdays: "month", shopping_items: "created_at", meals: "day", watchlist: "created_at", sports_follows: "created_at", bin_date_changes: "from_date", events: "date" }[table] || "created_at";
      return check(await sb.from(table).select("*").order(order));
    },
    async insert(table, row) {
      const q = table === "watchlist"
        ? sb.from(table).upsert(row, { onConflict: "user_id,symbol" }).select().single()
        : sb.from(table).insert(row).select().single();
      return check(await q);
    },
    async update(table, id, patch) {
      const key = table === "watchlist" ? "symbol" : "id";
      check(await sb.from(table).update(patch).eq(key, id));
    },
    async remove(table, id) {
      const key = table === "watchlist" ? "symbol" : "id";
      check(await sb.from(table).delete().eq(key, id));
    },
    async removeWhere(table, field, value) {
      check(await sb.from(table).delete().eq(field, value));
    },
    async getProfile() {
      const user = await this.getUser();
      const rows = check(await sb.from("profiles").select("*").eq("user_id", user.id).limit(1));
      return rows[0] || { location_name: "Walthamstow, London", latitude: 51.5904, longitude: -0.0208 };
    },
    async updateProfile(patch) {
      const user = await this.getUser();
      check(await sb.from("profiles").update(patch).eq("user_id", user.id));
    },
    async feeds(body) {
      const { data, error } = await sb.functions.invoke("feeds", { body });
      if (error) throw new Error(error.message);
      if (data?.error) throw new Error(data.error);
      return data;
    },
    async solar(force = false) {
      const { data, error } = await sb.functions.invoke("solar", { body: { force } });
      if (error) throw new Error(error.message);
      if (data?.error && !data.connected) throw new Error(data.error);
      return data;
    },
    async sigenStatus() {
      return check(await sb.rpc("sigen_status"));
    },
    async saveSigenLogin(email, password) {
      check(await sb.rpc("save_sigen_login", { p_email: email, p_password: password, p_region: "eu" }));
    },
    async removeSigenLogin() {
      check(await sb.rpc("remove_sigen_login"));
    },
    async getVapidKey() {
      return check(await sb.rpc("get_vapid_public_key"));
    },
    async savePushSubscription(sub, deviceName) {
      const j = sub.toJSON();
      check(
        await sb.from("push_subscriptions").upsert(
          { endpoint: j.endpoint, p256dh: j.keys.p256dh, auth: j.keys.auth, device_name: deviceName },
          { onConflict: "endpoint" }
        )
      );
    },
    async deletePushSubscription(endpoint) {
      check(await sb.from("push_subscriptions").delete().eq("endpoint", endpoint));
    },
  };
}

export async function createStore() {
  return isDemo ? demoStore() : supabaseStore();
}
