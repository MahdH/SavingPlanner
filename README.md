# Saving Planner

An installable web app (PWA) for tracking monthly income, expenses and savings goals, with a **shared database** so two people see the same data live. Modelled on a Google Sheet budget.

- **Month**: income per person, expenses per category (several entries each), totals, balance, "spendings without fixed expenses". Fixed expenses (rent, internet, ...) are added under a category in Settings and fill every new month. Tags merge spellings of the same shop (Jesse's NF / Jesse's Nofrills) and are grouped by category; the AI import checks each line against what you already have. Drag an expense by its grip to move it to another category (or use the arrow keys on the grip).
- **Savings**: allocate a % of the month's income to goals (e.g. 17% Home), see the amount, tick them off once moved. Total saved shows what each goal and account holds; spend from a goal (linked to an expense) and move money between accounts there.
- **History**: month by month income, spending, balance and amount saved. Import old sheet data as CSV (`month,type,category,amount`).
- **Reminders**: mid-month and end-of-month — in-app banner + notification when the app is opened, and a repeating `.ics` calendar file for alerts when it's closed.
- **Shared household**: email + password accounts, one household, invite code for your partner, live sync, works offline and catches up when back online.

No build step. Plain HTML/CSS/JS, Supabase for the database.

## 1. Create the free Supabase database (5 minutes)

1. Sign up at https://supabase.com and create a new project (free plan is enough).
2. **SQL Editor → New query**, paste the contents of [`supabase/schema.sql`](supabase/schema.sql), **Run**. (Safe to run again.)
3. **Authentication → Providers → Email**: for just the two of you, turn **off "Confirm email"** so sign-up is instant. (If left on, each of you must click a confirmation link first; Supabase's built-in mailer is limited to a few emails per hour.)
4. **Project Settings → API**: copy the **Project URL** and the **anon public** key.
5. Put them in [`config.js`](config.js), or skip that and paste them into the app's first-run screen.

The anon key is meant to be public. Your data is protected by row-level security: only members of a household can read or change its rows.

## 2. Host it (needs HTTPS for install + notifications)

Deploy this folder to any static host — GitHub Pages, Vercel, Netlify or Cloudflare Pages. Locally: `python3 -m http.server 8000`.

## 3. Install on your phones

- **iPhone (Safari)**: Share → *Add to Home Screen*.
- **Android (Chrome)**: menu → *Install app* / *Add to Home screen*.

## 4. Use it together

1. First person: open the app → *Create account* → *Create household*. Existing data on that device is uploaded.
2. Settings shows an **invite code**. Second person: *Create account* → *Join* → enter the code.

## 5. AI import and Tags (optional)

Read statements and receipts (PDF or photo) with Google Gemini. A small server function (`api/extract.js`) keeps the key safe, so setup has four steps:

1. **Run the latest `supabase/schema.sql`** in Supabase (SQL Editor). It adds the daily AI limit. Safe to run again.
2. **Get a Gemini key** at https://aistudio.google.com/apikey (free tier works). Never paste it into the app or into chat.
3. **Add environment variables** in Vercel (Project, Settings, Environment Variables), then redeploy:

   | Name | Value |
   |---|---|
   | `GEMINI_API_KEY` | your key from step 2 |
   | `SUPABASE_URL` | the same Project URL as `config.js` |
   | `SUPABASE_ANON_KEY` | the same anon/publishable key as `config.js` |
   | `GEMINI_MODEL` | optional, defaults to `gemini-flash-latest` |
   | `AI_DAILY_CAP` | optional, files per household per day, default 30 |

4. **Try it**: Settings, Import with AI, drop a statement. You review every line before anything is added.

How it works: each purchase goes into the month of its own date, so a statement that spans two months fills both. Lines you already imported are marked "Already added". Payments, transfers and income are skipped. Choose the card before you upload (a statement doesn't say which of your cards it is): tap one of your cards above the drop zone, or **Add card** to create one. Each file keeps the card that was chosen when you dropped it. The cards are also listed in **Settings, Cards**.

**Tags** (menu) totals the purchases per merchant and per card over time. Tap the pencil to rename a tag; renaming a merchant to a name that exists merges the two.

Privacy: on Gemini's free tier Google may use uploads to improve its products. Crop out your name, address and card number before uploading, or turn on billing in Google AI Studio to opt out. The AI is told not to read card numbers, names or addresses. Files go straight to Google and are not stored by this app.

## Notes

- Months sync as whole records; if you both edit the same month at the same second, the last save wins. Edits at different times (or in different months) never clash.
- Signing out wipes the local copy so nothing is left on the device.
- Reminder notifications are per device (Settings → Enable notifications).
