import { beforeAll, describe, expect, it } from "vitest";
import { gate, UNVERIFIABLE_SUMMARY } from "@/lib/pipeline/gate";
import { labelPassages, renderSources, type AnswerDraft } from "@/lib/pipeline/answer";
import { loadDomainDocuments } from "@/lib/retrieval/local";
import type { RetrievedPassage, SourceDocument } from "@/lib/retrieval";

// Real sources: Copyright Act s.52 (many paragraphs) and Trade Marks Act s.29.
let copyright: SourceDocument;
let trademarks: SourceDocument;
beforeAll(async () => {
  const docs = await loadDomainDocuments(process.cwd(), "technology-ip");
  copyright = docs.find((d) => d.meta.id === "ic-copyright-1957-s52")!;
  trademarks = docs.find((d) => d.meta.id === "ic-trade-marks-1999-s29")!;
});

const hit = (doc: SourceDocument, n: number, score: number, verified = false): RetrievedPassage => ({
  passage: doc.passages[n - 1],
  doc: { ...doc, meta: { ...doc.meta, verified } },
  score,
});

const draft = (over: Partial<AnswerDraft> = {}): AnswerDraft => ({
  unverifiable: false,
  summary: "Gratuity is payable after five years [S1]. Interest applies on delay [S2].",
  steps: ["Apply in writing [S2]."],
  citations: [
    { label: "S1", pinpoint: "(1)" },
    { label: "S2", pinpoint: null },
  ],
  confidence: 0.82,
  deadline_days: null,
  follow_ups: ["a", "b", "c", "d"],
  ...over,
});

// Rank order from retrieval: Trade Marks para 1, Copyright para 5, Copyright para 3. The Copyright passages
// together outscore the one Trade Marks passage, so Copyright is the first source the model reads.
const passages = () => [hit(trademarks, 1, 9), hit(copyright, 5, 8), hit(copyright, 3, 7)];
const base = () => ({ passages: passages(), criminal: false, deadline_days: null });

describe("gate", () => {
  it("labels passages grouped by source, best source first, in document order within a source", () => {
    expect(labelPassages(passages()).map((l) => [l.label, l.hit.passage.id])).toEqual([
      ["S1", "ic-copyright-1957-s52#p3"],
      ["S2", "ic-copyright-1957-s52#p5"],
      ["S3", "ic-trade-marks-1999-s29#p1"],
    ]);
  });

  it("shows the answer model each source once, with its passages and their labels", () => {
    const text = renderSources(passages());
    expect(text.match(/<source /g)).toHaveLength(2);
    expect(text).toMatch(/<passage label="S1" para="3">/);
    expect(text).toMatch(/<passage label="S3" para="1">/);
    expect(text).toContain("<lead_in>\n(1) The following acts shall not constitute an infringement of copyright, namely,--");
  });

  it("passes a well-cited, confident answer without escalation, naming act, section and para", () => {
    const g = gate({ ...base(), draft: draft({ summary: "A [S1]. B [S3].", citations: [{ label: "S1", pinpoint: "(1)" }, { label: "S3", pinpoint: null }] }) });
    expect(g.unverifiable).toBe(false);
    expect(g.escalate).toBe(false);
    expect(g.citations.map((c) => [c.n, c.source_id, c.passage_id, c.para, c.act, c.section])).toEqual([
      [1, "ic-copyright-1957-s52", "ic-copyright-1957-s52#p3", 3, "The Copyright Act, 1957", "Section 52"],
      [2, "ic-trade-marks-1999-s29", "ic-trade-marks-1999-s29#p1", 1, "The Trade Marks Act, 1999", "Section 29"],
    ]);
    expect(g.summary).toBe("A [1]. B [2].");
    expect(g.follow_ups).toHaveLength(3);
  });

  it("cites two paragraphs of one source separately, and a repeated label once", () => {
    const g = gate({
      ...base(),
      draft: draft({ summary: "A [S1]. B [S2].", citations: [{ label: "S1", pinpoint: null }, { label: "S2", pinpoint: null }, { label: "s1", pinpoint: null }] }),
    });
    expect(g.citations.map((c) => c.passage_id)).toEqual(["ic-copyright-1957-s52#p3", "ic-copyright-1957-s52#p5"]);
  });

  it("gives a passage the verified flag of its source", () => {
    const g = gate({ ...base(), passages: [hit(copyright, 3, 9, true), hit(trademarks, 1, 8)], draft: draft({ summary: "A [S1]. B [S2].", citations: [{ label: "S1", pinpoint: null }, { label: "S2", pinpoint: null }] }) });
    expect(g.citations.map((c) => c.verified)).toEqual([true, false]);
  });

  it("drops citations to passages that were not retrieved, and their markers", () => {
    const g = gate({
      ...base(),
      draft: draft({ summary: "A [S1]. B [S9].", citations: [{ label: "S1", pinpoint: null }, { label: "S9", pinpoint: null }] }),
    });
    expect(g.citations).toHaveLength(1);
    expect(g.summary).toBe("A [1]. B.");
  });

  it("marks the answer unverifiable when no citation survives", () => {
    const g = gate({ ...base(), draft: draft({ citations: [{ label: "S7", pinpoint: null }] }) });
    expect(g.unverifiable).toBe(true);
    expect(g.summary).toBe(UNVERIFIABLE_SUMMARY);
    expect(g.citations).toEqual([]);
    expect(g.confidence).toBeLessThanOrEqual(0.3);
    expect(g.escalation_reasons).toContain("low_confidence");
  });

  it("respects the model's own unverifiable flag", () => {
    const g = gate({ ...base(), draft: draft({ unverifiable: true }) });
    expect(g.unverifiable).toBe(true);
  });

  it("escalates criminal matters even when confident", () => {
    const g = gate({ ...base(), criminal: true, draft: draft() });
    expect(g.escalate).toBe(true);
    expect(g.escalation_reasons).toEqual(["criminal_matter"]);
  });

  it("escalates deadlines under 7 days, not at 7", () => {
    expect(gate({ ...base(), deadline_days: 6, draft: draft() }).escalation_reasons).toEqual(["deadline_under_7_days"]);
    expect(gate({ ...base(), deadline_days: 7, draft: draft() }).escalate).toBe(false);
    expect(gate({ ...base(), draft: draft({ deadline_days: 2 }) }).escalation_reasons).toEqual(["deadline_under_7_days"]);
  });

  it("escalates low confidence", () => {
    const g = gate({ ...base(), draft: draft({ confidence: 0.55 }) });
    expect(g.escalation_reasons).toEqual(["low_confidence"]);
  });

  it("clamps confidence to 0..1", () => {
    expect(gate({ ...base(), draft: draft({ confidence: 7 }) }).confidence).toBe(1);
  });
});
