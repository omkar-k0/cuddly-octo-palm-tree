/**
 * PDF-to-text for Acts that India Code serves only as a PDF (for example the
 * Karnataka Rent Act, 1999). It reads the PDF's text layer and never runs OCR:
 * a page without a text layer, or with too little text to be a real page, is
 * reported for a person and nothing is written for the sections on it.
 */
import { extractText, getDocumentProxy } from "unpdf";

/** A real page of an Act has well over a thousand characters; a few lines of running header mean the body is an image. */
export const MIN_PAGE_CHARS = 100;

export interface PdfPage {
  /** 1-based, as a reader counts pages in the PDF. */
  number: number;
  text: string;
}

export interface FlaggedPage {
  page: number;
  /** Letters and digits found on the page. */
  chars: number;
  reason: "no text layer" | "too little text";
}

export interface PdfSection {
  /** As printed: "49", "25B". */
  number: string;
  heading: string;
  /** Paragraphs separated by a blank line, like sources scraped from India Code HTML. */
  body: string;
  firstPage: number;
  lastPage: number;
}

export interface SkippedSection {
  number: string;
  heading: string;
  /** Flagged pages that may hold part of this section. */
  pages: number[];
}

export interface PdfAct {
  pageCount: number;
  flagged: FlaggedPage[];
  /** Sections whose text is complete and written as sources. */
  sections: PdfSection[];
  /** Sections that touch a flagged page: their text would be incomplete. */
  skipped: SkippedSection[];
  /**
   * Places where the printed section numbers do not run in sequence. Text of a
   * missed heading is inside the section before it, so a person has to look.
   */
  numberingGaps: string[];
}

export async function readPdfPages(bytes: Uint8Array): Promise<PdfPage[]> {
  // pdf.js transfers the buffer to its worker, so it gets a copy of the caller's bytes.
  const pdf = await getDocumentProxy(new Uint8Array(bytes));
  const { text } = await extractText(pdf, { mergePages: false });
  return text.map((t, i) => ({ number: i + 1, text: t }));
}

const FURNITURE = /^indiacode$/i;
const FOOTNOTE = /^\d+\.\s+(Substituted|Inserted|Omitted|Numbered|Added|Amended|Deleted|Renumbered|Repealed|Re-enacted)\b/i;
// "1[53. XXX]1": India Code's stub for an omitted section.
const OMITTED_STUB = /^\d+\[\s*(\d+)[A-Z]?\.\s*(XXX|\*+)[^\]]*\]\d*$/i;
const CHAPTER = /^CHAPTER\s+[IVXLC]+\.?$/i;
const SECTION_START = /^(\d+)([A-Z]{0,2})\.\s+(?!(?:Substituted|Inserted|Omitted|Numbered|Added|Amended|Deleted|Renumbered|Repealed)\b)\S/;
// India Code prints "Heading.- text"; a long heading wraps onto the next line.
const HEADING_END = /\.\s*,?\s*-/;
/** Sections can be omitted from the sequence ("53. XXX"), so the next one may skip a few numbers. */
const MAX_GAP = 3;

interface Line {
  text: string;
  page: number;
}

const significant = (t: string) => t.replace(/[^\p{L}\p{N}]/gu, "").length;

export function flagPages(pages: PdfPage[]): FlaggedPage[] {
  const out: FlaggedPage[] = [];
  for (const p of pages) {
    if (significant(p.text) === 0) {
      out.push({ page: p.number, chars: 0, reason: "no text layer" });
      continue;
    }
    // A scan often keeps a text-layer page number or footer; those do not make it a text page.
    const chars = significant(pageLines(p).map((l) => l.text).join(" "));
    if (chars < MIN_PAGE_CHARS) out.push({ page: p.number, chars, reason: "too little text" });
  }
  return out;
}

/** Page text → lines without the running page number and the "IndiaCode" footer. */
function pageLines(p: PdfPage): Line[] {
  const raw = p.text.split("\n").map((l) => l.trim()).filter(Boolean);
  if (raw.length && /^\d+$/.test(raw[0])) raw.shift();
  return raw.filter((l) => !FURNITURE.test(l)).map((text) => ({ text, page: p.number }));
}

const order = (n: number, suffix: string) => n * 1000 + (suffix ? suffix.charCodeAt(0) - 64 : 0);

/** Footnote markers such as "1[(1)]1" wrap amended words; the markers go, the words stay. */
const stripMarkers = (s: string) => s.replace(/\b\d{1,2}\[/g, "").replace(/\](?=\d{1,2}\b)\d{1,2}/g, "").replace(/\]\d{1,2}$/g, "");

/** A word broken at a line end keeps its hyphen without a space: "sub-" + "section" → "sub-section". */
const joinWrapped = (a: string, b: string) => (/[A-Za-z]-$/.test(a) ? `${a}${b}` : `${a} ${b}`);

/**
 * Wrapped PDF lines → paragraphs. "Provided" and "Explanation" always open a
 * paragraph; "(1)" or "(a)" does only after a finished line, because a wrapped
 * line can also begin with a reference such as "(2) of section 4".
 */
function paragraphs(lines: string[]): string[] {
  const out: string[] = [];
  for (const l of lines) {
    const prev = out[out.length - 1];
    const startsClause = /^\(\w{1,5}\)/.test(l);
    const startsProviso = /^(Provided\b|Explanation\b|Illustration\b)/.test(l);
    const prevDone = prev !== undefined && /[.;:,—–-]\s*(and|or)?$/.test(prev);
    if (prev === undefined || startsProviso || (startsClause && prevDone)) out.push(l);
    else out[out.length - 1] = joinWrapped(prev, l);
  }
  return out;
}

