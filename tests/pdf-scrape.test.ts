import fs from "node:fs/promises";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { answerQuery } from "@/lib/pipeline/run";
import { loadDomainDocuments } from "@/lib/retrieval/local";
import { flagPages, MIN_PAGE_CHARS, parseActPages, readPdfPages } from "../scripts/scrape/pdf";
import { formatReport, needsPerson, type PdfReportEntry } from "../scripts/scrape/report";

// Source of intent: the Milestone 0 PDF ticket. India Code serves some state
// Acts (the Karnataka Rent Act, 1999) only as a PDF. The scraper reads the text
// layer and never runs OCR; pages without a text layer, or with too little
// text, are reported for a person and nothing is written for them.

const fixture = async (name: string) =>
  new Uint8Array(await fs.readFile(path.join(process.cwd(), "tests", "fixtures", "pdf", name)));

describe("text-layer PDF page", () => {
  it("yields each section with its heading and paragraphs", async () => {
    const act = parseActPages(await readPdfPages(await fixture("karnataka-rent-act-pp46-49.pdf")));
    expect(act.pageCount).toBe(4);
    expect(act.flagged).toEqual([]);
    // The skip from 52 to 54 is the omitted section 53, which the PDF prints as a stub.
    expect(act.numberingGaps).toEqual([]);
    // Page 46 opens with the tail of section 49 (its heading is on page 45): that is not a section.
    // Section 53 is printed as an omitted stub and is not a section either.
    expect(act.sections.map((s) => s.number)).toEqual(["50", "51", "52", "54", "55", "56", "57"]);

    const s50 = act.sections[0];
    expect(s50.heading).toBe("Jurisdiction of Civil Courts barred in respect of certain matters");
    expect(s50.firstPage).toBe(1);
    expect(s50.body.split("\n\n")).toEqual([
      "(1) Save as otherwise expressly provided in this Act, no Civil Court shall entertain any suit or proceeding in so far as it relates to the fixation of standard rent in relation to any premises to which this Act applies or to any other matter which the Controller is empowered by or under this Act to decide, and no injunction in respect of any action taken or to be taken by the Controller under this Act shall be granted by any Civil Court or other authority.",
      "(2) Nothing in sub-section (1) shall be construed as preventing a Civil Court from entertaining any suit or proceeding to decide any question of title to any premises to which this Act applies or any question as to the person or persons who are entitled to receive the rent of such premises.",
    ]);

    const s52 = act.sections[2];
    expect(s52.heading).toBe("Landlord and tenant to furnish particulars");
    expect(s52.body).toBe(
      "Every landlord and every tenant of a building shall be bound to furnish to the Controller or any person authorised by him in that behalf, such particulars in respect of the building as may be prescribed.",
    );
  });

  it("drops page furniture, footnote markers and the omitted-section stub, and keeps amendment notes", async () => {
    const act = parseActPages(await readPdfPages(await fixture("karnataka-rent-act-pp46-49.pdf")));
    const all = act.sections.map((s) => s.body).join("\n");
    expect(all).not.toMatch(/IndiaCode/);
    expect(all).not.toMatch(/XXX/);
    // India Code wraps amended words as "2[shall be liable ...]2".
    expect(all).not.toMatch(/\d\[|\]\d/);
    const s54 = act.sections[3];
    expect([s54.firstPage, s54.lastPage]).toEqual([2, 3]);
    expect(s54.body).toContain("he shall be liable to penalty upto two thousand rupees and shall also be liable to additional penalty of rupees five thousand for each day");
    expect(s54.body).toMatch(/Amendment notes: 1\. Numbered by Act 07 of 2026.*2\. Substituted by Act 07 of 2026.*3\. Inserted by Act 07 of 2026/);
    // The "Omitted" footnote on page 2 belongs to the stub for section 53, not to section 52.
    expect(act.sections[2].body).not.toMatch(/Omitted/);
  });
});

describe("scanned page", () => {
  it("has no text layer, so it is flagged and nothing is read from it", async () => {
    const pages = await readPdfPages(await fixture("scanned-page.pdf"));
    expect(pages).toHaveLength(1);
    expect(flagPages(pages)).toEqual([{ page: 1, chars: 0, reason: "no text layer" }]);
    const act = parseActPages(pages);
    expect(act.sections).toEqual([]);
    expect(act.skipped).toEqual([]);
  });

  it("flags a page that keeps only a running header", () => {
    const header = { number: 3, text: "3\nTHE KARNATAKA RENT ACT, 1999\nIndiaCode" };
    expect(MIN_PAGE_CHARS).toBeGreaterThan("THE KARNATAKA RENT ACT, 1999".replace(/[^A-Za-z0-9]/g, "").length);
    expect(flagPages([header])).toEqual([{ page: 3, chars: 23, reason: "too little text" }]);
  });

  it("sets aside the section it follows and keeps the sections before it", async () => {
    const act = parseActPages(await readPdfPages(await fixture("karnataka-rent-act-p46-then-scanned.pdf")));
    expect(act.flagged).toEqual([{ page: 2, chars: 0, reason: "no text layer" }]);
    // Section 52 is the last one on the readable page; its text could continue on the scanned page.
    expect(act.sections.map((s) => s.number)).toEqual(["50", "51"]);
    expect(act.skipped).toEqual([
      { number: "52", heading: "Landlord and tenant to furnish particulars", pages: [2] },
    ]);
  });
});

