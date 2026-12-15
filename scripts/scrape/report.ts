/**
 * The scrape report: what a person has to look at after a scrape. Pages that
 * could not be read as text are listed here instead of being written as
 * sources, so nothing incomplete reaches the library unseen.
 */
import type { FlaggedPage, SkippedSection } from "./pdf";

export interface PdfReportEntry {
  act: string;
  state?: string;
  pdfName: string;
  pageCount: number;
  flagged: FlaggedPage[];
  /** Matching sections whose text touches a flagged page, so none was written. */
  skipped: SkippedSection[];
  /** Sections the manifest asked for that the PDF text does not contain. */
  missing: string[];
  /** Section numbers that do not run in sequence, so some section text may sit inside another. */
  numberingGaps: string[];
  written: string[];
}

export function needsPerson(e: PdfReportEntry): boolean {
  return e.flagged.length > 0 || e.skipped.length > 0 || e.missing.length > 0 || e.numberingGaps.length > 0;
}

export function formatReport(entries: PdfReportEntry[], date: string): string {
  const out = [`# Scrape report, ${date}`, ""];
  if (entries.length === 0) {
    out.push("No Act was read from a PDF in this run.", "");
    return out.join("\n");
  }
  for (const e of entries) {
    out.push(`## ${e.act}${e.state ? ` (${e.state})` : ""}`, "");
    out.push(`PDF: ${e.pdfName}, ${e.pageCount} pages. Sections written: ${e.written.length}.`, "");
    if (!needsPerson(e)) {
      out.push("Nothing needs a person: every page has a text layer.", "");
      continue;
    }
    if (e.flagged.length) {
      out.push("Pages that need OCR or manual entry (no text layer, or too little text):", "");
      for (const f of e.flagged) out.push(`- Page ${f.page}: ${f.reason}, ${f.chars} letters and digits found`);
      out.push("");
    }
    if (e.skipped.length) {
      out.push("Matching sections not written, because they touch those pages:", "");
      for (const s of e.skipped) out.push(`- Section ${s.number}, ${s.heading} (page ${s.pages.join(", ")})`);
      out.push("");
    }
    if (e.numberingGaps.length) {
      out.push("Section numbers that do not run in sequence (the text of a missed section may be inside the one before it, so check those sections against the PDF):", "");
      for (const g of e.numberingGaps) out.push(`- ${g}`);
      out.push("");
    }
    if (e.missing.length) {
      out.push(`Sections the manifest lists that the PDF text does not contain: ${e.missing.join(", ")}`, "");
    }
  }
  return out.join("\n");
}
