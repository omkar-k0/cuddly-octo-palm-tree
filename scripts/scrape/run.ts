/**
 * Fetch the sections listed in manifest.ts from India Code and write them to
 * sources/<country>/<domain>/ic-*.md. Everything is written with verified: false; a
 * lawyer flips it after checking. Re-running overwrites ic-* files only.
 *
 * An Act that India Code serves only as a PDF has no sections to fetch; its
 * PDF is read through the text layer instead (no OCR). Pages that cannot be
 * read are listed in .cache/scrape-report.md and nothing is written for the
 * sections on them.
 *
 *   npm run scrape                # all
 *   npm run scrape -- --domain employment
 */
import fs from "node:fs/promises";
import path from "node:path";
import { actPdf, findAct, htmlToText, mdv, PUBLIC_BASE, sectionsOf, type IcItem } from "./indiacode";
import { entryCountry, entryDir, manifest, type ManifestEntry } from "./manifest";
import { parseActPages, readPdfPages } from "./pdf";
import { formatReport, needsPerson, type PdfReportEntry } from "./report";

const today = new Date().toISOString().slice(0, 10);
const REPORT_FILE = path.join(process.cwd(), ".cache", "scrape-report.md");
const onlyDomain = (() => {
  const i = process.argv.indexOf("--domain");
  return i >= 0 ? process.argv[i + 1] : undefined;
})();

function slug(s: string) {
  return s
    .toLowerCase()
    .replace(/^the\s+/, "")
    .replace(/\(.*?\)/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "")
    .split("-")
    .filter((w) => !["of", "and", "act", "the", "for", "on"].includes(w))
    .slice(0, 4)
    .join("-");
}

function enforcementLine(act: IcItem): string | undefined {
  const h = mdv(act.md, "dc.legislation.history");
  if (!h) return;
  const text = htmlToText(h).replace(/\s+/g, " ");
  const i = text.search(/Enforcement Date/i);
  if (i < 0) return;
  let tail = text.slice(i).replace(/^Enforcement Date\s*[-–:]?\s*/i, "");
  const stop = tail.search(/Administrative|Nodal Ministry|Precedent|Official Gazette|Parliamentary/i);
  if (stop > 0) tail = tail.slice(0, stop);
  return tail.replace(/[●•]/g, "").trim().slice(0, 600) || undefined;
}

/** "THE KARNATAKA RENT ACT, 1999." → "The Karnataka Rent Act, 1999" */
function tidyTitle(t: string) {
  let s = t.trim().replace(/\.$/, "");
  if (s === s.toUpperCase()) {
    s = s.toLowerCase().replace(/\b([a-z])/g, (c) => c.toUpperCase()).replace(/\b(Of|And|The|For|On|In|To)\b/g, (w) => w.toLowerCase());
    s = s.charAt(0).toUpperCase() + s.slice(1);
  }
  return s;
}

const yaml = (v: string) => JSON.stringify(v); // JSON strings are valid YAML scalars

interface SourceFile {
  id: string;
  heading: string;
  actTitle: string;
  number: string;
  url: string;
  actId: string;
  enforcement?: string;
  note?: string;
  body: string;
}

async function writeSource(e: ManifestEntry, dir: string, f: SourceFile) {
  const fm = [
    "---",
    `id: ${f.id}`,
    `country: ${entryCountry(e)}`,
    "type: statute",
    `title: ${yaml(f.heading)}`,
    `act: ${yaml(f.actTitle)}`,
    `section: ${yaml(`Section ${f.number}`)}`,
    `source_url: ${f.url}`,
    "verified: false",
    `last_checked: ${today}`,
    `keywords: ${JSON.stringify(e.keywords)}`,
    `jurisdiction: ${e.state ? "state" : "central"}`,
    e.state ? `state: ${yaml(e.state)}` : null,
    e.effective_from ? `effective_from: ${e.effective_from}` : null,
    e.effective_until ? `effective_until: ${e.effective_until}` : null,
    "provenance: indiacode",
    `act_id: ${f.actId}`,
    `scraped_at: ${today}`,
    f.enforcement ? `enforcement_note: ${yaml(f.enforcement)}` : null,
    f.note ? `note: ${yaml(f.note)}` : null,
    "---",
  ].filter((l) => l !== null);
  await fs.writeFile(path.join(dir, `${f.id}.md`), `${fm.join("\n")}\n${f.body}\n`);
}

const sourceId = (e: ManifestEntry, actTitle: string, num: string) =>
  `ic-${slug(actTitle)}${e.state ? `-${slug(e.state)}` : ""}-s${num.toLowerCase()}`;

const pdfReport: PdfReportEntry[] = [];

