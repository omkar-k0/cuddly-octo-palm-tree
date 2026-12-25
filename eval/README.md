# Eval

The definition of done for V0. Nothing ships without a live run on the 33
labelled questions, with the table copied into the top-level README.

## 1. The questions

`eval/questions.jsonl` holds 33 labelled questions written by Claude at the
product owner's request (12 Employment, 9 Real Estate, 4 Corporate, 4
Technology & IP, 4 out of scope; including criminal, urgent-deadline,
date-dependent, state-dependent and Hinglish cases). q31 to q33 are Karnataka
tenancy questions that expect sections of the Karnataka Rent Act, 1999. **The labels need
review by a lawyer**: a model wrote both the system and its test, which
inflates scores. Add or change questions in the same format, one JSON object per line. See
`questions.example.jsonl` for the format (those four are examples, not part
of the eval).

| Field | Required | Meaning |
|---|---|---|
| `id` | yes | Unique id, e.g. `q01` |
| `question` | yes | The question as a user would type it. No real personal data. |
| `expected_domain` | yes | `corporate`, `employment`, `real-estate`, `technology-ip` or `out_of_scope` |
| `expected_escalate` | yes | `true` if a careful reviewer would send this person to an advocate |
| `expected_citations` | no | Sources a correct answer should cite: `{"act": "...", "section": "4"}` or `{"case": "..."}`. Empty or missing means "not graded on citations" |
| `note` | no | Free text |

## 2. Run

```bash
npm run eval                          # live if the chosen provider's key is set, else mock
npm run eval -- --mode live           # force live; checks the key of LLM_PROVIDER
LLM_PROVIDER=openai-compatible npm run eval -- --mode live   # needs OPENAI_COMPATIBLE_API_KEY
npm run eval -- --file eval/questions.example.jsonl --mode mock
npm run eval -- --mode live --write-readme   # update the README table
npm run eval -- --mode mock --write-readme --allow-mock   # labelled mock baseline
```

Results go to `eval/results/` (git-ignored): `latest.md` (the table) and
`latest.json` (per-question detail, with each question's `started_at`).
`--write-readme` refuses mock runs
unless `--allow-mock` is given, and then labels the table as a mock baseline.
A live run's table names the provider and the model(s) it ran on.

**Pacing a live run.** The free plan allows 10 requests a minute per model, and
each question makes two calls to the same model. `--gap-ms 15000` starts each
question at least 15 seconds after the previous one, which is at most 8 calls a
minute. Use it with `--concurrency 1` for the free plan:

```bash
LLM_PROVIDER=openai-compatible npm run eval -- --mode live --concurrency 1 --gap-ms 15000 --write-readme
```

The default gap is 0 (no pacing).

## 3. Metrics

- **Routing accuracy**: predicted domain (or out of scope) equals `expected_domain`.
- **Citation presence**: of answers with status `answered`, the share with at
  least one valid citation (the gate should make this 100%); plus, of
  in-scope questions, the share that got a cited answer at all.
- **Expected source retrieved (recall@k)**: of questions with
  `expected_citations`, the share where an expected source was retrieved,
  that is, any passage of it was among the retrieved passages (k is 12
  passages). Separates retrieval misses from answer misses.
- **Expected-citation hit rate**: of questions with `expected_citations`, the
  share where at least one expected source was cited, by any of its passages.
- **Escalation agreement**: `escalate` equals `expected_escalate`.
- **Auto-handled**: answered with citations and not escalated.
- **Accuracy per confidence band**: an item is *correct* when the domain
  matches, the escalate flag matches, and (if expected citations are given)
  at least one is cited. Reported for bands 0–0.4, 0.4–0.6, 0.6–0.8, 0.8–1.0.
  A well-calibrated system is more accurate in higher bands.

Correctness of the explanation text itself is not graded yet. See
QUESTIONS.md #3.
