// feeds: fetches public data the browser can't fetch directly.
//   { type: "quotes", symbols: ["AMZN", ...] }  -> stock prices (Yahoo Finance chart data)
//   { type: "search", q: "nvidia" }             -> matching stock tickers
//   { type: "team", league: "soccer/eng.1", id: "367" } -> last result + next fixtures (ESPN)
//   { type: "teams", league: "soccer/eng.1" }   -> teams in a league (ESPN)
//   { type: "rss", url: "https://feeds.bbci.co.uk/..." } -> latest headlines (BBC Sport only)
//   { type: "gigs", artists: ["Coldplay"] } -> London music events for the next 12 months (Ticketmaster;
//        needs the TICKETMASTER_KEY secret): big venues plus any followed artists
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
    .filter((x: any) => ["EQUITY", "ETF", "INDEX", "MUTUALFUND", "CRYPTOCURRENCY"].includes(x.quoteType))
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
    logo: t.team?.logos?.[0]?.href || t.team?.logo || null,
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
const FEED_HOSTS = ["feeds.bbci.co.uk", "news.google.com", "www.theverge.com", "techcrunch.com"];
const strip = (s: string) => s.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
function parseFeed(xml: string) {
  const rssItems = [...xml.matchAll(/<item[\s>]([\s\S]*?)<\/item>/g)];
  const blocks = rssItems.length ? rssItems : [...xml.matchAll(/<entry[\s>]([\s\S]*?)<\/entry>/g)];
  return blocks.map((m) => {
    const get = (tag: string) => decode(m[1].match(new RegExp(`<${tag}(?:\\s[^>]*)?>([\\s\\S]*?)</${tag}>`))?.[1] ?? "");
    const link = get("link") || (m[1].match(/<link[^>]*href="([^"]+)"/)?.[1] ?? "");
    let title = get("title"), source = get("source");
    if (source && title.endsWith(" - " + source)) title = title.slice(0, -(source.length + 3));
    return {
      title, link: decode(link), source,
      summary: strip(get("description") || get("summary")).slice(0, 280),
      date: get("pubDate") || get("published") || get("updated"),
    };
  });
}
async function rss(url: string) {
  const u = new URL(url);
  if (u.protocol !== "https:" || !FEED_HOSTS.includes(u.hostname)) throw new Error("feed not allowed");
  const r = await fetch(u, { headers: UA });
  if (!r.ok) throw new Error("feed answered " + r.status);
  return parseFeed(await r.text()).slice(0, 15);
}

// ---------- AI news ----------
const GN = (q: string) =>
  `https://news.google.com/rss/search?q=${encodeURIComponent(q)}&hl=en-GB&gl=GB&ceid=GB:en`;
// Models Michael follows (from the Artificial Analysis leaderboards, Dec 2026). Sora and Veo left out on purpose.
const VIDEO_WORDS = /\b(kling|seedance|happywan|wan ?[23](\.\d)?|muse video|pixverse|hailuo|minimax h3|magi-2)\b/i;
const IMAGE_WORDS = /\b(gpt image|gpt-image|nano banana|mai-image|flux|black forest labs|kling image|midjourney|seedream)\b/i;
const EXCLUDE = /\b(sora|veo)\b/i;
const NEWS_FEEDS: Record<string, { name: string; url: string; filter?: RegExp; exclude?: RegExp }[]> = {
  video: [
    { name: "Google News", url: GN('("Kling AI" OR "Kling 4" OR Seedance OR HappyWan OR "Wan 3.0" OR "Wan 2.6" OR "Muse Video" OR PixVerse OR Hailuo OR "MiniMax H3") -Sora -Veo when:7d'), exclude: EXCLUDE },
    { name: "The Verge", url: "https://www.theverge.com/rss/ai-artificial-intelligence/index.xml", filter: VIDEO_WORDS, exclude: EXCLUDE },
    { name: "TechCrunch", url: "https://techcrunch.com/category/artificial-intelligence/feed/", filter: VIDEO_WORDS, exclude: EXCLUDE },
  ],
  image: [
    { name: "Google News", url: GN('("GPT Image" OR "Nano Banana" OR "MAI-Image" OR "FLUX 3" OR "Black Forest Labs" OR "Kling Image" OR Midjourney OR Seedream) when:7d') },
    { name: "The Verge", url: "https://www.theverge.com/rss/ai-artificial-intelligence/index.xml", filter: IMAGE_WORDS },
    { name: "TechCrunch", url: "https://techcrunch.com/category/artificial-intelligence/feed/", filter: IMAGE_WORDS },
  ],
  ai: [
    { name: "The Verge", url: "https://www.theverge.com/rss/ai-artificial-intelligence/index.xml" },
    { name: "TechCrunch", url: "https://techcrunch.com/category/artificial-intelligence/feed/" },
  ],
};
async function news(topic: string) {
  const feeds = NEWS_FEEDS[topic];
  if (!feeds) throw new Error("unknown topic");
  const lists = await Promise.all(feeds.map((f) =>
    cached("r:" + f.url, 900_000, () => rss(f.url)).then((items) =>
      items.filter((i) => (!f.filter || f.filter.test(i.title + " " + i.summary)) && !(f.exclude && f.exclude.test(i.title))).map((i) => ({ ...i, source: i.source || f.name }))
    ).catch(() => [])
  ));
  const seen = new Set<string>();
  return lists.flat()
    .filter((i) => { const k = i.title.toLowerCase().replace(/[^a-z0-9]/g, "").slice(0, 60); if (!i.title || seen.has(k)) return false; seen.add(k); return true; })
    .sort((a, b) => (Date.parse(b.date) || 0) - (Date.parse(a.date) || 0))
    .slice(0, 20);
}

