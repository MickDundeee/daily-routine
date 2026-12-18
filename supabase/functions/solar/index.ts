// solar: reads live data from the owner's Sigenergy (mySigen) cloud account.
//
// Deploy with "Enforce JWT verification" (verify_jwt) OFF, like the other
// functions; it checks the caller's sign-in itself.
// The mySigen password lives in Supabase Vault and is read here with the
// service role only. Sigenergy limits how often the cloud can be asked, so
// results are cached for 5 minutes per account.

import { createClient } from "npm:@supabase/supabase-js@2";

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...CORS, "Content-Type": "application/json" } });

function adminKey(): string {
  const keys = Deno.env.get("SUPABASE_SECRET_KEYS");
  if (keys) {
    try {
      const parsed = JSON.parse(keys);
      if (parsed.default) return parsed.default;
      const first = Object.values(parsed)[0];
      if (typeof first === "string") return first;
    } catch { /* fall through */ }
  }
  return Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
}
const admin = createClient(Deno.env.get("SUPABASE_URL")!, adminKey(), { auth: { persistSession: false } });

const BASE: Record<string, string> = {
  eu: "https://api-eu.sigencloud.com/",
  aus: "https://api-aus.sigencloud.com/",
  apac: "https://api-apac.sigencloud.com/",
  us: "https://api-us.sigencloud.com/",
  cn: "https://api-cn.sigencloud.com/",
};
const CLIENT_SERVER: Record<string, string> = { eu: "eu", aus: "aus", apac: "aus", us: "us", cn: "cn" };
const CACHE_MS = 5 * 60_000;

// mySigen expects the password AES-128-CBC encrypted with a fixed, public key.
export async function encryptPassword(pw: string): Promise<string> {
  const k = new TextEncoder().encode("sigensigensigenp");
  const key = await crypto.subtle.importKey("raw", k, { name: "AES-CBC" }, false, ["encrypt"]);
  const out = await crypto.subtle.encrypt({ name: "AES-CBC", iv: k }, key, new TextEncoder().encode(pw));
  return btoa(String.fromCharCode(...new Uint8Array(out)));
}

const sessionId = crypto.randomUUID();
function headers(region: string, contentType: string, token?: string): Record<string, string> {
  const origin = BASE[region].replace(/\/$/, "").replace("https://api-", "https://app-");
  const ts = String(Date.now() * 1000);
  const h: Record<string, string> = {
    "Accept": "application/json, text/plain, */*",
    "Content-Type": contentType,
    "Origin": origin,
    "Referer": origin + "/",
    "lang": "en_US",
    "client-server": CLIENT_SERVER[region],
    "AUTH-CLIENT-ID": "sigen",
    "VERSION": "RELEASE",
    "sg-v": "3.5.2",
    "sg-bui": "1",
    "sg-env": "1",
    "sg-platform": "web",
    "sg-pkg": "sigen_app",
    "sg-ts": ts,
    "sg-log-id": crypto.randomUUID(),
    "sg-session": sessionId,
  };
  if (token) h["Authorization"] = "Bearer " + token;
  return h;
}

type Token = { access_token: string; refresh_token: string; expires_at: number };

class SigenError extends Error {
  constructor(message: string, public auth = false) { super(message); }
}

async function tokenRequest(region: string, form: Record<string, string>): Promise<Token> {
  const r = await fetch(BASE[region] + "auth/oauth/token", {
    method: "POST",
    headers: { ...headers(region, "application/x-www-form-urlencoded"), Authorization: "Basic " + btoa("sigen:sigen") },
    body: new URLSearchParams({ scope: "server", ...form }),
  });
  const text = await r.text();
  let body: any = {};
  try { body = JSON.parse(text); } catch { /* not JSON */ }
  const d = body?.data ?? body;
  if (!r.ok || !d?.access_token) {
    const msg = body?.msg || body?.error_description || body?.message || `HTTP ${r.status}`;
    throw new SigenError("mySigen sign-in failed: " + msg, true);
  }
  return { access_token: d.access_token, refresh_token: d.refresh_token, expires_at: Date.now() + (Number(d.expires_in) - 60) * 1000 };
}

