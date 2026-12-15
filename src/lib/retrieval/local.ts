import fs from "node:fs/promises";
import path from "node:path";
import matter from "gray-matter";
import { domains, sourcesDir, type DomainId } from "@/config/domains";
import { REVIEWER_ATTRIBUTION } from "@/config/reviewers";
import { contentHash, effectiveStatus, type VerificationEvent } from "@/lib/admin/store";
import { reviewerLabelForUser } from "@/lib/onboarding/attribution";
import { applies, emptyContext } from "@/lib/pipeline/context";
import { BM25 } from "./bm25";
import { splitPassages } from "./passages";
import {
  sourceMetaSchema,
  type Passage,
  type RetrievalQuery,
  type RetrievedPassage,
  type Retriever,
  type SourceDocument,
} from "./types";

/**
 * Reads Markdown files from sources/<country>/<domain>/ (front-matter + body) and
 * splits every source into paragraph passages and ranks the passages with BM25.
 * Filters (date, place, rejected) apply per source. Files starting with "_" (templates) and README.md
 * are skipped. Invalid files are skipped with a warning that names the file,
 * never any user text.
 */
const LOCAL_BOOST = 1.6;

interface IndexedPassage {
  doc: SourceDocument;
  passage: Passage;
}

/** Worker A adds `reviewer_user_id` to VerificationEvent; read it without depending on that change. */
type ReviewedEvent = VerificationEvent & { reviewer_user_id?: string | null };

export class LocalFileRetriever implements Retriever {
  private indexes = new Map<DomainId, Promise<BM25<IndexedPassage>>>();

  constructor(
    private root = process.cwd(),
    private minScore = 0,
    /** Lawyers' latest decisions. Rejected sources are never returned. */
    private overlay: () => Promise<Map<string, VerificationEvent>> = async () => new Map(),
  ) {}

  async search({ text, domain, k, context }: RetrievalQuery): Promise<RetrievedPassage[]> {
    const index = await this.index(domain);
    const ctx = context ?? emptyContext;
    const decisions = await this.overlay();
    const status = (d: SourceDocument) =>
      effectiveStatus({ hash: d.hash, frontMatterVerified: d.meta.verified }, decisions.get(d.meta.id));
    // Law specific to the user's state or city is preferred over general law,
    // so it is boosted after filtering (it already applies, by construction).
    // The score returned is the plain BM25 relevance: a boost is a preference,
    // not evidence, and counting it let a weak match on a state Act raise the
    // answer's confidence. Ranking and the minimum-score floor still use the
    // boosted value, so which sources reach the model is unchanged.
    const results = index
      .search(text, k * 3, ({ doc }) => applies(doc.meta, ctx) && status(doc) !== "rejected")
      .map((r) => ({
        passage: r.item.passage,
        // The verified flag shown to users is the source's, from the lawyer's current decision.
        doc: { ...r.item.doc, meta: { ...r.item.doc.meta, verified: status(r.item.doc) === "verified" } },
        score: r.score,
        rank: r.item.doc.meta.jurisdiction === "central" ? r.score : r.score * LOCAL_BOOST,
      }))
      .filter((r) => r.rank >= this.minScore)
      .sort((a, b) => b.rank - a.rank)
      .slice(0, k)
      .map(({ doc, passage, score }) => ({ doc, passage, score }));

    // Reviewer names: only when reviewers are shown by name, and only for verified sources.
    // In anonymous mode this block is skipped, so there are no account lookups at all.
    if (REVIEWER_ATTRIBUTION === "named") {
      const labels = new Map<string, Promise<string | null>>();
      await Promise.all(
        results.map(async (r) => {
          if (!r.doc.meta.verified) return;
          const userId = (decisions.get(r.doc.meta.id) as ReviewedEvent | undefined)?.reviewer_user_id;
          if (!userId) return;
          if (!labels.has(userId)) labels.set(userId, reviewerLabelForUser(userId));
          r.doc.meta.reviewed_by = await labels.get(userId);
        }),
      );
    }
    return results;
  }

  async documents(domain: DomainId): Promise<SourceDocument[]> {
    return loadDomainDocuments(this.root, domain);
  }

  private index(domain: DomainId) {
    let idx = this.indexes.get(domain);
    if (!idx) {
      idx = loadDomainDocuments(this.root, domain).then(
        (docs) =>
          new BM25(
            docs.flatMap((doc) => doc.passages.map((passage) => ({ doc, passage }))),
            ({ doc: { meta }, passage }) =>
              // Every passage is indexed with its source's title, act and keywords (repeated to
              // weight them above body text) and its lead-in, so it matches on what it qualifies.
              [meta.title, meta.title, meta.act, meta.case, meta.keywords.join(" "), meta.keywords.join(" "), ...passage.leadIn, passage.text]
                .filter(Boolean)
                .join(" "),
          ),
      );
      this.indexes.set(domain, idx);
    }
    return idx;
  }
}

export async function loadDomainDocuments(root: string, domain: DomainId): Promise<SourceDocument[]> {
  const cfg = domains.find((d) => d.id === domain);
  if (!cfg) return [];
  const docs: SourceDocument[] = [];
  for (const country of cfg.countries) {
    const dirRel = sourcesDir(domain, country);
    let files: string[];
    try {
      files = await fs.readdir(path.join(root, dirRel));
    } catch {
      continue;
    }
    for (const file of files.sort()) {
      if (!file.endsWith(".md") || file.startsWith("_") || file.toLowerCase() === "readme.md") continue;
      const rel = path.join(dirRel, file);
      const raw = await fs.readFile(path.join(root, rel), "utf8");
      const parsed = matter(raw);
      const meta = sourceMetaSchema.safeParse(parsed.data);
      if (!meta.success) {
        console.warn(`[sources] skipping ${rel}: ${meta.error.issues.map((i) => i.message).join("; ")}`);
        continue;
      }
      // A source filed under another country's folder would be cited as that country's law.
      if (meta.data.country !== country) {
        console.warn(`[sources] skipping ${rel}: country ${meta.data.country} does not match its ${country} folder`);
        continue;
      }
      const body = parsed.content.trim();
      docs.push({ meta: meta.data, domain, body, passages: splitPassages(meta.data.id, body), path: rel, hash: contentHash(body) });
    }
  }
  return docs;
}
