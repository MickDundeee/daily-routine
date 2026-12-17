# Daily Routine app: setup guide

This gets your routine app online, synced between your Android phone and Windows PC, with reminders that arrive even when the app is closed. Everything here is free. Allow about 30 minutes. You don't need to write any code.

You'll use two websites:

- **GitHub** holds the app's files and serves the app as a web page (free).
- **Supabase** stores your routine, handles signing in, and sends the reminders (free plan).

---

## Step 1. Create a Supabase project

1. Go to [supabase.com](https://supabase.com) and sign up (signing in with GitHub is easiest).
2. Click **New project**.
   - Name: `daily-routine`
   - Database password: click **Generate a password** and save it in your password manager. You won't need it day to day.
   - Region: **West EU (London)**.
   - Plan: **Free**.
3. Wait a minute or two while it sets up.

## Step 2. Create the database tables

1. In your Supabase project, open **SQL Editor** in the left menu.
2. Click **New query**.
3. Open the file `supabase/migrations/001_schema.sql`, copy everything in it, and paste it in.
4. Press **Run**. You should see "Success. No rows returned".

## Step 3. Add the reminder sender

1. In Supabase, open **Edge Functions** in the left menu.
2. Click **Deploy a new function**, then **Via Editor**.
3. Name it exactly `send-reminders`.
4. Delete the example code, then paste in everything from `supabase/functions/send-reminders/index.ts`.
5. Click **Deploy function**.
6. Open the function's **Details** (or **Settings**) tab and turn **off** "Enforce JWT verification" (it may be called "Verify JWT"). Save.
   The reminder job proves who it is with its own password instead, so this is safe.

## Step 4. Connect the app to Supabase

1. In Supabase, open **Project Settings**, then **API Keys** (and **Data API** for the URL).
2. Copy the **Project URL** (looks like `https://abcdefghijkl.supabase.co`).
3. Copy the **Publishable key** (starts with `sb_publishable_`).

Both of these are safe to share: they're built into the app and the database only lets you see your own data. Send them to Claude in the project chat and Claude will put them in the app. (Never share the **secret** key or the database password.)

## Step 5. Tell Supabase where the app lives

1. In Supabase, open **Authentication**, then **URL Configuration**.
2. Set **Site URL** to your app's address (Claude will give you this, for example `https://mickdundeee.github.io/daily-routine/`).
3. Add the same address under **Redirect URLs** and save.

This makes the "confirm your email" link bring you back to the app.

## Step 6. Turn on the every-minute reminder check

1. Open the setup page at your app's address plus `setup.html` (for example `https://mickdundeee.github.io/daily-routine/setup.html`).
2. Paste your **Project URL** and click **Make my setup SQL**.
   This creates private keys in your browser. They're not sent anywhere.
3. Click **Copy**, go to Supabase **SQL Editor**, open a **New query**, paste and press **Run**.
4. Close the setup page.

If Supabase says `pg_cron` or `pg_net` isn't available, open **Database**, then **Extensions**, switch on **pg_cron** and **pg_net**, and run the query again.

## Step 7. Start using it

**On your Windows PC (Chrome or Edge):**

1. Open the app's address.
2. Click **New here? Create an account**, enter your email and a password.
3. Open the confirmation email and click the link, then sign in.
4. In **Routine**, add your items.
5. In **Settings**, click **Turn on reminders** and allow notifications.
6. To install it: click the install icon in the address bar, or **Install now** in Settings.

**On your Android phone (Chrome):**

1. Open the app's address in Chrome and sign in with the same email and password.
2. Tap ⋮, then **Add to Home screen** (or **Install app**).
3. Open it from your home screen, go to **Settings**, tap **Turn on reminders**, and allow notifications.

## Step 8. Test a reminder

1. Add an item for 2 minutes from now, for today, with "Send me a reminder" ticked.
2. Close the app.
3. Within about a minute of that time, a notification should arrive on every device where you turned reminders on.

If nothing arrives, in Supabase open **Edge Functions**, then `send-reminders`, then **Logs**, and send Claude what you see.

---

## How reminders behave

- Each reminder is sent once, at its time, only on the days you picked.
- If you've already ticked the item off that day, no reminder is sent.
- If a phone is switched off, the reminder is dropped after an hour rather than arriving late.
- Times follow UK time, including when the clocks change. The app uses the time zone of the last device you opened it on.

## Things to know about the free plan

- Supabase pauses free projects that go unused for about a week. Using the app most days should keep it awake. If it does pause, sign in at supabase.com and click **Restore**.
- Supabase's built-in email only sends a few emails per hour. That's fine for signing up, but it's why there's no "email me a sign-in link" option.

## Try it without setting anything up

If `config.js` is left empty, the app runs in **demo mode**: it works on one device and keeps your data in that browser only, with no reminders. Handy for a look around before doing the steps above.
