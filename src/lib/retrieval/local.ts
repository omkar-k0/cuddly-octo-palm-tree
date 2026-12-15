import fs from "node:fs/promises";
import path from "node:path";
import matter from "gray-matter";
import { domains, sourcesDir, type DomainId } from "@/config/domains";
import { REVIEWER_ATTRIBUTION } from "@/config/reviewers";
import { contentHash, effectiveStatus, type VerificationEvent } from "@/lib/admin/store";
import { reviewerLabelForUser } from "@/lib/onboarding/attribution";
import { applies, emptyContext } from "@/lib/pipeline/context";
import { BM25 } from "./bm25";
import {
  sourceMetaSchema,
  type Passage,
  type RetrievalQuery,
  type Retriever,
  type SourceDocument,
} from "./types";

/**
 * Reads Markdown files from sources/<country>/<domain>/ (front-matter + body) and
 * ranks them with BM25. Files starting with "_" (templates) and README.md
 * are skipped. Invalid files are skipped with a warning that names the file,
 * never any user text.
 */
const LOCAL_BOOST = 1.6;

/** Worker A adds `reviewer_user_id` to VerificationEvent; read it without depending on that change. */
type ReviewedEvent = VerificationEvent & { reviewer_user_id?: string | null };

export class LocalFileRetriever implements Retriever {
  private indexes = new Map<DomainId, Promise<BM25<SourceDocument>>>();

  constructor(
    private root = process.cwd(),
    private minScore = 0,
    /** Lawyers' latest decisions. Rejected sources are never returned. */
    private overlay: () => Promise<Map<string, VerificationEvent>> = async () => new Map(),
  ) {}

  async search({ text, domain, k, context }: RetrievalQuery): Promise<Passage[]> {
    const index = await this.index(domain);
    const ctx = context ?? emptyContext;
    const decisions = await this.overlay();
    const status = (d: SourceDocument) =>
      effectiveStatus({ hash: d.hash, frontMatterVerified: d.meta.verified }, decisions.get(d.meta.id));
    // Law specific to the user's state or city is preferred over general law,
    // so it is boosted after filtering (it already applies, by construction).
    const results = index
      .search(text, k * 3, (d) => applies(d.meta, ctx) && status(d) !== "rejected")
      .map((r) => ({
        // The verified flag shown to users reflects the lawyer's current decision.
        doc: { ...r.item, meta: { ...r.item.meta, verified: status(r.item) === "verified" } },
        score: r.item.meta.jurisdiction === "central" ? r.score : r.score * LOCAL_BOOST,
      }))
      .filter((r) => r.score >= this.minScore)
      .sort((a, b) => b.score - a.score)
      .slice(0, k);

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
          new BM25(docs, (d) =>
            // Title, act and keywords are repeated to weight them above body text.
            [d.meta.title, d.meta.title, d.meta.act, d.meta.case, d.meta.keywords.join(" "), d.meta.keywords.join(" "), d.body]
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
      docs.push({ meta: meta.data, domain, body, path: rel, hash: contentHash(body) });
    }
  }
  return docs;
}
