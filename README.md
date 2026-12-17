# Daily Routine

A small installable web app (PWA) for a daily routine: add items with times, tick them off each day, and get reminders on Android and Windows even when the app is closed. Data syncs between devices through Supabase (free plan).

- `public/` – the app itself (plain HTML, CSS and JavaScript, no build step). This folder is what gets hosted.
- `public/setup.html` – one-time page that makes the push-notification keys.
- `supabase/migrations/001_schema.sql` – database tables, security rules and the "which reminders are due" logic.
- `supabase/functions/send-reminders/` – runs every minute and sends the notifications.
- `SETUP.md` – step-by-step setup in plain English.

Leave `public/config.js` empty to try the app in demo mode (one device, no reminders).

Reserved for later: the `daily_summaries` table. A morning Claude run can write a summary there and the app shows it at the top of the Today screen.
