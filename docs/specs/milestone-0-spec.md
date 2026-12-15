# Spec: Milestone 0 foundations and a DeepSeek model provider

Agreed in three grilling rounds (15 Dec 2026). Roadmap Milestone 0, items 1 to 3; item 4 (CI) already merged.

## Problem Statement

Dem Fragen answers Indian legal questions from a library of 110 statute sources. Four things hold it back:

- India is implied everywhere, so adding Germany (V3) would mean a rewrite rather than configuration and content.
- Sources are retrieved and cited whole. Long sections (Copyright Act s.52 is about 14,000 characters) are sent to the answer model in full, and a citation cannot point at the paragraph that matters.
- Many state Acts on India Code exist only as PDFs (for example the Karnataka Rent Act 1999), and the scraper cannot read them.
- Answers have only ever come from mock mode. No Anthropic API key exists. The owner has chosen DeepSeek through the Experiential Labs gateway for live answers and the live eval.

## Solution

- Every source, area of law and prompt belongs to a country. India's sources move to a per-country folder, and Germany becomes configuration later.
- Every source is split into paragraph passages. Each passage carries the lead-in text above it. Retrieval returns the best 12 passages, and citations name the paragraph ("s.52, para 3"). Lawyers still verify whole sources, and passages inherit the decision.
- The scraper reads text-layer PDFs. It proves this on the Karnataka Rent Act 1999 and flags scanned pages for a person instead of running OCR.
- A provider switch lets the classifier and the answerer use DeepSeek V4.1 Flash through Experiential Labs' OpenAI-compatible gateway. Anthropic stays available, and mock stays the default when no key is set.
- One live DeepSeek eval run, labelled with its model, replaces the mock table in the README.

## User Stories

1. As a person asking a question, I want the answer to cite the exact paragraph of a section, so that I can find the words that apply to me.
2. As a person asking a question, I want a cited paragraph to make sense on its own, so that a clause like "(i) private or personal use" shows what it qualifies.
3. As a person asking a question, I want answers that use only the paragraphs that matter, so that the explanation stays focused.
4. As a person asking a question, I want citations to keep showing "Verified" when a lawyer verified the source, so that I can trust them as before.
5. As a person renting in Karnataka, I want my question answered from the Karnataka Rent Act, so that I get my state's law and not only central law.
6. As a person asking a question, I want the page to keep telling me when an answer is mock, so that I am never misled about how it was made.
7. As a person asking a question, I want my personal details scrubbed before any model sees the question, whichever provider is used, so that my privacy holds.
8. As a lawyer reviewer, I want to keep verifying a whole source once, so that I do not verify 1,119 passages one by one.
9. As a lawyer reviewer, I want my earlier verifications to survive the move to per-country folders, so that no review work is lost.
10. As a lawyer reviewer, I want a source whose text changed after paragraph splitting to show "Text changed" only if its text really changed, so that splitting alone does not reset reviews.
11. As a lawyer reviewer, I want to see which country a source belongs to, so that I review only law I am qualified in.
12. As the owner, I want India's sources, areas and prompts marked with country IN, so that Germany can be added as DE without a rewrite.
13. As the owner, I want the same IN and DE codes lawyer onboarding already uses, so that one country vocabulary runs through the product.
14. As the owner, I want to choose the model provider with an environment setting, so that I can switch between mock, Anthropic and DeepSeek without code changes.
15. As the owner, I want mock to stay the default with no key, so that the app and CI run without any provider account.
16. As the owner, I want the live site to keep using mock until I move to the Pro plan with zero data retention and update the privacy notice, so that public questions are not retained by the gateway.
17. As the owner, I want one live DeepSeek eval in the README, labelled with the model, so that I see real quality numbers for the first time.
18. As the owner, I want every Milestone 0 ticket to keep the mock eval scores unchanged or better, so that refactors do not quietly degrade answers.
19. As a developer, I want PDF pages without a text layer flagged in the scrape report, so that a person knows which pages need OCR or manual entry.
20. As a developer, I want the scraper to write new sources straight into the per-country folders, so that re-scraping does not undo the move.
21. As a developer, I want passage ids of the form `<source-id>#pN` that stay stable across re-runs, so that citations and eval labels keep pointing at the same text.
22. As a developer, I want expected citations in the eval to match by source id, so that existing labels still work after paragraph splitting.
23. As a developer, I want a glossary and ADRs for these decisions in the repo, so that later work uses the same words and knows why.
24. As a developer, I want the DeepSeek answer checked against the same answer schema and gate as the Anthropic one, so that citations stay tied to retrieved passages whatever the model.
25. As a developer, I want a DeepSeek reply that fails the schema to be handled like any model failure, so that the user sees a clear error or the unverifiable state, never broken output.

## Implementation Decisions