async function api(region: string, token: string, path: string): Promise<any> {
  const r = await fetch(BASE[region] + path, { headers: headers(region, "application/json", token) });
  const text = await r.text();
  let body: any;
  try { body = JSON.parse(text); } catch { throw new SigenError(`mySigen returned HTTP ${r.status}`); }
  if (r.status === 401 || r.status === 403 || body?.code === 401 || body?.code === 403) throw new SigenError("mySigen sign-in expired", true);
  if (r.status === 429 || body?.code === 429) throw new SigenError("mySigen is busy (rate limit). Trying again in a few minutes.");
  if (!r.ok || (body?.code != null && body.code !== 0 && body.code !== "0")) throw new SigenError(body?.msg || `mySigen returned HTTP ${r.status}`);
  return body.data;
}

const num = (v: unknown) => (v == null || v === "" || isNaN(Number(v)) ? null : Number(v));

// Pick the values the app shows; keep the rest under `raw`.
export function simplify(flow: any, station: any) {
  return {
    pv_kw: num(flow?.pvPower),
    battery_pct: num(flow?.batterySoc),
    battery_kw: num(flow?.batteryPower),
    home_kw: num(flow?.loadPower),
    grid_kw: num(flow?.buySellPower ?? flow?.gridPower),
    ev_kw: num(flow?.evPower),
    pv_today_kwh: num(flow?.pvDayNrg ?? flow?.pvDayEnergy),
    pv_capacity_kw: num(station?.pvCapacity),
    battery_capacity_kwh: num(station?.batteryCapacity),
    on_grid: station?.onGrid ?? null,
    raw: flow,
  };
}

async function fetchFresh(uid: string, acct: any) {
  const region = BASE[acct.region] ? acct.region : "eu";
  let token: Token | null = acct.token;
  let newToken = false;
  const login = async () => {
    token = await tokenRequest(region, { grant_type: "password", username: acct.email, password: await encryptPassword(acct.password), userDeviceId: String(Date.now()) });
    newToken = true;
  };
  if (!token) await login();
  else if (token.expires_at < Date.now()) {
    try { token = await tokenRequest(region, { grant_type: "refresh_token", refresh_token: token.refresh_token }); newToken = true; }
    catch { await login(); }
  }
  let station = acct.station;
  const run = async () => {
    if (!station?.stationId) station = await api(region, token!.access_token, "device/owner/station/home");
    return await api(region, token!.access_token, `device/sigen/station/energyflow?id=${encodeURIComponent(station.stationId)}`);
  };
  let flow;
  try { flow = await run(); }
  catch (e) {
    if (!(e instanceof SigenError && e.auth) || newToken) throw e;
    await login();
    flow = await run();
  }
  const data = simplify(flow, station);
  await admin.rpc("set_sigen_state", { p_user: uid, p_token: token, p_station: station, p_data: data, p_error: null });
  return data;
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  try {
    const jwt = (req.headers.get("Authorization") || "").replace(/^Bearer\s+/i, "");
    const { data: u, error: ue } = await admin.auth.getUser(jwt);
    if (ue || !u?.user) return json({ error: "Please sign in again." }, 401);
    const uid = u.user.id;

    const { data: acct, error } = await admin.rpc("get_sigen_login", { p_user: uid });
    if (error) throw new Error(error.message);
    if (!acct) return json({ connected: false });

    const body = await req.json().catch(() => ({}));
    const age = acct.last_fetch ? Date.now() - new Date(acct.last_fetch).getTime() : Infinity;
    const sinceTry = acct.updated_at ? Date.now() - new Date(acct.updated_at).getTime() : Infinity;
    const base = { connected: true, email: acct.email, station: acct.station ? { pvCapacity: acct.station.pvCapacity, batteryCapacity: acct.station.batteryCapacity } : null };
    // Respect Sigenergy's limit: at most one cloud call per 5 minutes
    if (acct.last_data && age < CACHE_MS) return json({ ...base, data: acct.last_data, fetched_at: acct.last_fetch, cached: true });
    if (acct.last_error && sinceTry < CACHE_MS && !body.force) return json({ ...base, data: acct.last_data, fetched_at: acct.last_fetch, error: acct.last_error });

    try {
      const data = await fetchFresh(uid, acct);
      return json({ ...base, data, fetched_at: new Date().toISOString() });
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      await admin.rpc("set_sigen_state", { p_user: uid, p_token: null, p_station: null, p_data: null, p_error: msg });
      return json({ ...base, data: acct.last_data, fetched_at: acct.last_fetch, error: msg });
    }
  } catch (e) {
    return json({ error: e instanceof Error ? e.message : String(e) }, 500);
  }
});