// ---------- calendars (.ics, e.g. a school's public Google Calendar) ----------
const ICS_HOSTS = ["calendar.google.com"];
function icsDate(v: string) {
  // 20261221 (all day) or 20261221T093000Z / 20261221T093000
  const m = v.match(/^(\d{4})(\d{2})(\d{2})(?:T(\d{2})(\d{2})(\d{2})(Z)?)?/);
  if (!m) return null;
  if (!m[4]) return { date: `${m[1]}-${m[2]}-${m[3]}`, allDay: true };
  const iso = `${m[1]}-${m[2]}-${m[3]}T${m[4]}:${m[5]}:${m[6]}${m[7] ? "Z" : ""}`;
  return { date: iso, allDay: false };
}
async function ics(url: string) {
  const u = new URL(url);
  if (u.protocol !== "https:" || !ICS_HOSTS.includes(u.hostname)) throw new Error("calendar not allowed");
  const r = await fetch(u, { headers: UA });
  if (!r.ok) throw new Error("calendar answered " + r.status);
  const text = (await r.text()).replace(/\r?\n[ \t]/g, ""); // unfold long lines
  const from = Date.now() - 120 * 86400_000, to = Date.now() + 450 * 86400_000;
  const out: { title: string; start: string; end: string | null; allDay: boolean }[] = [];
  for (const block of text.split("BEGIN:VEVENT").slice(1)) {
    const body = block.split("END:VEVENT")[0];
    const field = (name: string) => body.match(new RegExp(`^${name}(?:;[^:\\n]*)?:(.*)$`, "m"))?.[1]?.trim() ?? "";
    if (/RRULE:/.test(body)) continue; // repeating events aren't holidays; skip them
    const start = icsDate(field("DTSTART")), end = icsDate(field("DTEND"));
    if (!start) continue;
    const t = Date.parse(start.allDay ? start.date + "T12:00:00Z" : start.date);
    if (t < from || t > to) continue;
    const title = field("SUMMARY").replace(/\\,/g, ",").replace(/\\;/g, ";").replace(/\\n/g, " ");
    out.push({ title, start: start.date, end: end?.date ?? null, allDay: start.allDay });
  }
  return out.sort((a, b) => a.start.localeCompare(b.start));
}

// ---------- live cricket (ESPN scoreboard header) ----------
async function cricket(team: string) {
  const j = await getJson("https://site.web.api.espn.com/apis/v2/scoreboard/header?sport=cricket");
  const out: unknown[] = [];
  for (const l of j.sports?.[0]?.leagues ?? []) for (const e of l.events ?? []) {
    const comps = e.competitors ?? [];
    if (!comps.some((c: any) => (c.displayName || c.name) === team)) continue;
    out.push({
      id: e.id, name: e.name, description: e.description, league: l.name, date: e.date, endDate: e.endDate,
      state: e.fullStatus?.type?.state ?? e.status, status: e.fullStatus?.type?.description ?? e.summary,
      summary: e.fullStatus?.longSummary || e.fullStatus?.summary || "", day: e.fullStatus?.dayNumber ?? null,
      link: e.link,
      teams: comps.map((c: any) => ({ name: c.displayName || c.name, short: c.abbreviation, score: c.score || "", logo: c.logo || null, winner: !!c.winner })),
    });
  }
  // live first, then the most recent / next
  const rank = (x: any) => (x.state === "in" ? 0 : x.state === "post" ? 1 : 2);
  return out.sort((a: any, b: any) => rank(a) - rank(b) || a.date.localeCompare(b.date));
}

// ---------- music: London gigs (Ticketmaster Discovery API, free key) ----------
const TM = "https://app.ticketmaster.com/discovery/v2/";
// The bigger London venues, looked up by name once a day
const BIG_VENUES = ["The O2", "OVO Arena Wembley", "Wembley Stadium", "Tottenham Hotspur Stadium", "Royal Albert Hall",
  "Eventim Apollo", "O2 Academy Brixton", "Alexandra Palace", "Hyde Park", "Roundhouse", "O2 Shepherd's Bush Empire",
  "Southbank Centre", "London Stadium", "Kia Oval", "Gunnersbury Park", "Victoria Park", "Finsbury Park", "Crystal Palace Park"];