/** An Act India Code has only as a PDF: read its text layer, write the sections the manifest picks. */
async function writePdfEntry(e: ManifestEntry, act: IcItem, actId: string, actTitle: string) {
  const pdf = await actPdf(act);
  if (!pdf) throw new Error("India Code has neither section text nor a PDF for this Act");
  const parsed = parseActPages(await readPdfPages(pdf.bytes));
  const pick = (s: { number: string; heading: string }) =>
    e.sections ? e.sections.map((x) => x.toLowerCase()).includes(s.number.toLowerCase()) : e.titleMatch ? e.titleMatch.test(s.heading) : false;
  const wanted = parsed.sections.filter(pick);
  const skipped = parsed.skipped.filter(pick);
  const have = new Set([...wanted, ...skipped].map((s) => s.number.toLowerCase()));
  const missing = e.sections ? e.sections.filter((x) => !have.has(x.toLowerCase())) : [];
  if (!e.sections && wanted.length + skipped.length === 0) console.warn(`  ! ${actTitle}: no section heading in the PDF matches the manifest`);
  const dir = entryDir(e);
  await fs.mkdir(dir, { recursive: true });
  const written: string[] = [];
  for (const s of wanted) {
    if (s.body.length < 20) {
      console.warn(`  ! ${actTitle} s.${s.number}: empty text, skipped`);
      continue;
    }
    const pages = s.firstPage === s.lastPage ? `page ${s.firstPage}` : `pages ${s.firstPage}-${s.lastPage}`;
    const id = sourceId(e, actTitle, s.number);
    await writeSource(e, dir, {
      id,
      heading: s.heading,
      actTitle,
      number: s.number,
      url: `${PUBLIC_BASE}/handle/${act.handle}`,
      actId,
      enforcement: mdv(act.md, "dc.date.enforcement_date") ? `India Code lists the Act's enforcement date as ${mdv(act.md, "dc.date.enforcement_date")}.` : undefined,
      note: [e.note, `Read from the Act's PDF on India Code (${pdf.name}, ${pages}), which shows the Act as amended; the amendment notes printed under it follow the text.`].filter(Boolean).join(" "),
      body: s.body,
    });
    written.push(id);
  }
  const entry: PdfReportEntry = { act: actTitle, state: e.state, pdfName: pdf.name, pageCount: parsed.pageCount, flagged: parsed.flagged, skipped, missing, numberingGaps: parsed.numberingGaps, written };
  pdfReport.push(entry);
  console.log(`  ${actTitle}${e.state ? ` (${e.state})` : ""}: ${written.length} sections from PDF ${pdf.name}${needsPerson(entry) ? " (see scrape report)" : ""}`);
}

async function writeEntry(e: ManifestEntry) {
  const act = await findAct(e.act, e.lookupAs ?? e.state ?? "CENTRAL");
  const actId = mdv(act.md, "dc.identifier.act_id")!;
  const actTitle = tidyTitle(mdv(act.md, "dc.title") ?? e.act);
  const enforcement = enforcementLine(act);
  const all = await sectionsOf(actId);
  if (all.length === 0) return writePdfEntry(e, act, actId, actTitle);
  const wanted = all.filter((s) => {
    const num = mdv(s.md, "dc.identifier.section_number") ?? "";
    if (e.sections) return e.sections.map((x) => x.toLowerCase()).includes(num.toLowerCase());
    return e.titleMatch ? e.titleMatch.test(mdv(s.md, "dc.title") ?? s.name) : false;
  });
  if (e.sections) {
    const got = new Set(wanted.map((s) => (mdv(s.md, "dc.identifier.section_number") ?? "").toLowerCase()));
    const missing = e.sections.filter((x) => !got.has(x.toLowerCase()));
    if (missing.length) console.warn(`  ! ${actTitle}: sections not found: ${missing.join(", ")}`);
  }
  const dir = entryDir(e);
  await fs.mkdir(dir, { recursive: true });
  let written = 0;
  for (const s of wanted) {
    const num = mdv(s.md, "dc.identifier.section_number") ?? "";
    const heading = (mdv(s.md, "dc.title") ?? s.name).replace(/\.$/, "");
    const raw = mdv(s.md, "dc.identifier.section_page_note") ?? "";
    const body = htmlToText(raw);
    if (body.length < 20) {
      console.warn(`  ! ${actTitle} s.${num}: empty text, skipped`);
      continue;
    }
    await writeSource(e, dir, {
      id: sourceId(e, actTitle, num),
      heading,
      actTitle,
      number: num,
      url: `${PUBLIC_BASE}/handle/${s.handle}`,
      actId,
      enforcement,
      note: e.note,
      body,
    });
    written++;
  }
  console.log(`  ${actTitle}${e.state ? ` (${e.state})` : ""}: ${written} sections${enforcement ? `\n    enforcement: ${enforcement.slice(0, 160)}` : ""}`);
}

async function main() {
  const entries = manifest.filter((e) => !onlyDomain || e.domain === onlyDomain);
  for (const e of entries) {
    try {
      await writeEntry(e);
    } catch (err) {
      console.error(`  x ${e.act}: ${(err as Error).message}`);
    }
  }
  const report = formatReport(pdfReport, today);
  await fs.mkdir(path.dirname(REPORT_FILE), { recursive: true });
  await fs.writeFile(REPORT_FILE, report);
  if (pdfReport.some(needsPerson)) console.log(`\n${report}\nSaved to ${path.relative(process.cwd(), REPORT_FILE)}`);
}

main();
