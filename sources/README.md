# Source library

The answer model may only cite what is in here. One folder per country
(`in/`, later `de/`), and inside it one folder per domain (the name must
match the domain `id` in `src/config/domains.ts`), one Markdown file per
provision or judgment: `sources/in/employment/ida-1947-s25f.md`.

## Where documents come from

- **`ic-*.md`: scraped from India Code** (`indiacode.gov.in`) with
  `npm run scrape`. What to fetch is listed in `scripts/scrape/manifest.ts`.
  The scraper uses the site's public DSpace API, one request per second, and
  caches responses in `.cache/` (git-ignored). Re-running overwrites `ic-*`
  files only.
- **Everything else: written by hand.** Currently the pre-Labour-Code Acts
  (Payment of Gratuity Act, Industrial Disputes Act, Payment of Wages Act,
  Maternity Benefit Act). India Code no longer hosts their text since they
  were repealed, so these are paraphrases until official text is added.

- **Acts India Code serves only as a PDF** (the Karnataka Rent Act, 1999)
  have no sections for the scraper to fetch. When an Act has none, the
  scraper reads the Act's English PDF through its text layer
  (`scripts/scrape/pdf.ts`), splits it at the printed section headings, and
  writes the sections the manifest picks like any other `ic-*` file, with the
  PDF's page in `note`. There is no OCR. A page with no text layer, or too
  little text, is listed in `.cache/scrape-report.md`, and no section that
  touches it is written; a person types those sections in by hand
  (`provenance: manual`) or runs OCR outside the scraper.

Scraping official sources is allowed. Keep it polite (rate limit, cache) and
prefer official government sites.

## File format

```yaml
---
id: ic-code-social-security-2020-s53   # unique, lowercase, dashes
country: IN                    # required: IN | DE; must match the sources/<country>/ folder
type: statute                  # statute | rule | judgment | notification
title: "Payment of gratuity"
act: "The Code on Social Security, 2020"   # statutes; judgments use case/court/year/citation
section: "Section 53"
source_url: https://indiacode.gov.in/handle/123456789/539659
verified: false                # a lawyer sets true after checking (admin dashboard later)
last_checked: 2026-11-15
keywords: ["gratuity", "fixed term"]
jurisdiction: central          # central | state | local
# state: "Delhi"               # required for state and local law
# local: "Pune"                # required for local law (city, district, village)
effective_from: 2025-11-21     # law applies to events on or after this date
# effective_until: 2025-11-20  # law applies to events on or before this date
provenance: indiacode          # indiacode | manual
act_id: AC_CEN_6_0_00036_202036_1623221080799
scraped_at: 2026-11-15
enforcement_note: "…"          # India Code's enforcement-date text, for review
note: "…"                      # shown to the model as context
---
Text of the provision.
```

## How the fields are used

- **Country:** the legal system the source belongs to. A file whose
  `country` differs from its folder is skipped with a warning. Verification
  keys on `id` and the body text, never on the path, so moving a file
  between folders does not reset a lawyer's decision.
- **Jurisdiction:** central law always applies; state law only when the
  user's state matches; local law only when the city also matches. State
  and local law is ranked above general law when it applies.
- **Effective dates:** when we know when the events happened, only law in
  force for that period is retrieved (e.g. Gratuity Act for 2025, Code on
  Social Security for 2026). When we do not, both are retrieved and the
  answer explains both and asks for the date.
- **Passages:** at load time the body is split at every blank line into
  passages with ids `<source-id>#pN` (N from 1), which retrieval ranks and
  citations point at ("para N"). Put each sub-section and clause in its own
  paragraph and start it with its marker, such as `(2)`, `(b)` or `(ii)`: the
  marker lets the loader attach the lead-in (the opening lines of the
  sub-section and clause above) to every paragraph. Adding or removing a
  blank line renumbers the passages after it. Verification is still for the
  whole source.
- **verified:** unverified sources are shown, labelled "pending
  verification", until a lawyer checks them.