function tmKey() {
  const k = Deno.env.get("TICKETMASTER_KEY");
  if (!k) throw new Error("needs-key");
  return k;
}
async function tm(path: string, params: Record<string, string>) {
  const u = new URL(TM + path);
  for (const [k, v] of Object.entries({ ...params, apikey: tmKey(), locale: "*" })) u.searchParams.set(k, v);
  const r = await fetch(u, { headers: UA });
  if (r.status === 401) throw new Error("Ticketmaster didn't accept the key");
  if (r.status === 429) throw new Error("Ticketmaster is busy, try again shortly");
  if (!r.ok) throw new Error(`Ticketmaster answered ${r.status}`);
  return r.json();
}
const tmDate = (d: Date) => d.toISOString().slice(0, 19) + "Z";
function simplifyGig(e: any) {
  const v = e._embedded?.venues?.[0];
  const img = (e.images || []).filter((i: any) => i.ratio === "16_9").sort((a: any, b: any) => a.width - b.width).find((i: any) => i.width >= 300) || e.images?.[0];
  return {
    id: e.id,
    name: e.name,
    artists: (e._embedded?.attractions || []).map((a: any) => a.name),
    date: e.dates?.start?.localDate || null,
    time: e.dates?.start?.localTime?.slice(0, 5) || null,
    status: e.dates?.status?.code || null,
    venue: v?.name || null,
    venue_id: v?.id || null,
    genre: e.classifications?.[0]?.genre?.name || null,
    url: e.url || null,
    image: img?.url || null,
    on_sale: e.sales?.public?.startDateTime || null,
  };
}
async function bigVenueIds(): Promise<string[]> {
  return await cached("tmv", 86400_000, async () => {
    const ids: string[] = [];
    for (const name of BIG_VENUES) {
      try {
        const j = await tm("venues.json", { keyword: name, countryCode: "GB", size: "5" });
        for (const v of j._embedded?.venues || []) {
          if (/london/i.test(v.city?.name || "") || /london|wembley/i.test(v.address?.line1 || "")) ids.push(v.id);
        }
      } catch (e) {
        if ((e as Error).message === "needs-key") throw e;
      }
      await new Promise((r) => setTimeout(r, 220)); // stay under 5 calls a second
    }
    return [...new Set(ids)];
  });
}
async function gigs(artists: string[]) {
  const start = new Date(), end = new Date(Date.now() + 365 * 86400_000);
  const range = { startDateTime: tmDate(start), endDateTime: tmDate(end), classificationName: "music", sort: "date,asc" };
  const big = await cached("tmb", 6 * 3600_000, async () => {
    const ids = await bigVenueIds();
    const out: any[] = [];
    for (let i = 0; i < ids.length; i += 10) {
      for (let page = 0; page < 3; page++) {
        const j = await tm("events.json", { ...range, venueId: ids.slice(i, i + 10).join(","), size: "200", page: String(page) });
        out.push(...(j._embedded?.events || []).map(simplifyGig));
        if (page + 1 >= (j.page?.totalPages || 0)) break;
        await new Promise((r) => setTimeout(r, 220));
      }
    }
    return out;
  });
  const followed: Record<string, any[]> = {};
  for (const a of artists.slice(0, 30)) {
    followed[a] = await cached("tma:" + a.toLowerCase(), 6 * 3600_000, async () => {
      const j = await tm("events.json", { ...range, keyword: a, city: "London", countryCode: "GB", size: "50" });
      const want = a.toLowerCase();
      return (j._embedded?.events || []).map(simplifyGig)
        .filter((g: any) => g.artists.length ? g.artists.some((n: string) => n.toLowerCase() === want) : g.name.toLowerCase().includes(want));
    });
  }
  // one row per show: Ticketmaster lists VIP and package tickets as extra events
  const seen = new Set<string>();
  const dedupe = (list: any[]) => list.filter((g) => {
    const k = `${g.date}|${g.venue}|${(g.artists[0] || g.name).toLowerCase()}`;
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
  const followedOut = Object.fromEntries(Object.entries(followed).map(([a, l]) => { seen.clear(); return [a, dedupe(l)]; }));
  seen.clear();
  return { big: dedupe(big).sort((a, b) => (a.date || "").localeCompare(b.date || "")), followed: followedOut };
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
      case "cricket":
        return reply(await cached("c:" + body.team, 120_000, () => cricket(String(body.team || "England"))));
      case "ics":
        return reply(await cached("i:" + body.url, 3 * 3600_000, () => ics(String(body.url))));
      case "news":
        return reply(await cached("n:" + body.topic, 900_000, () => news(String(body.topic))));
      case "rss":
        return reply(await cached("r:" + body.url, 600_000, () => rss(String(body.url))));
      case "gigs": {
        const artists: string[] = (Array.isArray(body.artists) ? body.artists : []).map((a: unknown) => String(a).trim().slice(0, 80)).filter(Boolean);
        try {
          return reply(await gigs(artists));
        } catch (e) {
          if ((e as Error).message === "needs-key") return reply({ needsKey: true, big: [], followed: {} });
          throw e;
        }
      }
      default:
        return reply({ error: "unknown type" }, 400);
    }
  } catch (e) {
    return reply({ error: String((e as Error).message ?? e) }, 500);
  }
});