describe("a section heading the parser does not recognise", () => {
  // Real pages of the Act with one heading damaged, the way an odd line break in another PDF would.
  const damaged = async (from: string, to: string) => {
    const pages = await readPdfPages(await fixture("karnataka-rent-act-pp46-49.pdf"));
    expect(pages[0].text).toContain(from);
    return parseActPages(pages.map((p) => ({ ...p, text: p.text.replace(from, to) })));
  };

  it("is reported, because its text is now inside the section before it", async () => {
    const act = await damaged("51. Proceedings by or against legal representatives.- (1) Any", "(1) Any");
    expect(act.sections.map((s) => s.number)).toEqual(["50", "52", "54", "55", "56", "57"]);
    expect(act.sections[0].body).toContain("(1) Any application made, appeal preferred");
    expect(act.numberingGaps).toEqual(["Section 51 is not between sections 50 and 52"]);
  });

  it("is reported when the next heading is numbered too far ahead to be accepted", async () => {
    const act = await damaged("51. Proceedings by or against legal representatives.- (1) Any", "91. Proceedings by or against legal representatives.- (1) Any");
    expect(act.numberingGaps).toEqual([
      "A heading numbered 91 on page 1 is too far after section 50 to be read as the next section",
      "Section 51 is not between sections 50 and 52",
    ]);
  });
});

describe("scrape report", () => {
  const clean: PdfReportEntry = { act: "The Karnataka Rent Act, 1999", state: "Karnataka", pdfName: "34_of_2001_e.pdf", pageCount: 63, flagged: [], skipped: [], missing: [], numberingGaps: [], written: ["a", "b"] };

  it("lists the scanned page and the section left unwritten for a person", async () => {
    const act = parseActPages(await readPdfPages(await fixture("karnataka-rent-act-p46-then-scanned.pdf")));
    const entry: PdfReportEntry = { ...clean, pageCount: act.pageCount, flagged: act.flagged, skipped: act.skipped, numberingGaps: act.numberingGaps, written: act.sections.map((s) => s.number) };
    expect(needsPerson(entry)).toBe(true);
    const md = formatReport([entry], "2026-12-15");
    expect(md).toContain("- Page 2: no text layer, 0 letters and digits found");
    expect(md).toContain("- Section 52, Landlord and tenant to furnish particulars (page 2)");
  });

  it("lists section numbers that do not run in sequence", () => {
    const entry = { ...clean, numberingGaps: ["Section 51 is not between sections 50 and 52"] };
    expect(needsPerson(entry)).toBe(true);
    expect(formatReport([entry], "2026-12-15")).toContain("- Section 51 is not between sections 50 and 52");
  });

  it("says nothing needs a person when every page has text", () => {
    expect(needsPerson(clean)).toBe(false);
    expect(formatReport([clean], "2026-12-15")).toContain("Nothing needs a person");
  });
});

describe("Karnataka Rent Act sources written by the scraper", () => {
  it("are state law for Karnataka in the India real-estate folder", async () => {
    const docs = (await loadDomainDocuments(process.cwd(), "real-estate")).filter((d) => d.meta.act === "The Karnataka Rent Act, 1999");
    expect(docs.length).toBeGreaterThanOrEqual(10);
    for (const d of docs) {
      expect(d.path.startsWith(path.join("sources", "in", "real-estate"))).toBe(true);
      expect(d.meta).toMatchObject({ country: "IN", jurisdiction: "state", state: "Karnataka", provenance: "indiacode", verified: false });
    }
    const sections = docs.map((d) => d.meta.section);
    expect(sections).toEqual(expect.arrayContaining(["Section 4", "Section 27", "Section 49"]));
  });

  // The labelled Karnataka questions in eval/questions.jsonl (q31 to q33).
  it.each([
    ["My landlord in Bengaluru wants me out of the flat I have rented for six years and says he doesn't need a court order. Can he just throw me out?", "ic-karnataka-rent-1999-karnataka-s27"],
    ["The owner of the house I rent in Mysuru has cut off our water and electricity connection to make us leave. What can I do?", "ic-karnataka-rent-1999-karnataka-s49"],
    ["I am renting a flat in Bangalore on just a verbal understanding with the landlord. Is a written tenancy agreement compulsory?", "ic-karnataka-rent-1999-karnataka-s4"],
  ])("retrieves the Karnataka section in mock mode: %s", async (question, sourceId) => {
    const { response } = await answerQuery(question, { mode: "mock", today: "2026-11-15" });
    expect(response.domain).toBe("real-estate");
    expect(response.citations.map((c) => c.source_id)).toContain(sourceId);
  });
});