export function splitSections(pages: PdfPage[]): { sections: PdfSection[]; numberingGaps: string[] } {
  const lines = pages.flatMap(pageLines);
  const omitted = new Set<number>();
  const numberingGaps: string[] = [];
  type Open = { number: string; headingLines: string[]; bodyLines: string[]; notes: string[]; firstPage: number; lastPage: number; inHeading: boolean };
  const done: Open[] = [];
  let cur: Open | undefined;
  let lastOrder: number | undefined;
  let lastNumber = "?";

  for (let i = 0; i < lines.length; i++) {
    const { text, page } = lines[i];
    if (/^(FIRST|SECOND|THIRD|FOURTH|FIFTH|SIXTH|SEVENTH)\s+SCHEDULE\b/i.test(text) && cur) {
      // The Act's operative text ends where its schedules begin.
      done.push(cur);
      cur = undefined;
      lastOrder = Infinity;
      continue;
    }
    const stub = OMITTED_STUB.exec(text);
    if (stub) {
      omitted.add(Number(stub[1]));
      if (cur) done.push(cur);
      cur = undefined;
      continue;
    }
    const m = SECTION_START.exec(text);
    if (m && !FOOTNOTE.test(text)) {
      const o = order(Number(m[1]), m[2]);
      const window = lines.slice(i, i + 3).map((l) => l.text);
      const headed = window.some((w) => HEADING_END.test(w));
      const inSequence = lastOrder === undefined || (o > lastOrder && o <= lastOrder + MAX_GAP * 1000 + 999);
      // A heading far ahead of the last one is how a missed heading shows: its sections would fold into the one above.
      if (headed && !inSequence && lastOrder !== undefined && o > lastOrder) {
        numberingGaps.push(`A heading numbered ${m[1]}${m[2]} on page ${page} is too far after section ${lastNumber} to be read as the next section`);
      }
      if (headed && inSequence) {
        if (cur) done.push(cur);
        lastOrder = o;
        lastNumber = `${m[1]}${m[2]}`;
        cur = { number: `${m[1]}${m[2]}`, headingLines: [], bodyLines: [], notes: [], firstPage: page, lastPage: page, inHeading: true };
        // Everything up to the first ".-" is the heading; the rest of that line starts the body.
        const rest = text.slice(text.indexOf(".") + 1).trim();
        feed(cur, rest, page);
        continue;
      }
    }
    if (!cur) continue;
    if (FOOTNOTE.test(text)) {
      cur.notes.push(text);
      continue;
    }
    if (CHAPTER.test(text)) {
      // A chapter banner and its title sit between sections; neither belongs to the section above.
      const next = lines[i + 1]?.text;
      if (next && !SECTION_START.test(next)) i++;
      continue;
    }
    feed(cur, text, page);
  }
  if (cur) done.push(cur);

  function feed(s: Open, text: string, page: number) {
    s.lastPage = Math.max(s.lastPage, page);
    if (s.inHeading) {
      const end = text.search(HEADING_END);
      if (end < 0) {
        s.headingLines.push(text);
        return;
      }
      s.headingLines.push(text.slice(0, end));
      s.inHeading = false;
      const tail = text.slice(end).replace(/^\.\s*,?\s*-\s*/, "").trim();
      if (tail) s.bodyLines.push(tail);
      return;
    }
    s.bodyLines.push(text);
  }

  const sections = done.map((s): PdfSection => {
    const paras = paragraphs(s.bodyLines.map(stripMarkers));
    if (s.notes.length) paras.push(`Amendment notes: ${s.notes.join(" ")}`);
    return {
      number: s.number,
      heading: stripMarkers(s.headingLines.reduce((a, l) => (a ? joinWrapped(a, l) : l), "")).replace(/\s+/g, " ").replace(/[.,\s]+$/, "").trim(),
      body: paras.join("\n\n"),
      firstPage: s.firstPage,
      lastPage: s.lastPage,
    };
  });
  // Printed sections run 1, 2, 3 ...; a number skipped without an "omitted" stub means a heading was missed
  // and that section's text sits inside the one before it.
  sections.forEach((b, i) => {
    const a = sections[i - 1];
    if (!a) return;
    for (let n = parseInt(a.number, 10) + 1; n < parseInt(b.number, 10); n++) {
      if (!omitted.has(n)) numberingGaps.push(`Section ${n} is not between sections ${a.number} and ${b.number}`);
    }
  });
  return { sections, numberingGaps };
}

/**
 * Read an Act's PDF into sections, setting aside every section a flagged page
 * could belong to. A flagged page has no lines, so a section is affected when
 * one lies between its first line and the next section's first line, or after
 * the last section.
 */
export function parseActPages(pages: PdfPage[]): PdfAct {
  const flagged = flagPages(pages);
  const flaggedNumbers = new Set(flagged.map((f) => f.page));
  const usable = pages.filter((p) => !flaggedNumbers.has(p.number));
  const { sections, numberingGaps } = splitSections(usable);
  const written: PdfSection[] = [];
  const skipped: SkippedSection[] = [];
  sections.forEach((s, i) => {
    const nextFirst = sections[i + 1]?.firstPage ?? pages.length + 1;
    const touched = flagged.map((f) => f.page).filter((p) => p > s.firstPage && p < nextFirst);
    if (touched.length) skipped.push({ number: s.number, heading: s.heading, pages: touched });
    else written.push(s);
  });
  return { pageCount: pages.length, flagged, sections: written, skipped, numberingGaps };
}
