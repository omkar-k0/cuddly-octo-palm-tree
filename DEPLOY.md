# Going live on Vercel

About 15 minutes. You need a Vercel account with access to the GitHub repo
`omkar-k0/cuddly-octo-palm-tree`.

## 1. Import the repo

1. Go to vercel.com → **Add New… → Project**.
2. Pick `omkar-k0/cuddly-octo-palm-tree` (grant the Vercel GitHub app access
   to it if it is not listed).
3. Framework preset: **Next.js** (detected). Root directory: `./`. Leave the
   build and output settings as they are.
4. Do not deploy yet if you want the dashboard on the first deploy: add the
   environment variables in step 4 first. (Deploying now is fine too; the
   public site works without any variables.)

After this, every push to `main` deploys to production and every pull
request gets a preview URL.

## 2. Add a database for accounts and verification decisions

1. In the project: **Storage → Create Database → Neon (Postgres)**, from the
   Marketplace. Free tier is enough.
2. Region: the one closest to Mumbai (the app's functions run in `bom1`,
   Mumbai, set in `vercel.json`).
3. Connect it to the project for **Production** and **Preview**. Vercel adds
   `DATABASE_URL` (and a few other `PG*`/`DATABASE_*` variables) for you.

`DATABASE_URL` is required on Vercel. It holds the team and lawyer
accounts, sessions, the audit log, lawyer applications and verification
decisions. The tables are created automatically on first use.

## 3. Add Upstash Redis for rate limits

1. In the project: **Storage → Create Database → Upstash (Redis)**, from the
   Marketplace. Free tier is enough. Pick the region closest to Mumbai.
2. Connect it to **Production** and **Preview**. Vercel adds
   `KV_REST_API_URL` and `KV_REST_API_TOKEN`; the app reads those or
   `UPSTASH_REDIS_REST_URL` and `UPSTASH_REDIS_REST_TOKEN`.

`/api/answer` allows 10 requests per IP in 10 minutes and the admin login 20
attempts per IP in 15 minutes (`RULES` in `src/lib/rate-limit/index.ts`).
Over the limit, people get a friendly message and a `Retry-After` header.
Redis only stores a hash of the IP, and each counter expires with its
window. Without Upstash, or if it does not answer within 1.5 seconds, the app
counts in memory on each instance instead: still a brake, but not shared
between instances.

## 4. Environment variables

Project → **Settings → Environment Variables**. Add for Production (and
Preview if you want previews to have the dashboard):

| Name | Value | Notes |
|---|---|---|
| `ADMIN_USERS` | `you@firm.in:scrypt$…` | Only for the first owner. One `email:hash` per owner, comma-separated. Make each hash with `npm run -s admin:hash` and type that person's password (12+ characters). |
| `DATABASE_URL` | set by Neon in step 2 | Required. |
| `KV_REST_API_URL`, `KV_REST_API_TOKEN` | set by Upstash in step 3 | Needed before a live key is set; without them rate limits are per instance only. |
| `LLM_PROVIDER`, `ANTHROPIC_API_KEY`, `OPENAI_COMPATIBLE_API_KEY` | leave unset | Until a key is set, answers are mock and labelled "Mock answer". Keep the live site on mock until the gateway account is on the Pro plan with zero data retention and the privacy notice names the provider (section 6). |

`ADMIN_SESSION_SECRET` is no longer needed. If it is set in Vercel, delete it.

To make a hash on your own machine:

```bash
npm install
```

```bash
npm run -s admin:hash
```

### Team and lawyer accounts

`ADMIN_USERS` creates the first owner when that person first signs in to an
empty database. After that, the variable is not used again, and you manage
everyone in the app.

To add a team admin or a lawyer:

1. Sign in at `/admin/login` and open `/team`.
2. Click **Add member**, fill in the details, and save.
3. Copy the one-time setup link and send it to the person privately (not in
   a public channel). It is valid for 72 hours and works once. They choose
   their own password.

On a member's page in `/team`:

- **Suspend** stops them signing in and signs them out at once. **Reactivate**
  undoes it. The last active owner cannot be suspended.
- **New setup link** issues a fresh link (for a lost link or a password
  reset). Earlier links stop working.
- **Sign out everywhere** ends all of that person's sessions without
  suspending them.

Lawyers who apply at `/lawyers/join` appear in `/team/applications`.

**After this deploy, everyone must sign in again.** The old session cookies
stop working.

## 5. Deploy and check

1. **Deployments → Redeploy** (or push to `main`) so the variables apply.
2. Open the production URL:
   - `/` loads, the disclaimer gate appears once.
   - Ask a question on `/ask`: you get an answer marked "Mock answer"
     until the API key is set.
   - `/admin` redirects to `/admin/login`. Sign in as the owner, open a
     source, mark it Verified. The banner at the top must **not** say "No
     verification database is configured".
   - Ask a question that cites that source: its citation now shows
     "Verified" (allow up to a minute).

## 6. When a provider key arrives

Run the live eval locally first and commit the README table. For the
Experiential Labs gateway (standard DeepSeek, free plan is enough for the eval):

```bash
LLM_PROVIDER=openai-compatible OPENAI_COMPATIBLE_API_KEY=… npm run eval -- --mode live --write-readme
```

For Anthropic: `LLM_PROVIDER=anthropic ANTHROPIC_API_KEY=… npm run eval -- --mode live --write-readme`.

**Do not add a key in Vercel yet.** Public questions would go to the provider.
Before setting `LLM_PROVIDER` and a key in Settings → Environment Variables:

1. Move the gateway account to the Pro plan with zero data retention.
2. Update the privacy notice (`src/app/(site)/privacy/page.tsx`) to name the provider.

Then set the variables and redeploy.

## Notes

- **Search engines.** Pages send `noindex` (set in `src/app/layout.tsx`), so
  the site is public to anyone with the link but not listed in Google until
  the sources are verified. Remove the `robots` line there when you want it
  indexed.
- **Custom domain.** Project → Settings → Domains.
- **Logs.** The app never logs question or answer text; Vercel's request logs
  contain URLs and IPs only.
- **Privacy notice.** Fill the bracketed placeholders in `/privacy` and
  `/terms` (entity, grievance officer, hosting provider: Vercel Inc., log
  retention) before promoting the site.
