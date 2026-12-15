# Dem Fragen

Legal first information for India. A person describes a problem in plain
language and gets a structured, cited explanation of where they stand under
Indian law, plus a clear signal when to see an advocate. **Legal
information, not legal advice**, and every answer says so.

V0 status: all four domains have sources scraped from India Code; the law is
chosen by when the events happened and where. Not done until the live eval
runs (needs an API key) and a lawyer reviews sources, eval labels and the
legal pages. Plan in [PLAN.md](PLAN.md), open
questions in [QUESTIONS.md](QUESTIONS.md).

## Eval

<!-- EVAL:START -->
> **Mock baseline, not a quality result.** Keyword classifier and template answers stand in for the models; retrieval, rules and the gate are real. The live run replaces this table once an API key is set.

Run: 2026-12-15, mock mode, 30 questions (`questions.jsonl`)

| Metric | Result |
|---|---|
| Routing accuracy | 96.7% (29/30) |
| Citation presence (answered with ≥1 valid citation) | 100.0% (26/26) |
| In-scope questions given a cited answer | 100.0% (26/26) |
| Expected source retrieved (recall@k) | 90.0% (18/20) |
| Expected-citation hit rate | 80.0% (16/20) |
| Escalation agreement | 90.0% (27/30) |
| Auto-handled (answered, not escalated) | 63.3% (19/30) |
| Overall accuracy | 76.7% (23/30) |

| Confidence band | Questions | Accuracy |
|---|---|---|
| Low (0.0–0.4) | 4 | 100.0% (4/4) |
| Guarded (0.4–0.6) | 0 | n/a |
| Moderate (0.6–0.8) | 5 | 60.0% (3/5) |
| High (0.8–1.0) | 21 | 76.2% (16/21) |
<!-- EVAL:END -->

## Lawyer verification dashboard

`/admin` (sign-in required) lists every source with per-area progress.
A lawyer opens a source, checks it against the official link, and marks it
**Verified**, **Needs changes** or **Rejected** (a note is required for the
last two). Effects on answers, within a minute:

- Verified sources show "Verified" in citations.
- Rejected sources are never retrieved.
- Each decision records the reviewer, time and a fingerprint of the exact
  text reviewed. If the text later changes (e.g. after a re-scrape), the
  source shows "Text changed" and counts as unverified until reviewed again.

Decisions are an append-only log in Postgres (`DATABASE_URL`). Locally, with
no `DATABASE_URL`, an embedded database (PGlite) in `.data/pglite` is used.

Accounts live in the database, with sessions and an audit log. `ADMIN_USERS`
(email plus scrypt hash, `npm run -s admin:hash`) is used only once, to create
the first owner when the users table is empty. Everyone else is added in
`/team`. See [DEPLOY.md](DEPLOY.md).

## Team and lawyer onboarding

Roles:

- **Owner:** manages everyone, including other owners and admins.
- **Admin:** manages lawyers only.
- **Lawyer:** reviews sources for their country (India or Germany).

Pages:

- `/team`: the team dashboard. Add members, suspend or reactivate them, issue
  a new one-time setup link, sign someone out everywhere, and read the audit
  log. There is no email yet: the owner sends each setup link privately.
- `/team/applications`: lawyer applications, read-only for now.
- `/lawyers/join`: the public form where lawyers apply to become reviewers.
- `/account`: your own profile and password change. `/account/setup` is the
  page a setup link opens.

The plan is in [docs/lawyer-onboarding-step1.md](docs/lawyer-onboarding-step1.md).

## Run it

```bash
npm install
cp .env.example .env.local    # pick a provider and add its key for live answers
npm run dev                   # http://localhost:3000
```

Without a provider key the app runs in **mock mode**: a keyword
classifier and a template answer built from the retrieved passages stand in
for the two model calls, and the UI labels the answer "Mock". Retrieval, PII
scrubbing and the confidence gate are the same in both modes.

`LLM_PROVIDER` chooses who writes live answers:

| `LLM_PROVIDER` | Key | Models |
|---|---|---|
| `mock` (default with no key) | none | none |
| `anthropic` | `ANTHROPIC_API_KEY` | `claude-haiku-5-5` classifier, `claude-opus-5-5` answerer (`src/config/models.ts`) |
| `openai-compatible` | `OPENAI_COMPATIBLE_API_KEY` | `deepseek-v4.1-flash-1017` for both, through `https://api.experientiallabs.ai/v1` |

`OPENAI_COMPATIBLE_BASE_URL`, `OPENAI_COMPATIBLE_CLASSIFIER_MODEL` and
`OPENAI_COMPATIBLE_ANSWERER_MODEL` override the defaults. `LLM_MODE=mock`
forces mock whatever keys are set. Keys are read on the server only. A live
answer shows the model that wrote it; with the OpenAI-compatible provider the
model's reply must be JSON that passes the same schemas as the Anthropic
path, and anything else fails the request instead of showing broken output.

