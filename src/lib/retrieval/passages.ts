import type { Passage } from "./types";

/** Longest opening line kept in a lead-in; clauses can run to several hundred characters. */
const LEAD_IN_MAX_CHARS = 240;

/**
 * Nesting depth of a list marker in Indian statutes: (1) sub-section, (a) clause,
 * (i) sub-clause, (A) item. A lower number is an ancestor of a higher one.
 */
type Level = 1 | 2 | 3 | 4;

interface Opening {
  level: Level;
  /** First line of the paragraph, cut at a word boundary. */
  line: string;
  /** The marker text, e.g. "h" for "(h)"; used to tell clause (i) from sub-clause (i). */
  marker: string;
}

const ROMAN = /^(?:i{1,3}|iv|vi{0,3}|ix|xi{0,3}|xiv|xv|xvi{0,3}|xix|xx)$/;

/** Footnote brackets such as "[5][" sit in front of a marker in text scraped from India Code. */
const FOOTNOTES = /^(?:\[\d*\]\s*|\[\s*)+/;

/**
 * Splits a source body at every blank line into passages with stable ids
 * `<sourceId>#pN`, numbered from 1 in document order. Each passage gets the
 * opening lines of the sub-section and clause it sits under (its lead-in), so
 * a paragraph such as "(i) private or personal use" still says what it qualifies.
 */
export function splitPassages(sourceId: string, body: string): Passage[] {
  const paragraphs = body.split(/\n[ \t]*\n/).map((p) => p.trim()).filter(Boolean);
  const stack: Opening[] = [];
  return paragraphs.map((text, i) => {
    const opening = openingOf(text, stack);
    let leadIn: Opening[];
    if (opening) {
      while (stack.length && stack[stack.length - 1].level >= opening.level) stack.pop();
      leadIn = [...stack];
      stack.push(opening);
    } else {
      // A proviso, explanation or run-on line belongs to the clause above it, not to
      // the sub-clauses that happened to come last.
      leadIn = stack.filter((o) => o.level <= 2);
    }
    return { id: `${sourceId}#p${i + 1}`, n: i + 1, text, leadIn: leadIn.map((o) => o.line) };
  });
}

function openingOf(text: string, stack: Opening[]): Opening | null {
  const stripped = text.replace(FOOTNOTES, "");
  let marker = /^\(([A-Za-z0-9]+)\)/.exec(stripped)?.[1];
  // "79. Exemption from liability ... --(1) No person" opens sub-section (1) on the heading line.
  if (!marker) marker = /^\d+[A-Z]?\.[^\n]{0,300}?--\((\d+[A-Z]*)\)/.exec(stripped)?.[1];
  if (!marker) return null;
  const level = levelOf(marker, stack);
  return { level, marker, line: firstLine(stripped) };
}

function levelOf(marker: string, stack: Opening[]): Level {
  if (/^\d/.test(marker)) return 1;
  if (/^[A-Z]/.test(marker)) return 4;
  // After clause (h), "(i)" is the next clause, not the first sub-clause.
  const lastClause = [...stack].reverse().find((o) => o.level === 2)?.marker;
  const nextClause = lastClause && lastClause.length === 1 ? String.fromCharCode(lastClause.charCodeAt(0) + 1) : null;
  if (marker.length === 1 && marker === nextClause) return 2;
  return ROMAN.test(marker) ? 3 : 2;
}

function firstLine(text: string): string {
  const line = text.split("\n")[0].trim();
  if (line.length <= LEAD_IN_MAX_CHARS) return line;
  const cut = line.slice(0, LEAD_IN_MAX_CHARS);
  return `${cut.slice(0, Math.max(cut.lastIndexOf(" "), 1)).trimEnd()}…`;
}
