// feeds: fetches public data the browser can't fetch directly.
//   { type: "quotes", symbols: ["AMZN", ...] }  -> stock prices (Yahoo Finance chart data)
//   { type: "search", q: "nvidia" }             -> matching stock tickers
//   { type: "team", league: "soccer/eng.1", id: "367" } -> last result + next fixtures (ESPN)
//   { type: "teams", league: "soccer/eng.1" }   -> teams in a league (ESPN)
//   { type: "rss", url: "https://feeds.bbci.co.uk/..." } -> latest headlines (BBC Sport only)
// Deploy with "Verify JWT" OFF. It only reads public data and holds no personal data.

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const UA = { "User-Agent": "Mozilla/5.0 (DailyRoutineApp)" };

const cache = new Map<string, { at: number; data: unknown }>();
async function cached<T>(key: string, ttlMs: number, fn: () => Promise<T>): Promise<T> {
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < ttlMs) return hit.data as T;
  const data = await fn();
  cache.set(key, { at: Date.now(), data });
  return data;
}

async function getJson(url: string) {
  const r = await fetch(url, { headers: UA });
  if (!r.ok) throw new Error(`${new URL(url).host} answered ${r.status}`);
  return r.json();
}

// ---------- stocks ----------
async function quote(symbol: string) {
  const j = await getJson(
    `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(symbol)}?range=1mo&interval=1d`,
  );
  const res = j.chart?.result?.[0];
  if (!res) throw new Error("not found");
  const m = res.meta;
  const closes: number[] = (res.indicators?.quote?.[0]?.close ?? []).filter((x: number | null) => x != null);
  const price = m.regularMarketPrice ?? closes.at(-1);
  // previous trading day's close
  const prev = closes.length >= 2 ? closes.at(-2)! : m.chartPreviousClose;
  return {
    symbol: m.symbol,
    name: m.longName || m.shortName || m.symbol,
    currency: m.currency,
    price,
    prevClose: prev,
    change: price - prev,
    changePct: prev ? ((price - prev) / prev) * 100 : 0,
    time: m.regularMarketTime ? m.regularMarketTime * 1000 : null,
    closes: closes.slice(-22),
  };
}

async function search(q: string) {
  const j = await getJson(
    `https://query1.finance.yahoo.com/v1/finance/search?q=${encodeURIComponent(q)}&quotesCount=8&newsCount=0`,
  );
  return (j.quotes ?? [])
    .filter((x: any) => ["EQUITY", "ETF", "INDEX", "MUTUALFUND"].includes(x.quoteType))
    .map((x: any) => ({ symbol: x.symbol, name: x.longname || x.shortname, exchange: x.exchDisp || x.exchange }));
}

// ---------- sports (ESPN) ----------
function simplifyEvent(e: any, teamId: string) {
  const c = e.competitions?.[0];
  const status = c?.status?.type;
  const teams = (c?.competitors ?? []).map((t: any) => ({
    id: String(t.team?.id ?? t.id),
    name: t.team?.displayName,
    short: t.team?.shortDisplayName || t.team?.abbreviation,
    homeAway: t.homeAway,
    score: typeof t.score === "object" ? t.score?.displayValue : t.score,
    winner: t.winner,
  }));
  const us = teams.find((t: any) => t.id === teamId);
  return {
    date: e.date,
    name: e.name,
    competition: e.league?.name || e.seasonType?.name || "",
    completed: !!status?.completed,
    state: status?.state, // pre | in | post
    detail: status?.shortDetail,
    venue: c?.venue?.fullName,
    teams,
    result: status?.completed && us ? (us.winner ? "W" : teams.some((t: any) => t.winner) ? "L" : "D") : null,
  };
}

async function team(league: string, id: string) {
  if (!/^[a-z]+\/[a-z0-9.]+$/.test(league) || !/^\d+$/.test(id)) throw new Error("bad team");
  const base = `https://site.api.espn.com/apis/site/v2/sports/${league}/teams/${id}/schedule`;
  const [past, future] = await Promise.all([
    getJson(base).catch(() => ({ events: [] })),
    getJson(base + "?fixture=true").catch(() => ({ events: [] })),
  ]);
  const seen = new Set<string>();
  const all = [...(past.events ?? []), ...(future.events ?? [])]
    .filter((e: any) => (seen.has(e.id) ? false : (seen.add(e.id), true)))
    .map((e: any) => simplifyEvent(e, id))
    .sort((a, b) => a.date.localeCompare(b.date));
  const done = all.filter((e) => e.completed);
  const upcoming = all.filter((e) => !e.completed);
  return {
    team: past.team?.displayName || future.team?.displayName,
    recent: done.slice(-5).reverse(),
    upcoming: upcoming.slice(0, 5),
  };
}

async function teams(league: string) {
  if (!/^[a-z]+\/[a-z0-9.]+$/.test(league)) throw new Error("bad league");
  const j = await getJson(`https://site.api.espn.com/apis/site/v2/sports/${league}/teams`);
  return (j.sports?.[0]?.leagues?.[0]?.teams ?? [])
    .map((t: any) => ({ id: String(t.team.id), name: t.team.displayName }))
    .sort((a: any, b: any) => a.name.localeCompare(b.name));
}

// ---------- headlines (BBC Sport RSS) ----------
function decode(s: string) {
  return s
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1")
    .replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'").trim();
}
async function rss(url: string) {
  const u = new URL(url);
  if (u.protocol !== "https:" || u.hostname !== "feeds.bbci.co.uk") throw new Error("feed not allowed");
  const r = await fetch(u, { headers: UA });
  if (!r.ok) throw new Error("feed answered " + r.status);
  const xml = await r.text();
  const items = [...xml.matchAll(/<item>([\s\S]*?)<\/item>/g)].slice(0, 8).map((m) => {
    const get = (tag: string) => decode(m[1].match(new RegExp(`<${tag}>([\\s\\S]*?)</${tag}>`))?.[1] ?? "");
    return { title: get("title"), summary: get("description"), link: get("link"), date: get("pubDate") };
  });
  return items;
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  const reply = (data: unknown, status = 200) =>
    new Response(JSON.stringify(data), { status, headers: { ...CORS, "Content-Type": "application/json" } });
  try {
    const body = await req.json().catch(() => ({}));
    switch (body.type) {
      case "quotes": {
        const symbols: string[] = (body.symbols ?? []).slice(0, 30);
        const out = await Promise.all(
          symbols.map((s) =>
            cached("q:" + s, 60_000, () => quote(s)).catch((e) => ({ symbol: s, error: String(e.message ?? e) }))
          ),
        );
        return reply(out);
      }
      case "search":
        return reply(await cached("s:" + body.q, 3600_000, () => search(String(body.q ?? "").slice(0, 60))));
      case "team":
        return reply(await cached(`t:${body.league}:${body.id}`, 300_000, () => team(body.league, String(body.id))));
      case "teams":
        return reply(await cached("ts:" + body.league, 86400_000, () => teams(String(body.league))));
      case "rss":
        return reply(await cached("r:" + body.url, 600_000, () => rss(String(body.url))));
      default:
        return reply({ error: "unknown type" }, 400);
    }
  } catch (e) {
    return reply({ error: String((e as Error).message ?? e) }, 500);
  }
});
