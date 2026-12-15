import { beforeAll, describe, expect, it } from "vitest";
import { domains } from "@/config/domains";
import { contentHash } from "@/lib/admin/store";
import { LocalFileRetriever, loadDomainDocuments } from "@/lib/retrieval/local";
import { splitPassages } from "@/lib/retrieval/passages";
import type { SourceDocument } from "@/lib/retrieval/types";

// Milestone 0 spec: every source is split at every paragraph into passages
// `<source-id>#pN` (N from 1) that each carry their lead-in.

const COPYRIGHT_S52 = "ic-copyright-1957-s52";
const opening = "(1) The following acts shall not constitute an infringement of copyright, namely,--";
const fairDealing = "(a) a fair dealing with any work, not being a computer programme, for the purpose of--";

let all: SourceDocument[];
let s52: SourceDocument;
beforeAll(async () => {
  all = (await Promise.all(domains.map((d) => loadDomainDocuments(process.cwd(), d.id)))).flat();
  s52 = all.find((d) => d.meta.id === COPYRIGHT_S52)!;
});

const para = (doc: SourceDocument, start: string) => {
  const p = doc.passages.find((x) => x.text.replace(/^\[\d+\]\[/, "").startsWith(start));
  if (!p) throw new Error(`no passage starting ${start}`);
  return p;
};

describe("splitPassages on Copyright Act s.52", () => {
  it("numbers passages from 1 in document order under the source id", () => {
    expect(s52.passages.slice(0, 3).map((p) => p.id)).toEqual([`${COPYRIGHT_S52}#p1`, `${COPYRIGHT_S52}#p2`, `${COPYRIGHT_S52}#p3`]);
    expect(s52.passages.map((p) => p.n)).toEqual(s52.passages.map((_, i) => i + 1));
  });

  it("gives a sub-clause the sub-section and clause it qualifies as lead-in", () => {
    const p = para(s52, "(i) private or personal use");
    expect(p.leadIn).toEqual([opening, fairDealing]);
    expect(para(s52, "(a) a fair dealing").leadIn).toEqual([opening]);
    expect(para(s52, "(1) The following").leadIn).toEqual([]);
  });

  it("reads (i) after clause (h) as the next clause, and (i) after (i) as its sub-clause", () => {
    const clause = para(s52, "(i) the reproduction of any work--");
    expect(clause.leadIn).toEqual([opening]);
    expect(para(s52, "(i) by a teacher or a pupil").leadIn).toEqual([opening, "(i) the reproduction of any work--"]);
  });

  it("attaches a proviso to its clause, past any sub-clauses that came last", () => {
    const proviso = para(s52, "Provided that if the person responsible for the storage");
    expect(proviso.leadIn).toEqual([opening, expect.stringMatching(/^\(c\) transient or incidental storage/)]);
    const explanation = para(s52, "Explanation.-- The storing of any work");
    expect(explanation.leadIn).toEqual([opening, fairDealing]);
  });
});

describe("splitPassages across the library", () => {
  it("keeps every word of every source, once, in order", () => {
    const squash = (t: string) => t.replace(/\s+/g, " ").trim();
    for (const d of all) expect(squash(d.passages.map((p) => p.text).join(" "))).toBe(squash(d.body));
  });

  it("gives every passage a unique id, and the whole-body hash is unaffected", () => {
    const ids = all.flatMap((d) => d.passages.map((p) => p.id));
    expect(new Set(ids).size).toBe(ids.length);
    for (const d of all) expect(d.hash).toBe(contentHash(d.body));
  });

  it("gives the same ids when the library is loaded again", async () => {
    const again = (await loadDomainDocuments(process.cwd(), "technology-ip")).find((d) => d.meta.id === COPYRIGHT_S52)!;
    expect(again.passages.map((p) => p.id)).toEqual(s52.passages.map((p) => p.id));
  });

  it("handles a section with no paragraph breaks and an empty body", () => {
    expect(splitPassages("x", "One line only.")).toEqual([{ id: "x#p1", n: 1, text: "One line only.", leadIn: [] }]);
    expect(splitPassages("x", "")).toEqual([]);
  });
});

describe("retrieval over passages", () => {
  const r = new LocalFileRetriever(process.cwd(), 1.5);
  const q = { text: "is copying for private or personal use research fair dealing under the copyright act", domain: "technology-ip" as const };

  it("returns paragraph passages of the best source, best first, at most k", async () => {
    const hits = await r.search({ ...q, k: 12 });
    expect(hits.length).toBeGreaterThan(0);
    expect(hits.length).toBeLessThanOrEqual(12);
    expect(hits.map((h) => h.score)).toEqual([...hits.map((h) => h.score)].sort((a, b) => b - a));
    const privateUse = hits.find((h) => h.passage.id === para(s52, "(i) private or personal use").id);
    expect(privateUse?.doc.meta.id).toBe(COPYRIGHT_S52);
    expect(privateUse?.passage.leadIn).toEqual([opening, fairDealing]);
  });

  it("finds a clause by words that only its lead-in carries", async () => {
    // "(ii) criticism or review..." never says "programme"; the clause (a) it sits under does.
    const anything = new LocalFileRetriever(process.cwd(), 0);
    const hits = await anything.search({ text: "programme", domain: "technology-ip", k: 200 });
    expect(hits.map((h) => h.passage.id)).toContain(para(s52, "(ii) criticism or review").id);
  });
});