**The live site stays on mock** until the owner moves the gateway account to
the Pro plan with zero data retention and the privacy notice names the
provider. Do not set a key in the live environment before then.

```bash
npm test            # unit tests (scrubber, signals, gate, retrieval, mock pipeline)
npm run typecheck
npm run lint
npm run eval        # see eval/README.md
NODE_USE_ENV_PROXY=1 npm run scrape   # refresh sources from India Code (proxy flag only needed behind a proxy)
```

Deploy on Vercel: follow [DEPLOY.md](DEPLOY.md) (import the repo, add Neon
Postgres, set the admin variables). `next.config.ts` bundles `prompts/` and
`sources/` with the routes that read them.

## How an answer is made

```
question → PII scrub → classifier (claude-haiku-5-5 or the openai-compatible model): domain, criminal, deadline, date, place, search terms
         → retrieve from sources/<country>/<domain>/, only law that applies to that date and place
         → answerer (claude-opus-5-5 or the openai-compatible model, JSON only) → confidence gate → answer
```

| Step | File |
|---|---|
| Domain taxonomy (edit here) | `src/config/domains.ts` |
| Countries (IN, DE) | `src/config/countries.ts` |
| Models, effort, gateway defaults | `src/config/models.ts` |
| Provider setting, OpenAI-compatible client | `src/lib/pipeline/llm.ts`, `src/lib/pipeline/openai-compatible.ts` |
| Thresholds (confidence 0.6, deadline < 7 days) | `src/config/gating.ts` |
| PII scrubber | `src/lib/privacy/scrub.ts` |
| Retrieval interface and BM25 file retriever | `src/lib/retrieval/` |
| Classifier, answerer, gate, orchestration | `src/lib/pipeline/` |
| Prompts (shared, plus one per domain and country) | `prompts/`, `prompts/in/domains/` |
| Source documents (one folder per country) | `sources/in/`, see [sources/README.md](sources/README.md) |
| Scraper (India Code) | `scripts/scrape/` (manifest of Acts and sections) |
| Date and place logic | `src/lib/pipeline/context.ts`, `src/config/jurisdictions.ts` |
| API | `src/app/api/answer/route.ts` |

**Gate rules** (server-side, after every answer):

- Citations must point at a passage that was actually retrieved (a paragraph
  of a source, labelled S1 to S12 for the model); anything else is dropped.
  The act, section or case shown to the user comes from the source file's
  front-matter, never from the model's text, and the paragraph shows as
  "para N".
- No valid citation → status `unverifiable`, the summary says so, confidence
  capped at 0.3. No retrieved passage → the answer model is not called.
- `escalate` is true for criminal matters, deadlines under 7 days, or
  confidence below 0.6. Criminal and deadline signals come from the
  classifier **and** deterministic rules (either one triggers).

**Which law applies.** Sources carry jurisdiction (central, state, local)
and effective dates. Events before 21 Nov 2025 get the old labour Acts;
later ones get the Labour Codes. State tenancy law (Delhi, Maharashtra so
far) applies only in that state. If the date or state is unknown and would
change the answer, the response says so in `missing_context` and the page
asks for it.

Answer JSON: `status, domain, summary, steps, citations[{act, section, case,
jurisdiction, state, effective_from, effective_until, …, verified}],
confidence, escalate, escalation_reasons, follow_ups, context,
missing_context, redactions, disclaimer, mode`. Type in
`src/lib/pipeline/types.ts`.

The answer call uses server-side refusal fallback (`fallbacks: "default"`,
beta `server-side-fallback-2026-07-01`): if a safety classifier declines, the
API retries on a fallback model in the same call. Remove it in
`src/lib/pipeline/answer.ts` if you prefer a decline to end the request.

## Data rules (V0)

No accounts, no database, no stored questions, no analytics. The API route
never logs question or answer text and sends `Cache-Control: no-store`. The
question travels from the home page to `/ask` in memory, never in the URL.
Names (after cues), phones, emails, Aadhaar, PAN, passport, voter ID, UPI IDs
and long account numbers are removed before any model call. A first-visit
acknowledgement (the pattern Indian law-firm sites use under BCI rules) is
remembered in localStorage only. Drafts of `/privacy` (DPDP Act),
`/disclaimer` and `/terms` need a lawyer's review.

## Not in V0

Lawyer directory, referrals, ratings, prices, payments, fine-tuning, accounts,
knowledge graph, scraping. `/find-an-advocate` is a static placeholder.
