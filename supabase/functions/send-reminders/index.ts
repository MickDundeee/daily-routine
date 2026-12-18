// send-reminders: called every minute by a Supabase Cron job.
// Finds routine items that are due and sends a push notification
// to every device the owner has turned reminders on for.
//
// Deploy with "Enforce JWT verification" (verify_jwt) turned OFF:
// the job proves itself with the x-cron-secret header instead.

import { createClient } from "npm:@supabase/supabase-js@2";
import * as webpush from "jsr:@negrel/webpush@0.5";

function adminKey(): string {
  // New-style projects expose a JSON map of secret keys; older ones a service_role key.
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

const supabase = createClient(Deno.env.get("SUPABASE_URL")!, adminKey(), {
  auth: { persistSession: false },
});

let appServer: webpush.ApplicationServer | null = null;
let cronSecret = "";

async function init() {
  if (appServer) return;
  const { data, error } = await supabase.rpc("get_reminder_secrets");
  if (error) throw new Error("Could not read secrets: " + error.message);
  if (!data?.vapid_keys || !data?.cron_secret) {
    throw new Error("Push keys are missing. Run the SQL from the app's setup page.");
  }
  cronSecret = data.cron_secret;
  const vapidKeys = await webpush.importVapidKeys(JSON.parse(data.vapid_keys), {
    extractable: false,
  });
  appServer = await webpush.ApplicationServer.new({
    contactInformation: data.vapid_subject || "mailto:reminders@example.com",
    vapidKeys,
  });
}

function hhmm(t: string) {
  return t.slice(0, 5);
}

Deno.serve(async (req) => {
  try {
    await init();
  } catch (e) {
    console.error(e);
    return Response.json({ ok: false, error: String(e) }, { status: 500 });
  }

  if (req.headers.get("x-cron-secret") !== cronSecret) {
    return Response.json({ ok: false, error: "unauthorised" }, { status: 401 });
  }

  const { data: rows, error } = await supabase.rpc("claim_due_reminders");
  if (error) {
    console.error(error);
    return Response.json({ ok: false, error: error.message }, { status: 500 });
  }
  const { data: bdays, error: bErr } = await supabase.rpc("claim_due_birthday_reminders");
  if (bErr) console.error("birthdays", bErr.message);
  const { data: binRows, error: binErr } = await supabase.rpc("claim_due_bin_reminders");
  if (binErr) console.error("bins", binErr.message);

  type Msg = { endpoint: string; p256dh: string; auth: string; payload: string };
  const messages: Msg[] = [];
  for (const r of rows ?? []) {
    messages.push({
      endpoint: r.endpoint, p256dh: r.p256dh, auth: r.auth,
      payload: JSON.stringify({
        title: r.title,
        body: r.notes ? `${hhmm(r.remind_time)} \u00b7 ${r.notes}` : `Due at ${hhmm(r.remind_time)}`,
        tag: `item-${r.item_id}`,
        url: r.section ? `./#${r.section}` : "./",
      }),
    });
  }
  for (const b of bdays ?? []) {
    const turning = b.turning ? ` (${b.turning})` : "";
    messages.push({
      endpoint: b.endpoint, p256dh: b.p256dh, auth: b.auth,
      payload: JSON.stringify({
        title: b.days_until === 0 ? `\ud83c\udf82 It's ${b.name}'s birthday today${turning}` : `\ud83c\udf81 ${b.name}'s birthday in ${b.days_until} day${b.days_until === 1 ? "" : "s"}${turning}`,
        body: b.days_until === 0 ? "Don't forget to send your wishes." : "Time to sort a card or present.",
        tag: `bday-${b.birthday_id}`,
        url: "./#birthdays",
      }),
    });
  }

  for (const b of binRows ?? []) {
    messages.push({
      endpoint: b.endpoint, p256dh: b.p256dh, auth: b.auth,
      payload: JSON.stringify({
        title: "\ud83d\uddd1\ufe0f Bins out tonight",
        body: `Collected tomorrow: ${b.bins}`,
        tag: "bins",
        url: "./#household",
      }),
    });
  }

  let sent = 0;
  const gone: string[] = [];
  for (const m of messages) {
    try {
      const subscriber = appServer!.subscribe({ endpoint: m.endpoint, keys: { p256dh: m.p256dh, auth: m.auth } });
      await subscriber.pushTextMessage(m.payload, {
        urgency: webpush.Urgency.High,
        ttl: 60 * 60, // drop it if the phone is offline for over an hour
      });
      sent++;
    } catch (e) {
      if (e instanceof webpush.PushMessageError && (e.isGone() || e.response.status === 404)) {
        gone.push(m.endpoint); // that device unsubscribed or reinstalled
      } else {
        console.error("push failed", m.endpoint.slice(0, 60), String(e));
      }
    }
  }

  if (gone.length) {
    await supabase.from("push_subscriptions").delete().in("endpoint", gone);
  }
  // Once an hour, tidy old records
  if (new Date().getUTCMinutes() === 0) await supabase.rpc("prune_reminder_log");

  return Response.json({ ok: true, due: messages.length, sent, removed: gone.length });
});