- **Country.** A `Country` type with codes IN and DE, shared with lawyer onboarding. Source front-matter gains a required `country`; every existing source gets `country: IN`. The area-of-law taxonomy records which countries each area serves, and the source folder is resolved per country. Folders move from `sources/<area>/` to `sources/in/<area>/`. Domain prompts move under a per-country prompts folder. Site configuration names the country of the legal pages. Only IN has content.
- **Verification survives the move.** Verification keys on the source id and a fingerprint of the body text, not the path, so moving files changes nothing. A test proves a verified source stays verified after loading from the new folder.
- **Passages.** At load time every source body is split at every paragraph (blank-line break). Each passage gets the id `<source-id>#pN`, numbered from 1 in document order. Each passage carries its lead-in: the nearest preceding sub-section or clause opening lines (for example "(1) The following acts shall not constitute an infringement of copyright, namely" and "(a) a fair dealing with any work … for the purpose of") for indexing and for the answer model. BM25 indexes passages, and each passage keeps its source's title, act and keywords in its index text. Filters for date, place and rejected sources apply per source as today.
- **Retrieval size.** Top-k becomes 12 passages (gating config). The answer model sees passages grouped under their source heading, labelled S1 to S12 as today. The gate maps a label back to its passage and source. The citation shows the act and section from front-matter plus "para N".
- **Verification unit.** Lawyers verify whole sources. A passage's verified flag is its source's. The text fingerprint stays computed on the whole body, so splitting does not reset reviews.
- **Eval matching.** Expected citations still name source ids and match any passage of that source. recall@k counts a source as retrieved when any of its passages is.
- **PDF ingestion.** The scraper gains a PDF-to-text step for Acts that India Code serves only as PDF, using a text-layer PDF library (one new package). Pages with no text layer, or with too little text, go in a scrape report and are not written as sources. Proved on the Karnataka Rent Act 1999: tenancy sections chosen like the Delhi and Maharashtra entries, jurisdiction state, state Karnataka, written to `sources/in/real-estate/`. Add two or three labelled Karnataka tenancy questions to the eval.
- **Provider switch.** Provider setting: `mock`, `anthropic` or `openai-compatible`. The default is mock when no key is set; the existing mode override is kept. The OpenAI-compatible provider takes a base URL (default `https://api.experientiallabs.ai/v1`), an API key and model ids, defaulting to `deepseek-v4.1-flash-1017` for both the classifier and the answerer. It asks for JSON output and validates it with the same zod schemas, and a failed validation is a model failure. Anthropic's structured output and refusal fallback stay on the Anthropic path only. The answer's `mode` reports live or mock, and the trace or UI label names the model. The eval runner checks the key of the selected provider, not only the Anthropic key. Keys stay server-side only.
- **Live site.** Production keeps mock until the owner moves Experiential Labs to Pro with zero data retention and the privacy notice names the provider. Nothing in Milestone 0 sets the key on the live site.
- **Docs.** Commit this spec, a GLOSSARY.md (terms: source, passage, lead-in, area of law, country, jurisdiction, verification, provider, mock mode, live mode, eval) and ADRs for paragraph passages with source-level verification, per-country folders, and the gateway provider.

## Testing Decisions

- A good test checks behaviour at the highest seam: the pipeline entry point (question in, answer JSON out) in mock mode, and the retriever's search. It does not check internals.
- The country move: retriever and verification-store tests load from the new folder; a verified source stays verified; every source parses with `country: IN`.
- Passages: the retriever returns passage ids `#pN` with lead-ins; the gate keeps a citation to a retrieved passage and drops others; the citation shows "para N". Use real sources (Copyright Act s.52) as fixtures.
- PDF: a small real text-layer PDF page and a scanned page as fixtures; the text page yields sections, the scanned page is flagged.
- Provider switch: the OpenAI-compatible client against a local stub HTTP server returning recorded-shape replies (valid JSON, invalid JSON, HTTP error). Mock remains the default with no env.
- Prior art: `pipeline.test.ts`, `gate.test.ts`, `verification-store.test.ts`, `context.test.ts`.
- The gate for every ticket: typecheck, lint, tests and build (CI), and `npm run eval -- --mode mock` scores unchanged or better. The live DeepSeek run happens once, in the last ticket.

## Out of Scope

- Germany content, German prompts or legal pages (V3).
- OCR for scanned PDF pages.
- More states beyond Karnataka's Rent Act (Milestone 2).
- Switching the live site to DeepSeek, buying the Pro plan, and the privacy notice update for the provider.
- Per-passage verification and dashboard changes beyond showing country.
- Case law (Milestone 3).

## Further Notes

- Experiential Labs free plan: 1M tokens a day shared across core models, 10 requests a minute per model; one eval run is about 0.25M tokens by estimate.
- The owner must keep an Experiential Labs API key in the app's secrets before the live eval ticket can run.
